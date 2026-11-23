/**
 * Translates the Anthropic Messages API's streaming events into the harness's
 * own `StreamEvent`s. This is the only place that knows Anthropic's streaming
 * vocabulary.
 *
 * The translation keeps no memory between records: each one is mapped on its
 * own, and putting the results together is the accumulator's job.
 */

import { ApiError } from "../../core/errors.ts";
import type { AssistantBlock, StopKind } from "../../core/reply.ts";
import type { SseRecord } from "../../core/sse.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import { isRecord, type JsonObject } from "../json.ts";
import {
  MalformedResponseError,
  parseBlock,
  parseUsageUpdate,
  readErrorEnvelope,
  refusedForWindow,
  type WireResponseBlock,
} from "./wire.ts";

/**
 * Maps one SSE record to the stream events it stands for: usually one, none
 * for a `ping`. An event or delta type this code does not know becomes an
 * `unrecognized` event, never an error: the API adds types over time.
 *
 * The JSON's own `type` decides what the record is. The SSE `event:` name
 * repeats it and is used only when the JSON has none.
 *
 * @throws {MalformedResponseError} if a known event does not have its documented shape.
 * @throws {ApiError} if the record is the provider reporting an error mid-stream.
 */
export function toStreamEvents(record: SseRecord): StreamEvent[] {
  const event = decode(record);
  const { type } = event;

  switch (type) {
    case "ping":
      return []; // a keep-alive: it carries nothing, and stays visible on the wire
    case "message_start":
      return [messageStart(event)];
    case "content_block_start": {
      const index = blockIndex(event);
      const { content_block: block } = event;
      return [
        { type: "block_start", index, block: toAssistantBlock(parseBlock(block, index, event)) },
      ];
    }
    case "content_block_delta":
      return [blockDelta(event)];
    case "content_block_stop":
      return [{ type: "block_stop", index: blockIndex(event) }];
    case "message_delta": {
      const { delta, usage } = event;
      const { stop_reason: stopReason } = isRecord(delta) ? delta : {};
      return [
        {
          type: "message_delta",
          ...(typeof stopReason === "string" ? { stop: stopKindOf(stopReason), stopReason } : {}),
          usage: usage === undefined ? {} : parseUsageUpdate(usage, event),
        },
      ];
    }
    case "message_stop":
      return [{ type: "message_end" }];
    case "error":
      throw toStreamError(event, record);
    default:
      return [unrecognized(typeof type === "string" ? type : record.event, event)];
  }
}

/**
 * Anthropic's word for why a reply stopped, in core's words. Anything it does
 * not name here, such as `stop_sequence` or `pause_turn`, is `other`, and the
 * word itself is kept beside it.
 */
export function stopKindOf(stopReason: string): StopKind {
  switch (stopReason) {
    case "end_turn":
      return "end";
    case "max_tokens":
      return "length";
    case "model_context_window_exceeded":
      return "window";
    case "refusal":
      return "refused";
    case "tool_use":
      return "tool";
    default:
      return "other";
  }
}

function decode(record: SseRecord): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(record.data);
  } catch {
    throw new MalformedResponseError(`"${record.event}" event data is not valid JSON`, record.data);
  }
  if (!isRecord(parsed)) {
    throw new MalformedResponseError(`"${record.event}" event data is not an object`, parsed);
  }
  return parsed;
}

function messageStart(event: JsonObject): StreamEvent {
  const { message } = event;
  const { id, model, usage } = isRecord(message) ? message : {};
  if (typeof id !== "string" || typeof model !== "string") {
    throw new MalformedResponseError("message_start has no message id and model", event);
  }
  return { type: "message_start", id, model, usage: parseUsageUpdate(usage, event) };
}

function blockDelta(event: JsonObject): StreamEvent {
  const index = blockIndex(event);
  const { delta } = event;
  const { type, text, thinking, signature, partial_json: json } = isRecord(delta) ? delta : {};

  switch (type) {
    case "text_delta":
      if (typeof text !== "string") throw missingField("text_delta", "text", event);
      return { type: "text_delta", index, text };
    case "input_json_delta":
      if (typeof json !== "string") throw missingField("input_json_delta", "partial_json", event);
      return { type: "tool_input_delta", index, text: json };
    case "thinking_delta":
      if (typeof thinking !== "string") throw missingField("thinking_delta", "thinking", event);
      return { type: "thinking_delta", index, text: thinking };
    case "signature_delta":
      if (typeof signature !== "string") throw missingField("signature_delta", "signature", event);
      return { type: "block_metadata", index, providerMetadata: { signature } };
    default:
      return unrecognized(typeof type === "string" ? type : "content_block_delta", event);
  }
}

/**
 * A block as it stands when it starts. A thinking block starts with an empty
 * signature, which is not metadata yet: the real one follows in a
 * `signature_delta`.
 */
function toAssistantBlock(block: WireResponseBlock): AssistantBlock {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text };
    case "thinking": {
      const { signature } = block;
      const hasSignature = signature !== undefined && signature !== "";
      return {
        type: "thinking",
        text: block.thinking,
        ...(hasSignature ? { providerMetadata: { signature } } : {}),
      };
    }
    case "tool_use": {
      const { id, name, input, rest } = block;
      // The input's JSON follows in pieces; an input given whole at the start is its first piece.
      const text = Object.keys(input).length === 0 ? "" : JSON.stringify(input);
      return {
        type: "tool_call",
        callId: id,
        name,
        input: text,
        ...(Object.keys(rest).length === 0 ? {} : { providerMetadata: rest }),
      };
    }
    case "unrecognized":
      return { type: "unrecognized", providerType: block.wireType, raw: block.raw };
  }
}

function blockIndex(event: JsonObject): number {
  const { type, index } = event;
  if (typeof index !== "number") {
    throw new MalformedResponseError(`${String(type)} has no numeric "index"`, event);
  }
  return index;
}

/**
 * The error the provider reported in the middle of a stream, from its
 * record's `data`: for an adapter that met the record through another
 * reader, such as the SDK (ADR-0040), so the error is the one the record
 * itself would give.
 */
export function streamErrorOf(data: string): ApiError {
  const record: SseRecord = { event: "error", data };
  return toStreamError(decode(record), record);
}

/** An error reported inside a stream that began with a success status, so it has no HTTP status. */
function toStreamError(event: JsonObject, record: SseRecord): ApiError {
  const envelope = readErrorEnvelope(event);
  return new ApiError({
    status: undefined,
    message: `Anthropic API error during the stream: ${envelope.message ?? "no error details"}`,
    errorType: envelope.errorType,
    requestId: envelope.requestId,
    body: record.data,
    retryable: PASSING_ERRORS.has(envelope.errorType ?? ""),
    window: refusedForWindow(envelope),
  });
}

/** The error types that say the fault was the provider's or a limit's, not the request's. */
const PASSING_ERRORS: ReadonlySet<string> = new Set([
  "overloaded_error",
  "api_error",
  "rate_limit_error",
]);

function unrecognized(providerType: string, raw: JsonObject): StreamEvent {
  return { type: "unrecognized", providerType, raw };
}

function missingField(deltaType: string, field: string, event: JsonObject) {
  return new MalformedResponseError(`${deltaType} has no string "${field}"`, event);
}
