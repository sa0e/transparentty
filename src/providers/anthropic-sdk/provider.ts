/**
 * Anthropic's Messages API through the official SDK, behind the core's
 * `Provider` port (ADR-0040): a second implementation beside the
 * hand-written client, to test the port and to cross-check our HTTP and
 * stream reading. It shares what is not the SDK's job with the hand-written
 * adapter: the request body (`toMessagesRequest`), the mapping of events
 * (`toStreamEvents`) and of the model list (`readModelsPage`). What is the
 * SDK's own is HTTP, the parsing of the stream, and its errors, which are
 * mapped to the core's here. This folder is the only place that imports it.
 */

import Anthropic, { APIConnectionError, APIError, APIUserAbortError } from "@anthropic-ai/sdk";
import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages/messages";
import { ApiError, NetworkError } from "../../core/errors.ts";
import type { CallOptions, ListedModel, ModelRequest, Provider } from "../../core/provider.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import { silentWireObserver, type WireObserver } from "../../core/wire-observer.ts";
import { streamErrorOf, toStreamEvents } from "../anthropic/stream.ts";
import {
  type AnthropicSettings,
  readErrorEnvelope,
  readModelsPage,
  toMessagesRequest,
} from "../anthropic/wire.ts";
import { observedFetch } from "../observed-fetch.ts";
import { type FetchLike, isPassingStatus, readRetryAfter } from "../sse-stream.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";

/**
 * The SDK's timeout, set as far off as a timer goes: the harness's watch for
 * silence ends a call that goes quiet (ADR-0017, ADR-0040 decision 7).
 */
const NO_TIMEOUT = 2_147_483_647;

export type AnthropicSdkOptions = {
  readonly apiKey: string;
  /** Scheme and host, without a path. Defaults to the public API. */
  readonly baseUrl?: string;
  readonly fetch?: FetchLike;
};

export class AnthropicSdkProvider implements Provider {
  readonly name = "anthropic-sdk";
  /** The same provider as `anthropic`, so the same rule for its signed reasoning. */
  readonly reasoning = "while_unchanged";
  readonly cacheMarkers = true;
  readonly settings: AnthropicSettings;
  readonly #options: AnthropicSdkOptions;

  constructor(options: AnthropicSdkOptions, settings: AnthropicSettings) {
    this.#options = options;
    this.settings = settings;
  }

  /**
   * A client for one call: its traffic reported to that call's observer, and
   * nothing done that the log would not show (ADR-0040, decisions 5 to 8):
   * no retries of its own, no timeout of its own, no tracing, no logging, no
   * setting read from the environment.
   */
  #client(observer: WireObserver | undefined): Anthropic {
    return new Anthropic({
      apiKey: this.#options.apiKey,
      baseURL: this.#options.baseUrl ?? DEFAULT_BASE_URL,
      fetch: observedFetch(this.#options.fetch ?? fetch, observer ?? silentWireObserver),
      maxRetries: 0,
      timeout: NO_TIMEOUT,
      openTelemetry: false,
      logLevel: "off",
      // Given, so that ANTHROPIC_WEBHOOK_SIGNING_KEY is not read; no webhook is ever checked here.
      webhookKey: null,
    });
  }

  /**
   * @throws {UnsendableRequestError} before anything is sent, as the hand-written adapter does.
   * @throws {ApiError}, {NetworkError} or the runtime's abort, mapped from the SDK's errors.
   */
  async *stream(request: ModelRequest, options: CallOptions = {}): AsyncGenerator<StreamEvent> {
    // The same body the hand-written client sends; the SDK's parameter type describes the same JSON.
    const body = { ...toMessagesRequest(request, this.settings), stream: true };
    try {
      const events = await this.#client(options.observer).messages.create(
        body as unknown as MessageCreateParamsStreaming,
        { signal: options.signal ?? null },
      );
      // Each event is the wire's JSON, parsed: mapped as the hand-written client maps a record.
      for await (const event of events) {
        yield* toStreamEvents({ event: event.type, data: JSON.stringify(event) });
      }
    } catch (error) {
      throw toCoreError(error, options.signal);
    }
  }

  async listModels(options: CallOptions = {}): Promise<readonly ListedModel[]> {
    try {
      const data: unknown[] = [];
      const pages = this.#client(options.observer).models.list(
        {},
        { signal: options.signal ?? null },
      );
      for await (const model of pages) data.push(model);
      return readModelsPage({ data, has_more: false }).models;
    } catch (error) {
      throw toCoreError(error, options.signal);
    }
  }
}

/**
 * The core's error for one the SDK threw (ADR-0040, decision 9), so the
 * harness's rules for trying again hold as they are: an abort stays the
 * runtime's; a failed connection is a `NetworkError`; an error status is an
 * `ApiError` as the hand-written client builds it; an error reported in the
 * middle of the stream is the one the hand-written client throws for it.
 * Anything else, our own mapping's errors included, passes as it is.
 */
export function toCoreError(error: unknown, signal: AbortSignal | undefined): unknown {
  if (error instanceof APIUserAbortError) {
    return signal?.reason ?? new DOMException("The call was stopped.", "AbortError");
  }
  if (error instanceof APIConnectionError) {
    // The SDK wraps what fetch threw; the core's error keeps that, as the hand-written client's does.
    return new NetworkError(
      "Request to Anthropic failed before a complete response was received",
      error.cause ?? error,
    );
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
    retryable: isPassingStatus(error.status),
    retryAfterMs: readRetryAfter(error.headers?.get("retry-after") ?? null),
  });
}
