/**
 * Translates an OpenAI-compatible stream into the harness's own
 * `StreamEvent`s. This is the only place that knows that stream's vocabulary.
 *
 * The stream does not mark where a part of a reply starts or stops: reasoning
 * arrives in one field and the answer in another, chunk after chunk. So the
 * translation keeps a small, explicit state between chunks (ADR-0022): whether
 * the reply has started, which block is open, and the next block's index. It
 * is a pure step function, `applyChunk`, tested like the accumulator, and a
 * fresh fold is made for every call (`createChunkFold`).
 *
 * What the probe of 2026-11-13 saw: the first chunk carries `delta.role`;
 * reasoning comes in `reasoning_content`, then text in `content`; an empty
 * string and `null` mean nothing; `finish_reason` ends the reply's content;
 * a last chunk carries `usage`; `data: [DONE]` ends the stream.
 */

import { ApiError } from "../../core/errors.ts";
import type { StopKind } from "../../core/reply.ts";
import type { SseRecord } from "../../core/sse.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import type { UsageUpdate } from "../../core/usage.ts";
import { isRecord, type JsonObject } from "../json.ts";
import { readErrorEnvelope, refusedForWindow } from "./wire.ts";

/** What has to be remembered between two chunks of one stream. */
export type ChunkState = {
  /** Whether `message_start` has been given. */
  readonly started: boolean;
  /** The reasoning or text block that is open, by its kind and index. */
  readonly open: { readonly kind: "thinking" | "text"; readonly index: number } | undefined;
  /**
   * The calls that are open, by the `index` the endpoint gives each, to the
   * index of their block. A call stays open until the reply's content ends,
   * since the pieces of two calls may come in turn.
   */
  readonly calls: ReadonlyMap<number, number>;
  /** The index the next block gets. */
  readonly next: number;
};

export const FIRST_CHUNK: ChunkState = {
  started: false,
  open: undefined,
  calls: new Map(),
  next: 0,
};

/** A chunk that is not the JSON object the stream is made of. */
export class MalformedChunkError extends Error {
  override readonly name = "MalformedChunkError";
  readonly body: string;

  constructor(detail: string, body: string) {
    super(`Malformed chunk from an OpenAI-compatible endpoint: ${detail}`);
    this.body = body;
  }
}

/**
 * The state after one more record of the stream, and the events it stands for.
 *
 * @throws {MalformedChunkError} if the record is not a JSON object.
 * @throws {ApiError} if the record is the endpoint reporting an error mid-stream.
 */
export function applyChunk(
  state: ChunkState,
  record: SseRecord,
): { readonly state: ChunkState; readonly events: StreamEvent[] } {
  const events: StreamEvent[] = [];
  if (record.data.trim() === "[DONE]") {
    const closed = closeAll(state, events);
    events.push({ type: "message_end" });
    return { state: closed, events };
  }
  const chunk = parse(record.data);
  const { error, choices, usage, id, model } = chunk;
  if (error !== undefined) throw toStreamError(chunk, record.data);

  let now = state;
  if (!now.started) {
    events.push({
      type: "message_start",
      id: typeof id === "string" ? id : "",
      model: typeof model === "string" ? model : "",
      usage: {},
    });
    now = { ...now, started: true };
  }
  const [choice] = Array.isArray(choices) ? choices : [];
  const { delta, finish_reason: finish } = isRecord(choice) ? choice : {};
  const {
    reasoning_content: reasoning,
    content,
    tool_calls: toolCalls,
  } = isRecord(delta) ? delta : {};
  if (isText(reasoning)) {
    now = into(now, "thinking", events);
    events.push({ type: "thinking_delta", index: indexOf(now), text: reasoning });
  }
  if (isText(content)) {
    now = into(now, "text", events);
    events.push({ type: "text_delta", index: indexOf(now), text: content });
  }
  for (const piece of Array.isArray(toolCalls) ? toolCalls : []) {
    now = callPiece(now, piece, chunk, events);
  }
  if (typeof finish === "string") {
    now = closeAll(now, events);
    events.push({ type: "message_delta", stop: stopKindOf(finish), stopReason: finish, usage: {} });
  }
  if (isRecord(usage)) events.push({ type: "message_delta", usage: usageOf(usage) });
  return { state: now, events };
}

/** A fold for one call's stream: each record in, its events out. */
export function createChunkFold(): (record: SseRecord) => StreamEvent[] {
  let state = FIRST_CHUNK;
  return (record) => {
    const step = applyChunk(state, record);
    state = step.state;
    return step.events;
  };
}

/**
 * The endpoint's word for why a reply stopped, in core's words. Anything it
 * does not name here is `other`, and the word itself is kept beside it.
 */
export function stopKindOf(finishReason: string): StopKind {
  switch (finishReason) {
    case "stop":
      return "end";
    case "length":
      return "length";
    case "content_filter":
      return "refused";
    case "tool_calls":
      return "tool";
    default:
      return "other";
  }
}

/**
 * The counts of the last chunk, in core's terms. `prompt_tokens` includes the
 * tokens read from the server's cache, and core's input count does not, as
 * with Anthropic, so the cached part is taken out and reported on its own.
 * `reasoning_tokens` is not read: the probe saw this server report 0 for
 * every reply, all of which reasoned.
 */
export function usageOf(usage: JsonObject): UsageUpdate {
  const {
    prompt_tokens: prompt,
    completion_tokens: completion,
    prompt_tokens_details: details,
  } = usage;
  const { cached_tokens: cached } = isRecord(details) ? details : {};
  const cacheRead = typeof cached === "number" ? cached : undefined;
  return {
    ...(typeof prompt === "number" ? { inputTokens: prompt - (cacheRead ?? 0) } : {}),
    ...(typeof completion === "number" ? { outputTokens: completion } : {}),
    ...(cacheRead === undefined ? {} : { cacheReadTokens: cacheRead }),
  };
}

/** Opens a block of this kind unless one is open already, closing any other first. */
function into(state: ChunkState, kind: "thinking" | "text", events: StreamEvent[]): ChunkState {
  if (state.open?.kind === kind) return state;
  const closed = close(state, events);
  const index = closed.next;
  events.push({
    type: "block_start",
    index,
    block: kind === "thinking" ? { type: "thinking", text: "" } : { type: "text", text: "" },
  });
  return { ...closed, open: { kind, index }, next: index + 1 };
}

/**
 * One piece of a call. The first piece of a call names it and starts its
 * block; every piece may carry some of its input. The probe saw the name come
 * whole in the first piece, so a call without a name there, or a later piece
 * that names it again, cannot be followed and is passed on whole.
 */
function callPiece(
  state: ChunkState,
  piece: unknown,
  chunk: JsonObject,
  events: StreamEvent[],
): ChunkState {
  const { index: given, id, function: called } = isRecord(piece) ? piece : {};
  const { name, arguments: input } = isRecord(called) ? called : {};
  const at = typeof given === "number" ? given : 0;
  let now = state;
  let index = now.calls.get(at);
  if (index === undefined) {
    if (!isText(name)) {
      events.push({ type: "unrecognized", providerType: "tool_calls", raw: chunk });
      return now;
    }
    now = close(now, events);
    index = now.next;
    const callId = typeof id === "string" ? id : "";
    events.push({
      type: "block_start",
      index,
      block: { type: "tool_call", callId, name, input: "" },
    });
    now = { ...now, calls: new Map(now.calls).set(at, index), next: index + 1 };
  } else if (isText(name)) {
    events.push({ type: "unrecognized", providerType: "tool_calls", raw: chunk });
  }
  if (isText(input)) events.push({ type: "tool_input_delta", index, text: input });
  return now;
}

function close(state: ChunkState, events: StreamEvent[]): ChunkState {
  if (state.open === undefined) return state;
  events.push({ type: "block_stop", index: state.open.index });
  return { ...state, open: undefined };
}

/** Ends every block that is open: the reply's content is over. */
function closeAll(state: ChunkState, events: StreamEvent[]): ChunkState {
  const closed = close(state, events);
  for (const index of closed.calls.values()) events.push({ type: "block_stop", index });
  return { ...closed, calls: new Map() };
}

function indexOf(state: ChunkState): number {
  return state.open?.index ?? 0;
}

/** A field that carries text: a string that is not empty. `null` and `""` mean nothing. */
function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function parse(data: string): JsonObject {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    throw new MalformedChunkError("a record is not JSON", data);
  }
  if (!isRecord(value)) throw new MalformedChunkError("a record is not a JSON object", data);
  return value;
}

function toStreamError(chunk: JsonObject, data: string): ApiError {
  const envelope = readErrorEnvelope(chunk);
  const { message, errorType } = envelope;
  return new ApiError({
    status: undefined,
    message: `OpenAI-compatible endpoint error during the stream: ${message ?? "no details"}`,
    errorType,
    requestId: undefined,
    body: data,
    retryable: false,
    window: refusedForWindow(envelope),
  });
}
