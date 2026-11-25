/**
 * Anthropic's Messages API through the official SDK, behind the core's
 * `Provider` port: built beside the hand-written client to test the port
 * (ADR-0040), and Anthropic's only client since the review (ADR-0041). What
 * is not the SDK's job is ours, beside it in this folder: the request body
 * (`toMessagesRequest`), the mapping of events (`toStreamEvents`) and of the
 * model list (`readModels`). What is the SDK's own is HTTP, the parsing
 * of the stream, and its errors, which are mapped to the core's here. This
 * file is the only place that imports it; the account's reader asks it for a
 * client (ADR-0056).
 */

import Anthropic, {
  AnthropicError,
  APIConnectionError,
  APIError,
  APIUserAbortError,
} from "@anthropic-ai/sdk";
import type {
  MessageCreateParamsStreaming,
  RawMessageStreamEvent,
} from "@anthropic-ai/sdk/resources/messages/messages";
import { ApiError, NetworkError } from "../../core/errors.ts";
import type { CallOptions, ListedModel, ModelRequest, Provider } from "../../core/provider.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import { silentWireObserver, type WireObserver } from "../../core/wire-observer.ts";
import { observedFetch } from "../observed-fetch.ts";
import { type FetchLike, isPassingStatus, readRetryAfter } from "../sse-stream.ts";
import { ANTHROPIC_PRICES } from "./prices.ts";
import { streamErrorOf, toStreamEvents } from "./stream.ts";
import {
  type AnthropicSettings,
  MalformedResponseError,
  readErrorEnvelope,
  readModels,
  refusedAtSpendCap,
  refusedForWindow,
  toMessagesRequest,
} from "./wire.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";

/**
 * The SDK's timeout, set as far off as a timer goes: the harness's watch for
 * silence ends a call that goes quiet (ADR-0017, ADR-0040 decision 7).
 */
const NO_TIMEOUT = 2_147_483_647;

/** The `NetworkError`'s message for a connection, or a body, that failed. */
const FAILED = "Request to Anthropic failed before a complete response was received";

export type AnthropicSdkOptions = {
  readonly apiKey: string;
  /** Scheme and host, without a path. Defaults to the public API. */
  readonly baseUrl?: string;
  readonly fetch?: FetchLike;
};

export class AnthropicSdkProvider implements Provider {
  readonly name = "anthropic";
  readonly prices = ANTHROPIC_PRICES;
  /** Anthropic's rule for its signed reasoning. */
  readonly reasoning = "while_unchanged";
  readonly cacheMarkers = true;
  readonly settings: AnthropicSettings;
  readonly #options: AnthropicSdkOptions;

  constructor(options: AnthropicSdkOptions, settings: AnthropicSettings) {
    this.#options = options;
    this.settings = settings;
  }

  #client(observer: WireObserver | undefined): Anthropic {
    return clientOf(this.#options, observer);
  }

  /**
   * @throws {UnsendableRequestError} before anything is sent.
   * @throws {ApiError}, {NetworkError} or {MalformedResponseError}, mapped from the SDK's errors.
   * @throws the call's abort, when it is stopped before the reply's end.
   */
  async *stream(request: ModelRequest, options: CallOptions = {}): AsyncGenerator<StreamEvent> {
    const { signal } = options;
    // The body toMessagesRequest builds; the SDK's parameter type describes the same JSON.
    const body = { ...toMessagesRequest(request, this.settings), stream: true };
    let reading: AsyncIterator<RawMessageStreamEvent>;
    try {
      const events = await this.#client(options.observer).messages.create(
        body as unknown as MessageCreateParamsStreaming,
        { signal: signal ?? null },
      );
      reading = events[Symbol.asyncIterator]();
    } catch (error) {
      throw toCoreError(error, signal);
    }
    let ended = false;
    try {
      // Read by hand, so only what the SDK throws is mapped; our own mapping's errors pass as they are.
      for (;;) {
        let next: IteratorResult<RawMessageStreamEvent>;
        try {
          next = await reading.next();
        } catch (error) {
          throw toReadError(error, signal, "event data is not valid JSON");
        }
        if (next.done === true) break;
        const event = next.value;
        if (event.type === "message_stop") ended = true;
        // Each event is the wire's JSON, parsed: mapped as stream.ts maps a record.
        yield* toStreamEvents({ event: event.type, data: JSON.stringify(event) });
      }
    } finally {
      // Reached early when the caller stops reading or our mapping throws: the SDK then stops the request.
      await reading.return?.();
    }
    // The SDK ends quietly when the call is stopped; the port says a stop ends it with the call's abort.
    if (!ended && signal?.aborted === true) throw signal.reason;
  }

  async listModels(options: CallOptions = {}): Promise<readonly ListedModel[]> {
    const { signal } = options;
    const entries: unknown[] = [];
    try {
      // The SDK asks for each page in turn.
      const pages = this.#client(options.observer).models.list({}, { signal: signal ?? null });
      for await (const model of pages) entries.push(model);
    } catch (error) {
      throw toReadError(error, signal, 'A list of models has no "data" array');
    }
    return readModels(entries);
  }
}

/**
 * A client for one call: its traffic reported to that call's observer, and
 * nothing done that the log would not show (ADR-0040, decisions 5 to 8):
 * no retries of its own, no timeout of its own, no tracing, no logging, no
 * setting read from the environment. The account's reader (ADR-0056) is
 * given one here too, so the SDK is made in one place.
 */
export function clientOf(
  options: AnthropicSdkOptions,
  observer: WireObserver | undefined,
): Anthropic {
  return new Anthropic({
    apiKey: options.apiKey,
    baseURL: options.baseUrl ?? DEFAULT_BASE_URL,
    fetch: observedFetch(options.fetch ?? fetch, observer ?? silentWireObserver),
    maxRetries: 0,
    timeout: NO_TIMEOUT,
    openTelemetry: false,
    logLevel: "off",
    // Given, so that ANTHROPIC_WEBHOOK_SIGNING_KEY is not read; no webhook is ever checked here.
    webhookKey: null,
  });
}

/**
 * The core's error for one the SDK threw (ADR-0040, decision 9), so the
 * harness's rules for trying again hold as they are: an abort stays the
 * runtime's; a failed connection is a `NetworkError`; an error status is an
 * `ApiError` with its status, error type, request id and wait; an error
 * reported in the middle of the stream is the one stream.ts builds for its
 * record. Anything else passes as it is.
 */
export function toCoreError(error: unknown, signal: AbortSignal | undefined): unknown {
  if (error instanceof APIUserAbortError) {
    return signal?.reason ?? new DOMException("The call was stopped.", "AbortError");
  }
  if (error instanceof APIConnectionError) {
    // The SDK wraps what fetch threw; the core's error keeps that as its cause.
    return new NetworkError(FAILED, error.cause ?? error);
  }
  if (!(error instanceof APIError)) return error;
  const body = typeof error.error === "string" ? error.error : JSON.stringify(error.error ?? {});
  if (error.status === undefined) return streamErrorOf(body);
  const envelope = readErrorEnvelope(error.error);
  const detail = envelope.message ?? "no error details in response";
  return new ApiError({
    status: error.status,
    message: `Anthropic API error ${error.status}: ${detail}`,
    errorType: envelope.errorType,
    requestId: envelope.requestId ?? error.requestID ?? undefined,
    body,
    // A refusal at the spend cap is a 429 that does not pass until the month turns (ADR-0056).
    retryable: isPassingStatus(error.status) && !refusedAtSpendCap(envelope),
    retryAfterMs: readRetryAfter(error.headers?.get("retry-after") ?? null),
    window: refusedForWindow(envelope),
  });
}

/**
 * The core's error for one the SDK threw while it read a response, where it
 * passes on what the runtime threw (ADR-0040, decision 9): its own errors as
 * `toCoreError` maps them; an abort as the call's own; data that is not JSON
 * as a `MalformedResponseError` that says `notJson`; and anything else, a
 * body that broke off, as a `NetworkError`, as `sse-stream.ts` wraps it.
 */
export function toReadError(
  error: unknown,
  signal: AbortSignal | undefined,
  notJson: string,
  api?: string,
): unknown {
  if (error instanceof AnthropicError) return toCoreError(error, signal);
  if (error instanceof Error && error.name === "AbortError") return signal?.reason ?? error;
  if (error instanceof SyntaxError) return new MalformedResponseError(notJson, error.message, api);
  return new NetworkError(FAILED, error);
}
