import { ApiError } from "../../core/errors.ts";
import type { CallOptions } from "../../core/provider.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import { silentWireObserver, type WireObserver } from "../../core/wire-observer.ts";
import {
  type FetchLike,
  isPassingStatus,
  jsonOrUndefined,
  readRetryAfter,
  streamServerSentEvents,
} from "../sse-stream.ts";
import { toStreamEvents } from "./stream.ts";
import { type MessagesRequest, readErrorEnvelope } from "./wire.ts";

export type { FetchLike } from "../sse-stream.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";

/** The API version this client was written against. Sent on every request. */
export const ANTHROPIC_VERSION = "2026-10-21";

export type AnthropicClientOptions = {
  apiKey: string;
  /** Scheme and host, without a path. Defaults to the public API. */
  baseUrl?: string;
  fetch?: FetchLike;
  /**
   * Told about every HTTP exchange of a call that brings no observer of its
   * own. Defaults to an observer that does nothing.
   */
  observer?: WireObserver;
};

/**
 * A hand-written client for the Anthropic Messages API. What is Anthropic's
 * is here: the address, the headers, the error envelope and the stream's
 * vocabulary. Sending, reading the stream and reporting to the observer are
 * shared with every provider (`../sse-stream.ts`).
 */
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
   * Sends one request, with `stream: true` added, and yields the reply's events
   * as they arrive. Nothing is sent until the first event is asked for, and every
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
    options: CallOptions = {},
  ): AsyncGenerator<StreamEvent> {
    yield* streamServerSentEvents({
      fetch: this.#fetch,
      url: `${this.#baseUrl}/v1/messages`,
      headers: {
        "content-type": "application/json",
        "x-api-key": this.#apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: JSON.stringify({ ...request, stream: true }),
      signal: options.signal,
      observer: options.observer ?? this.#observer,
      toEvents: toStreamEvents,
      toError: toApiError,
    });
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
    retryable: isPassingStatus(response.status),
    retryAfterMs: readRetryAfter(response.headers.get("retry-after")),
  });
}
