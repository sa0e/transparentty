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

/** What a call threw; the test fails if it threw nothing. */
const thrown = (call: () => unknown): unknown => {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error("nothing was thrown");
};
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

  test("puts the tool call of the first tool recording together after its reasoning, and stops for the tool", () => {
    const events = eventsOf(recording("stream-tool-call.sse"));
    const reply = replyOf(events);

    expect(events.filter((event) => event.type === "unrecognized")).toEqual([]);
    expect(reply.blocks.map((block) => block.type)).toEqual(["thinking", "tool_call"]);
    expect(reply.blocks[1]).toEqual({
      type: "tool_call",
      callId: "<redacted>",
      name: "get_time",
      input: '{"city":"Oslo"}',
      parsed: { ok: true, value: { city: "Oslo" } },
    });
    expect(reply).toMatchObject({ stop: "tool", stopReason: "tool_calls" });
  });

  test("puts the two calls of the two-cities recording together, one block each", () => {
    const reply = replyOf(eventsOf(recording("stream-tool-calls-two-cities.sse")));
    const calls = reply.blocks.flatMap((block) => (block.type === "tool_call" ? [block] : []));

    expect(reply.blocks.map((block) => block.type)).toEqual(["thinking", "tool_call", "tool_call"]);
    expect(calls.map(({ callId, name, parsed }) => ({ callId, name, parsed }))).toEqual([
      {
        callId: "recordedCall1",
        name: "clock",
        parsed: { ok: true, value: { zone: "Europe/Oslo" } },
      },
      {
        callId: "recordedCall2",
        name: "clock",
        parsed: { ok: true, value: { zone: "Asia/Tokyo" } },
      },
    ]);
    expect(reply).toMatchObject({ stop: "tool", stopReason: "tool_calls" });
  });
});

describe("applyChunk: calls", () => {
  const piece = (index: number, fields: object) => delta({ tool_calls: [{ index, ...fields }] });
  const named = (name: string, input = "") => ({ function: { name, arguments: input } });

  test("a call's first piece starts its block, closing the text before it; later pieces add input", () => {
    const events = eventsOf([
      delta({ role: "assistant", content: "Let me look." }),
      piece(0, { id: "AbC", type: "function", ...named("clock", "{") }),
      piece(0, { function: { arguments: "}" } }),
      delta({}, { finish_reason: "tool_calls" }),
      DONE,
    ]);

    expect(events.slice(1)).toEqual([
      { type: "block_start", index: 0, block: { type: "text", text: "" } },
      { type: "text_delta", index: 0, text: "Let me look." },
      { type: "block_stop", index: 0 },
      {
        type: "block_start",
        index: 1,
        block: { type: "tool_call", callId: "AbC", name: "clock", input: "" },
      },
      { type: "tool_input_delta", index: 1, text: "{" },
      { type: "tool_input_delta", index: 1, text: "}" },
      { type: "block_stop", index: 1 },
      { type: "message_delta", stop: "tool", stopReason: "tool_calls", usage: {} },
      { type: "message_end" },
    ]);
  });

  test("the pieces of two calls may come in turn; each goes to its own block, and both end with the content", () => {
    const reply = replyOf(
      eventsOf([
        delta({ role: "assistant" }),
        piece(0, { id: "one", ...named("clock", '{"zone":') }),
        piece(1, { id: "two", ...named("timer", '{"seconds":') }),
        piece(0, { function: { arguments: '"UTC"}' } }),
        piece(1, { function: { arguments: "5}" } }),
        delta({}, { finish_reason: "tool_calls" }),
        DONE,
      ]),
    );

    expect(reply.blocks).toMatchObject([
      { callId: "one", name: "clock", parsed: { ok: true, value: { zone: "UTC" } } },
      { callId: "two", name: "timer", parsed: { ok: true, value: { seconds: 5 } } },
    ]);
  });

  test("a call whose first piece has no name cannot be followed, and is passed on whole", () => {
    const record = piece(0, { id: "x", function: { arguments: "{}" } });
    const { events } = applyChunk({ ...FIRST_CHUNK, started: true }, record);

    expect(events).toEqual([
      { type: "unrecognized", providerType: "tool_calls", raw: JSON.parse(record.data) },
    ]);
  });

  test("a later piece that names its call again is passed on whole, and its input still counts", () => {
    const first = applyChunk(FIRST_CHUNK, piece(0, { id: "x", ...named("get_") }));
    const { events } = applyChunk(first.state, piece(0, named("time", "{}")));

    expect(events.map(({ type }) => type)).toEqual(["unrecognized", "tool_input_delta"]);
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

  test("marks the error of a request longer than the model's window (ADR-0044)", () => {
    // What the owner's server sent on 2026-11-19, after a first chunk, for 468,905 tokens.
    const error = chunk({
      error: {
        message:
          "Message too long: 468905 tokens exceeds the 8448-token context window. Try increasing the Context Length in Model settings, or shorten the conversation.",
        type: "invalid_request_error",
        param: null,
        code: "context_length_exceeded",
      },
    });
    const other = chunk({ error: { message: "the model crashed", type: "server_error" } });

    expect(thrown(() => applyChunk({ ...FIRST_CHUNK, started: true }, error))).toMatchObject({
      window: true,
      retryable: false,
    });
    expect(thrown(() => applyChunk({ ...FIRST_CHUNK, started: true }, other))).toMatchObject({
      window: false,
    });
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
      "tool",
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
