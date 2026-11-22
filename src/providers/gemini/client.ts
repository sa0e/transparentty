import { ApiError } from "../../core/errors.ts";
import type { CallOptions, ListedModel } from "../../core/provider.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import { silentWireObserver } from "../../core/wire-observer.ts";
import {
  type FetchLike,
  getWhole,
  isPassingStatus,
  jsonOrUndefined,
  readRetryAfter,
  streamServerSentEvents,
} from "../sse-stream.ts";
import { readModelList } from "./models.ts";
import { toStreamEvents } from "./stream.ts";
import { type InteractionsRequest, readErrorEnvelope } from "./wire.ts";

/** Google's address for the Gemini API, up to its version. The Interactions API is still under `v1beta`. */
export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export type GeminiClientOptions = {
  /** Google's key, sent in `x-goog-api-key` and never in the address. */
  apiKey: string;
  /** Another address, up to and including its version: a proxy, or a stand-in. Google's when absent. */
  baseUrl?: string | undefined;
  /** What the harness calls itself in `user-agent`, `transparentty/<version>`, given by `main.ts` (ADR-0042). */
  userAgent: string;
  fetch?: FetchLike;
};

/**
 * A hand-written client for Google's Interactions API (ADR-0052). What is
 * Google's is here: the address, the headers and the error envelope; the
 * stream's vocabulary is `./stream.ts`. Sending, reading the stream and
 * reporting to the observer are shared with every provider (`../sse-stream.ts`).
 */
export class GeminiClient {
  readonly #baseUrl: string;
  readonly #apiKey: string;
  readonly #userAgent: string;
  readonly #fetch: FetchLike;

  constructor(options: GeminiClientOptions) {
    this.#baseUrl = (options.baseUrl ?? GEMINI_BASE_URL).replace(/\/+$/, "");
    this.#apiKey = options.apiKey;
    this.#userAgent = options.userAgent;
    this.#fetch = options.fetch ?? fetch;
  }

  /**
   * Sends one interaction, with `stream: true` added, and yields the reply's
   * events as they arrive. Nothing is stored on Google's side: the body says
   * `store: false` (ADR-0052, decision 2).
   *
   * @throws {NetworkError} if the connection failed, or the body ended in the middle of a record.
   * @throws {ApiError} if Google answered with an error status, or reported an error mid-stream.
   * @throws {MalformedEventError} if a record was not the JSON the stream is made of.
   */
  async *streamInteraction(
    request: InteractionsRequest,
    options: CallOptions = {},
  ): AsyncGenerator<StreamEvent> {
    yield* streamServerSentEvents({
      fetch: this.#fetch,
      url: `${this.#baseUrl}/interactions`,
      headers: { ...this.#headers("text/event-stream"), "content-type": "application/json" },
      body: JSON.stringify({ ...request, stream: true }),
      signal: options.signal,
      observer: options.observer ?? silentWireObserver,
      toEvents: toStreamEvents,
      toError: toApiError,
    });
  }

  /**
   * Asks Google which models the key may use, with `GET /models`, and keeps
   * those the adapter's table names (ADR-0052, decision 7). One page of up to
   * a thousand; Google listed 65 on 2026-11-21.
   *
   * @throws {NetworkError} or {ApiError} as `streamInteraction` does.
   * @throws {MalformedListError} if the answer is not a list of models.
   */
  async listModels(options: CallOptions = {}): Promise<readonly ListedModel[]> {
    const text = await getWhole({
      fetch: this.#fetch,
      url: `${this.#baseUrl}/models?pageSize=1000`,
      headers: this.#headers("application/json"),
      signal: options.signal,
      observer: options.observer ?? silentWireObserver,
      toError: toApiError,
    });
    return readModelList(jsonOrUndefined(text));
  }

  /** What every request says: who sends it, what it wants back, and the key. */
  #headers(accept: string): Record<string, string> {
    return { accept, "user-agent": this.#userAgent, "x-goog-api-key": this.#apiKey };
  }
}

/**
 * Builds an `ApiError` from an error response, whose body may or may not be
 * one of Google's envelopes. A 429 or a 5xx may be tried again, as for every
 * provider. How Google says a request is too long for the window has not been
 * seen, so no error says so yet (ADR-0052).
 */
function toApiError(response: Response, bodyText: string): ApiError {
  const { message, code } = readErrorEnvelope(jsonOrUndefined(bodyText));
  const detail = message ?? (response.statusText || "no error details in response");
  return new ApiError({
    status: response.status,
    message: `Gemini API error ${response.status}: ${detail}`,
    errorType: code,
    requestId: undefined,
    body: bodyText,
    retryable: isPassingStatus(response.status),
    retryAfterMs: readRetryAfter(response.headers.get("retry-after")),
    window: false,
  });
}
