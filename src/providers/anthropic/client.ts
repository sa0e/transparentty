import { ApiError, NetworkError } from "../../core/errors.ts";
import {
  redactHeaders,
  silentWireObserver,
  type WireObserver,
  type WireRequest,
} from "../../core/wire-observer.ts";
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

/** A hand-written client for the non-streaming Anthropic Messages API. */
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

    // The body is read whole here, so it is reported as a single chunk.
    const bodyText = await this.#attempt(sent, () => response.text());
    if (bodyText !== "") this.#observer.responseChunk(sent, bodyText);
    this.#observer.responseEnded(sent);

    if (!response.ok) {
      throw toApiError(response, bodyText);
    }
    return parseMessagesResponse(decodeJson(bodyText));
  }

  /**
   * Runs one step of an exchange that waits on the network. If the step fails,
   * the failure is reported to the observer before it reaches the caller, so
   * the exchange never ends off the record. Cancellation is rethrown untouched;
   * anything else becomes a `NetworkError`.
   */
  async #attempt<T>(sent: WireRequest, step: () => Promise<T>): Promise<T> {
    try {
      return await step();
    } catch (error) {
      this.#observer.requestFailed(sent, error);
      if (isAbortError(error)) throw error;
      throw new NetworkError(
        `Request to ${sent.url} failed before a complete response was received`,
        error,
      );
    }
  }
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
