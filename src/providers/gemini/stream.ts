/**
 * Translates an Interactions API stream into the harness's own
 * `StreamEvent`s (ADR-0051, decision 6). This is the only place that knows
 * that stream's vocabulary.
 *
 * The stream opens and closes each step of a reply itself, so the
 * translation keeps no memory between records, as Anthropic's does: a step
 * is a block, and its index the block's. What the probe of 2026-11-21 saw
 * (`docs/research/2026-11-21-gemini-probe.md`): keep-alive comments while the
 * model works, which the SSE parser drops; `interaction.created`, with no id
 * when nothing is stored; a status update; each step's start, deltas and
 * stop; `interaction.completed` with the status and the counts; then
 * `event: done` with `data: [DONE]`.
 */

import { ApiError } from "../../core/errors.ts";
import type { AssistantBlock, StopKind } from "../../core/reply.ts";
import type { SseRecord } from "../../core/sse.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import type { UsageUpdate } from "../../core/usage.ts";
import { isRecord, type JsonObject } from "../json.ts";
import { readErrorEnvelope } from "./wire.ts";

/** A record that is not a JSON object, or a step's event without the fields it cannot do without. */
export class MalformedEventError extends Error {
  override readonly name = "MalformedEventError";
  readonly body: string;

  constructor(detail: string, body: string) {
    super(`Malformed Interactions API event: ${detail}`);
    this.body = body;
  }
}

/**
 * Maps one SSE record to the stream events it stands for: none for a status
 * update or the closing `[DONE]`, two for the interaction's completion. An
 * event, step or delta type this code does not know becomes `unrecognized`,
 * never an error. The reply ends with the completion, which carries the
 * status and the counts, so one cut off before `[DONE]` is still whole.
 *
 * The JSON's own `event_type` decides what the record is. The SSE `event:`
 * name repeats it and is used only when the JSON has none.
 *
 * @throws {MalformedEventError} if a record is not a JSON object, a step's
 * event has no index, or a call starts without its id and name.
 * @throws {ApiError} if the record is Google reporting an error mid-stream.
 */
export function toStreamEvents(record: SseRecord): StreamEvent[] {
  if (record.data.trim() === "[DONE]") return [];
  const event = decode(record);
  const { event_type: named, interaction, step } = event;
  const type = typeof named === "string" ? named : record.event;
  const { id, model, status, usage } = isRecord(interaction) ? interaction : {};
  switch (type) {
    case "interaction.created":
      // With `store: false` the interaction has no id (ADR-0051, decision 2).
      return [{ type: "message_start", id: textOr(id), model: textOr(model), usage: {} }];
    case "interaction.status_update":
      return []; // the stop comes with the completion; the update stays visible on the wire
    case "step.start":
      return [{ type: "block_start", index: indexOf(event, record), block: blockOf(step, record) }];
    case "step.delta":
      return [deltaOf(event, record)];
    case "step.stop":
      return [{ type: "block_stop", index: indexOf(event, record) }];
    case "interaction.completed":
      return [
        {
          type: "message_delta",
          ...(typeof status === "string" ? { stop: stopKindOf(status), stopReason: status } : {}),
          usage: isRecord(usage) ? usageOf(usage) : {},
        },
        { type: "message_end" },
      ];
    case "error":
      throw toStreamError(event, record);
    default:
      return [{ type: "unrecognized", providerType: type, raw: event }];
  }
}

/**
 * The interaction's status, in core's words (ADR-0051, decision 6). Anything
 * it does not name here, such as `failed` or `cancelled`, is `other`, and the
 * word itself is kept beside it.
 */
export function stopKindOf(status: string): StopKind {
  switch (status) {
    case "completed":
      return "end";
    case "requires_action":
      return "tool";
    case "incomplete":
      return "length";
    default:
      return "other";
  }
}

/**
 * The completion's counts, in core's terms. Google's input count includes
 * what was read from its cache, and core's does not, so the cached part is
 * taken out and reported on its own. Its output count leaves the thoughts out
 * (the probe: 96 + 23 + 55 = 174), and core's includes them, as thinking.
 * `total_tool_use_tokens` is not read: it was 0, and what it counts is not known.
 */
export function usageOf(usage: JsonObject): UsageUpdate {
  const {
    total_input_tokens: input,
    total_cached_tokens: cached,
    total_output_tokens: output,
    total_thought_tokens: thought,
  } = usage;
  const cacheRead = countOf(cached);
  const thinking = countOf(thought);
  const inputTokens = countOf(input);
  const outputTokens = countOf(output);
  return {
    ...(inputTokens === undefined ? {} : { inputTokens: inputTokens - (cacheRead ?? 0) }),
    ...(outputTokens === undefined ? {} : { outputTokens: outputTokens + (thinking ?? 0) }),
    ...(thinking === undefined ? {} : { thinkingTokens: thinking }),
    ...(cacheRead === undefined ? {} : { cacheReadTokens: cacheRead }),
  };
}

/** A step as the block it starts. Arguments given whole at the start are the input's first piece. */
function blockOf(step: unknown, record: SseRecord): AssistantBlock {
  const { type, id, name, arguments: given, signature } = isRecord(step) ? step : {};
  switch (type) {
    case "thought":
      return {
        type: "thinking",
        text: "",
        ...(typeof signature === "string" && signature !== ""
          ? { providerMetadata: { signature } }
          : {}),
      };
    case "model_output":
      return { type: "text", text: "" };
    case "function_call": {
      if (typeof id !== "string" || typeof name !== "string") {
        throw new MalformedEventError(
          "a function call starts without its id and name",
          record.data,
        );
      }
      const input = isRecord(given) && Object.keys(given).length > 0 ? JSON.stringify(given) : "";
      return { type: "tool_call", callId: id, name, input };
    }
    default:
      return { type: "unrecognized", providerType: textOr(type, "step"), raw: step };
  }
}

/** A piece of a step. One of a known type without its field is passed on whole, as an unknown one is. */
function deltaOf(event: JsonObject, record: SseRecord): StreamEvent {
  const index = indexOf(event, record);
  const { delta } = event;
  const { type, text, content, signature, arguments: piece } = isRecord(delta) ? delta : {};
  const { text: summary } = isRecord(content) ? content : {};
  if (type === "text" && typeof text === "string") return { type: "text_delta", index, text };
  if (type === "thought_summary" && typeof summary === "string") {
    return { type: "thinking_delta", index, text: summary };
  }
  if (type === "thought_signature" && typeof signature === "string") {
    return { type: "block_metadata", index, providerMetadata: { signature } };
  }
  if (type === "arguments_delta" && typeof piece === "string") {
    return { type: "tool_input_delta", index, text: piece };
  }
  return { type: "unrecognized", providerType: textOr(type, "step.delta"), raw: event };
}

function indexOf(event: JsonObject, record: SseRecord): number {
  const { index } = event;
  if (typeof index !== "number") {
    throw new MalformedEventError(`"${record.event}" has no numeric "index"`, record.data);
  }
  return index;
}

/** An error reported inside a stream that began with a success status, so it has no HTTP status. */
function toStreamError(event: JsonObject, record: SseRecord): ApiError {
  const { message, code } = readErrorEnvelope(event);
  return new ApiError({
    status: undefined,
    message: `Interactions API error during the stream: ${message ?? "no error details"}`,
    errorType: code,
    requestId: undefined,
    body: record.data,
    // Google's words for a failure that passes are not known yet, nor how it says a request is too long.
    retryable: false,
    window: false,
  });
}

function decode(record: SseRecord): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(record.data);
  } catch {
    throw new MalformedEventError(`"${record.event}" event data is not JSON`, record.data);
  }
  if (!isRecord(parsed)) {
    throw new MalformedEventError(`"${record.event}" event data is not an object`, record.data);
  }
  return parsed;
}

function textOr(value: unknown, otherwise = ""): string {
  return typeof value === "string" ? value : otherwise;
}

function countOf(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}
