import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "../../core/accumulator.ts";
import { ApiError } from "../../core/errors.ts";
import { createSseParser, type SseRecord } from "../../core/sse.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import {
  applyChunk,
  createChunkFold,
  FIRST_CHUNK,
  MalformedChunkError,
  stopKindOf,
  usageOf,
} from "./stream.ts";

const recording = (name: string): SseRecord[] => [
  ...createSseParser().push(
    readFileSync(
      new URL(`../../../test/fixtures/openai-compatible/${name}`, import.meta.url),
      "utf8",
    ),
  ),
];

/** Every event a whole stream gives, through one fold. */
const eventsOf = (records: readonly SseRecord[]): StreamEvent[] => {
  const fold = createChunkFold();
  return records.flatMap((record) => fold(record));
};

const replyOf = (events: readonly StreamEvent[]) =>
  completeReply(events.reduce(applyStreamEvent, EMPTY_DRAFT));

/** A record as the endpoint writes it. */
const chunk = (body: object): SseRecord => ({ event: "message", data: JSON.stringify(body) });
const delta = (fields: object, more: object = {}): SseRecord =>
  chunk({ id: "chatcmpl-x", model: "m", choices: [{ index: 0, delta: fields, ...more }] });
const DONE: SseRecord = { event: "message", data: "[DONE]" };

describe("the recorded streams", () => {
  test("puts the reasoning recording together into a reply of reasoning, then text, with its counts", () => {
    const reply = replyOf(eventsOf(recording("stream-reasoning.sse")));

    expect(reply.blocks.map((block) => block.type)).toEqual(["thinking", "text"]);
    expect(reply.blocks[1]).toEqual({ type: "text", text: "Hi, how are you today?" });
    expect(reply.blocks[0]?.type === "thinking" && reply.blocks[0].text.length).toBe(7932);
    expect(reply).toMatchObject({
      model: "unsloth/Qwen3.6-35B-A3B-MTP-GGUF",
      stop: "end",
      stopReason: "stop",
      usage: { inputTokens: 16, outputTokens: 2596, cacheReadTokens: 0 },
    });
    expect(reply.usage.thinkingTokens).toBeUndefined();
  });

  test("keeps the tool call of the other recording whole, unrecognized, and stops with other", () => {
    const events = eventsOf(recording("stream-tool-call.sse"));
    const reply = replyOf(events);

    expect(events.filter((event) => event.type === "unrecognized")).toHaveLength(6);
    expect(reply.blocks.map((block) => block.type)).toEqual(["thinking"]);
    expect(reply).toMatchObject({ stop: "other", stopReason: "tool_calls" });
  });
});

describe("applyChunk", () => {
  test("starts the reply on the first chunk, with its id and model", () => {
    const { state, events } = applyChunk(FIRST_CHUNK, delta({ role: "assistant", content: "" }));

    expect(events).toEqual([{ type: "message_start", id: "chatcmpl-x", model: "m", usage: {} }]);
    expect(state.started).toBe(true);
  });

  test("opens a new block each time the stream changes part, reasoning after text included", () => {
    const events = eventsOf([
      delta({ role: "assistant" }),
      delta({ reasoning_content: "First" }),
      delta({ content: "Answer" }),
      delta({ reasoning_content: "Then" }),
      delta({}, { finish_reason: "stop" }),
      DONE,
    ]);

    expect(replyOf(events).blocks).toEqual([
      { type: "thinking", text: "First" },
      { type: "text", text: "Answer" },
      { type: "thinking", text: "Then" },
    ]);
  });

  test("takes an empty string and null as nothing", () => {
    const events = eventsOf([
      delta({ role: "assistant", content: null }),
      delta({ content: "", reasoning_content: "Hm" }),
      delta({ content: "Hi", reasoning_content: null }),
      delta({}, { finish_reason: "stop" }),
      DONE,
    ]);

    expect(replyOf(events).blocks).toEqual([
      { type: "thinking", text: "Hm" },
      { type: "text", text: "Hi" },
    ]);
  });

  test("leaves a stream that never said [DONE] unfinished, for the accumulator to refuse", () => {
    const events = eventsOf([delta({ role: "assistant" }), delta({ content: "Hi" })]);

    expect(() => replyOf(events)).toThrow("the stream stopped before message_end");
  });

  test("throws the endpoint's error sent inside the stream", () => {
    const error = chunk({ error: { message: "the model crashed", type: "server_error" } });

    expect(() => applyChunk({ ...FIRST_CHUNK, started: true }, error)).toThrow(ApiError);
    expect(() => applyChunk({ ...FIRST_CHUNK, started: true }, error)).toThrow("the model crashed");
  });

  test("refuses a record that is not a JSON object", () => {
    expect(() => applyChunk(FIRST_CHUNK, { event: "message", data: "{not json" })).toThrow(
      MalformedChunkError,
    );
    expect(() => applyChunk(FIRST_CHUNK, { event: "message", data: "[1]" })).toThrow(
      MalformedChunkError,
    );
  });
});

describe("stopKindOf", () => {
  test("puts the endpoint's words for why a reply stopped in core's words", () => {
    expect(["stop", "length", "content_filter", "tool_calls"].map(stopKindOf)).toEqual([
      "end",
      "length",
      "refused",
      "other",
    ]);
  });
});

describe("usageOf", () => {
  test("takes the tokens read from the cache out of the input count, as Anthropic's input count leaves them out", () => {
    expect(
      usageOf({
        prompt_tokens: 349,
        completion_tokens: 69,
        prompt_tokens_details: { cached_tokens: 287 },
        completion_tokens_details: { reasoning_tokens: 0 },
      }),
    ).toEqual({ inputTokens: 62, outputTokens: 69, cacheReadTokens: 287 });
  });

  test("reports what was counted and nothing else", () => {
    expect(usageOf({ prompt_tokens: 9 })).toEqual({ inputTokens: 9 });
    expect(usageOf({})).toEqual({});
  });
});
