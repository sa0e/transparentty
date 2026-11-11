/**
 * What the harness records about its own work, one entry per thing that happened.
 *
 * An `AgentEvent` is an envelope (id, time, parent) around a body that states
 * facts. It carries no display text: each interface writes its own line from
 * the facts. Events cross a process boundary, so every field must survive
 * `JSON.stringify` unchanged: no class instances, no `undefined` values.
 */

import { ApiError } from "./errors.ts";
import type { AssistantReply } from "./reply.ts";
import type { StreamEvent } from "./stream-event.ts";
import type { WireHeaders, WireRequest } from "./wire-observer.ts";

/** An event's position in its log, counted from 1. A later event has a larger id. */
export type EventId = number;

/**
 * A failure as plain data. The stack is dropped, and so is an `ApiError`'s
 * body, which the log already holds as the chunks of the response.
 */
export type ErrorDescription = {
  readonly name: string;
  readonly message: string;
  /** From an `ApiError`: the HTTP status of the error response. */
  readonly status?: number;
  /** From an `ApiError`: the provider's machine-readable error type. */
  readonly errorType?: string;
  /** From an `ApiError`: the provider's id for the request. */
  readonly requestId?: string;
  readonly cause?: ErrorDescription;
};

/** A finished reply's token counts. A count the provider did not report is absent, never 0. */
export type UsageReport = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly thinkingTokens?: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
};

/**
 * What happened. The five `wire_*` kinds mirror the `WireObserver` calls; the
 * four that follow a request name its `wire_request_sent` event as their parent.
 */
export type EventBody =
  /** A request exactly as sent, credentials redacted, so it can be shown or built again. */
  | { readonly kind: "wire_request_sent"; readonly request: WireRequest }
  | {
      readonly kind: "wire_response_started";
      readonly status: number;
      readonly headers: WireHeaders;
    }
  | { readonly kind: "wire_response_chunk"; readonly text: string }
  | { readonly kind: "wire_response_ended" }
  | { readonly kind: "wire_request_failed"; readonly error: ErrorDescription }
  /** One step of a reply arriving, as the provider adapter translated it. */
  | { readonly kind: "reply"; readonly event: StreamEvent }
  /** The reply arrived whole. Its content is in the `reply` events before this one. */
  | { readonly kind: "reply_completed"; readonly stopReason: string; readonly usage: UsageReport }
  /** No whole reply was obtained: the call failed, or what arrived could not be assembled. */
  | { readonly kind: "reply_failed"; readonly error: ErrorDescription };

export type AgentEvent = EventBody & {
  readonly id: EventId;
  /** When the event was appended, in milliseconds since 1970. Order comes from `id`, not from this. */
  readonly time: number;
  /** The earlier event this one belongs under, if any. */
  readonly parent?: EventId;
};

/** The events that report HTTP traffic. */
export type WireEvent = Extract<AgentEvent, { readonly kind: `wire_${string}` }>;

/** The event that closes a reply which arrived whole. */
export function replyCompleted(reply: AssistantReply): EventBody {
  const { inputTokens, outputTokens, thinkingTokens, cacheReadTokens, cacheWriteTokens } =
    reply.usage;
  return {
    kind: "reply_completed",
    stopReason: reply.stopReason,
    usage: {
      inputTokens,
      outputTokens,
      ...(thinkingTokens === undefined ? {} : { thinkingTokens }),
      ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
      ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
    },
  };
}

/** How many causes deep a description follows, so a chain that loops still ends. */
const MAX_CAUSES = 8;

/** Turns anything that was thrown into an `ErrorDescription`. */
export function describeError(error: unknown, causesLeft = MAX_CAUSES): ErrorDescription {
  if (!(error instanceof Error)) return { name: "NonError", message: String(error) };
  const api = error instanceof ApiError ? error : undefined;
  return {
    name: error.name,
    message: error.message,
    ...(api?.status === undefined ? {} : { status: api.status }),
    ...(api?.errorType === undefined ? {} : { errorType: api.errorType }),
    ...(api?.requestId === undefined ? {} : { requestId: api.requestId }),
    ...(error.cause === undefined || causesLeft === 0
      ? {}
      : { cause: describeError(error.cause, causesLeft - 1) }),
  };
}
