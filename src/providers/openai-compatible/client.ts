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
import { createChunkFold } from "./stream.ts";
import { type ChatRequest, readErrorEnvelope, readModelList, refusedForWindow } from "./wire.ts";

export type OpenAiCompatibleClientOptions = {
  /** The endpoint's address up to and including its version, e.g. `http://host:8080/v1`. */
  baseUrl: string;
  /** Sent as a bearer token when given. A local server may need none. */
  apiKey?: string;
  /** What the harness calls itself in `user-agent`, `transparentty/<version>`, given by `main.ts` (ADR-0042). */
  userAgent: string;
  fetch?: FetchLike;
};

/**
 * A hand-written client for an OpenAI-compatible Chat Completions endpoint.
 * What is this family's is here: the address, the headers, the error envelope
 * and the stream's vocabulary. Sending, reading the stream and reporting to the
 * observer are shared with every provider (`../sse-stream.ts`).
 */
export class OpenAiCompatibleClient {
  readonly #baseUrl: string;
  readonly #apiKey: string | undefined;
  readonly #userAgent: string;
  readonly #fetch: FetchLike;

  constructor(options: OpenAiCompatibleClientOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.#apiKey = options.apiKey;
    this.#userAgent = options.userAgent;
    this.#fetch = options.fetch ?? fetch;
  }

  /**
   * Sends one request, with `stream: true` added, and yields the reply's
   * events as they arrive. Each call reads its stream with a fold of its own.
   *
   * @throws {NetworkError} if the connection failed, or the body ended in the middle of a record.
   * @throws {ApiError} if the endpoint answered with an error status, or reported an error mid-stream.
   * @throws {MalformedChunkError} if a record was not a JSON object.
   */
  async *streamChat(request: ChatRequest, options: CallOptions = {}): AsyncGenerator<StreamEvent> {
    yield* streamServerSentEvents({
      fetch: this.#fetch,
      url: `${this.#baseUrl}/chat/completions`,
      headers: { ...this.#headers("text/event-stream"), "content-type": "application/json" },
      body: JSON.stringify({ ...request, stream: true }),
      signal: options.signal,
      observer: options.observer ?? silentWireObserver,
      toEvents: createChunkFold(),
      toError: toApiError,
    });
  }

  /**
   * Asks the endpoint which models it serves, with `GET /models` (ADR-0029).
   * Not every server has the list; one without it answers with an error status.
   *
   * @throws {NetworkError} or {ApiError} as `streamChat` does.
   * @throws {MalformedListError} if the answer is not a list of models.
   */
  async listModels(options: CallOptions = {}): Promise<readonly ListedModel[]> {
    const text = await getWhole({
      fetch: this.#fetch,
      url: `${this.#baseUrl}/models`,
      headers: this.#headers("application/json"),
      signal: options.signal,
      observer: options.observer ?? silentWireObserver,
      toError: toApiError,
    });
    return readModelList(jsonOrUndefined(text));
  }

  /** What every request says: who sends it, what it wants back, and the key when there is one. */
  #headers(accept: string): Record<string, string> {
    return {
      accept,
      "user-agent": this.#userAgent,
      ...(this.#apiKey === undefined ? {} : { authorization: `Bearer ${this.#apiKey}` }),
    };
  }
}

/** Builds an `ApiError` from an error response, whose body may or may not be the JSON envelope. */
function toApiError(response: Response, bodyText: string): ApiError {
  const envelope = readErrorEnvelope(jsonOrUndefined(bodyText));
  const detail = envelope.message ?? (response.statusText || "no error details in response");
  return new ApiError({
    status: response.status,
    message: `OpenAI-compatible endpoint error ${response.status}: ${detail}`,
    errorType: envelope.errorType,
    requestId: response.headers.get("x-request-id") ?? undefined,
    body: bodyText,
    retryable: isPassingStatus(response.status),
    retryAfterMs: readRetryAfter(response.headers.get("retry-after")),
    window: refusedForWindow(envelope),
  });
}
