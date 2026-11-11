import { ApiError, NetworkError } from "../../core/errors.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import {
  redactHeaders,
  silentWireObserver,
  type WireObserver,
  type WireRequest,
} from "../../core/wire-observer.ts";
import { createSseParser } from "../sse.ts";
import { toStreamEvents } from "./stream.ts";
import {
  MalformedResponseError,
  type MessagesRequest,
  type MessagesResponse,
  parseMessagesResponse,
  readErrorEnvelope,
} from "./wire.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";

/** The API version this client was written against. Sent on every request. */
export const ANTHROPIC_VERSION = "2026-10-21";

/** The part of the global `fetch` this client uses; injected so tests need no network. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type AnthropicClientOptions = {
  apiKey: string;
  /** Scheme and host, without a path. Defaults to the public API. */
  baseUrl?: string;
  fetch?: FetchLike;
  /** Told about every HTTP exchange. Defaults to an observer that does nothing. */
  observer?: WireObserver;
};

/** A hand-written client for the Anthropic Messages API. */
export class AnthropicClient {
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #fetch: FetchLike;
  readonly #observer: WireObserver;

  constructor(options: AnthropicClientOptions) {
    this.#apiKey = options.apiKey;
    this.#baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.#fetch = options.fetch ?? fetch;
    this.#observer = options.observer ?? silentWireObserver;
  }

  /**
   * Sends one request and returns the validated response.
   *
   * @throws {NetworkError} if no complete HTTP response was received.
   * @throws {ApiError} if the API answered with an error status.
   * @throws {MalformedResponseError} if a success response had an unexpected shape.
   */
  async createMessage(request: MessagesRequest, signal?: AbortSignal): Promise<MessagesResponse> {
    const { sent, response } = await this.#open(request, signal);
    const bodyText = await this.#readWhole(sent, response);

    if (!response.ok) {
      throw toApiError(response, bodyText);
    }
    return parseMessagesResponse(decodeJson(bodyText));
  }

  /**
   * Sends one request with `stream: true` and yields the reply's events as
   * they arrive. Nothing is sent until the first event is asked for, and every
   * failure is thrown from the iteration.
   *
   * A reply cut off between two events is not detected here: the events simply
   * stop, without a `message_end`. Whoever assembles them finds that out.
   *
   * @throws {NetworkError} if the connection failed, or the body ended in the middle of an event.
   * @throws {ApiError} if the API answered with an error status, or reported an error mid-stream.
   * @throws {MalformedResponseError} if a known event did not have its documented shape.
   */
  async *streamMessage(
    request: MessagesRequest,
    signal?: AbortSignal,
  ): AsyncGenerator<StreamEvent> {
    const { sent, response } = await this.#open({ ...request, stream: true }, signal);
    if (!response.ok) {
      throw toApiError(response, await this.#readWhole(sent, response));
    }

    const reader = response.body?.getReader();
    const decoder = new TextDecoder();
    const parser = createSseParser();
    /** Whether the observer has been told how this exchange ended. */
    let closed = false;
    /** True only while waiting for the next piece of the body. */
    let reading = false;
    try {
      for (;;) {
        reading = true;
        const { done, value } = reader === undefined ? NO_BODY : await reader.read();
        reading = false;

        // The decoder keeps the bytes of a character split across two pieces.
        const text = decoder.decode(value, { stream: !done });
        if (text !== "") {
          this.#observer.responseChunk(sent, text);
          for (const record of parser.push(text)) yield* toStreamEvents(record);
        }
        if (done) break;
      }
      if (parser.hasUnfinishedRecord()) {
        throw new NetworkError(
          `Stream from ${sent.url} ended in the middle of an event`,
          undefined,
        );
      }
      closed = true;
      this.#observer.responseEnded(sent);
    } catch (error) {
      closed = true;
      this.#observer.requestFailed(sent, error);
      throw reading ? toNetworkFailure(sent.url, error) : error;
    } finally {
      // Reached with `closed` still false when the caller stops iterating early.
      if (!closed) this.#observer.requestFailed(sent, new Error(ABANDONED));
      await reader?.cancel().catch(() => {});
    }
  }

  /** Sends the request and waits for the response to start, reporting both. */
  async #open(
    request: MessagesRequest,
    signal: AbortSignal | undefined,
  ): Promise<{ sent: WireRequest; response: Response }> {
    const url = `${this.#baseUrl}/v1/messages`;
    const headers = {
      "content-type": "application/json",
      "x-api-key": this.#apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    };
    const body = JSON.stringify(request);

    const sent: WireRequest = {
      method: "POST",
      url,
      headers: redactHeaders(Object.entries(headers)),
      body,
    };
    this.#observer.requestSent(sent);

    const response = await this.#attempt(sent, () =>
      this.#fetch(url, { method: "POST", headers, body, signal: signal ?? null }),
    );
    this.#observer.responseStarted(sent, {
      status: response.status,
      headers: redactHeaders(response.headers),
    });
    return { sent, response };
  }

  /** Reads a body in one piece, reporting it as a single chunk and then the end. */
  async #readWhole(sent: WireRequest, response: Response): Promise<string> {
    const bodyText = await this.#attempt(sent, () => response.text());
    if (bodyText !== "") this.#observer.responseChunk(sent, bodyText);
    this.#observer.responseEnded(sent);
    return bodyText;
  }

  /**
   * Runs one step of an exchange that waits on the network. If the step fails,
   * the failure is reported to the observer before it reaches the caller, so
   * the exchange never ends off the record.
   */
  async #attempt<T>(sent: WireRequest, step: () => Promise<T>): Promise<T> {
    try {
      return await step();
    } catch (error) {
      this.#observer.requestFailed(sent, error);
      throw toNetworkFailure(sent.url, error);
    }
  }
}

/** What reading yields for a response that has no body at all. */
const NO_BODY = { done: true, value: undefined } as const;

/** What the observer is told when the caller stops reading a stream before its end. */
const ABANDONED = "the caller stopped reading before the response ended";

/** What to throw for a failure of the network: cancellation untouched, anything else wrapped. */
function toNetworkFailure(url: string, error: unknown): unknown {
  if (isAbortError(error)) return error;
  return new NetworkError(
    `Request to ${url} failed before a complete response was received`,
    error,
  );
}

function decodeJson(bodyText: string): unknown {
  try {
    return JSON.parse(bodyText);
  } catch {
    throw new MalformedResponseError("body is not valid JSON", bodyText);
  }
}

/** Builds an `ApiError` from an error response, whose body may or may not be the API's JSON envelope. */
function toApiError(response: Response, bodyText: string): ApiError {
  const envelope = readErrorEnvelope(jsonOrUndefined(bodyText));
  const detail = envelope.message ?? (response.statusText || "no error details in response");

  return new ApiError({
    status: response.status,
    message: `Anthropic API error ${response.status}: ${detail}`,
    errorType: envelope.errorType,
    requestId: envelope.requestId ?? response.headers.get("request-id") ?? undefined,
    body: bodyText,
  });
}

function jsonOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}
