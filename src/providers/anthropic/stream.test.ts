import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "../../core/accumulator.ts";
import { ApiError } from "../../core/errors.ts";
import { createSseParser } from "../../core/sse.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import { stopKindOf, toStreamEvents } from "./stream.ts";
import { MalformedResponseError } from "./wire.ts";

/** Maps one event, given as the object its `data:` line would carry. */
function map(data: unknown, event = "ignored"): StreamEvent[] {
  return toStreamEvents({ event, data: JSON.stringify(data) });
}

/** Maps an event that is expected to be rejected and returns what was thrown. */
function thrownBy(data: unknown): unknown {
  try {
    map(data);
  } catch (error) {
    return error;
  }
  throw new Error("expected the mapping to throw");
}

describe("toStreamEvents: the recorded stream", () => {
  const recording = readFileSync(
    new URL("../../../test/fixtures/anthropic/stream-thinking-summarized.sse", import.meta.url),
    "utf8",
  );
  const events = createSseParser().push(recording).flatMap(toStreamEvents);

  test("maps to the expected sequence, with the ping gone", () => {
    expect(events.map((event) => event.type)).toEqual([
      "message_start",
      "block_start",
      ...Array(7).fill("thinking_delta"),
      "block_metadata",
      "block_stop",
      "block_start",
      ...Array(3).fill("text_delta"),
      "block_stop",
      "message_delta",
      "message_end",
    ]);
  });

  test("folds into the complete reply", () => {
    const reply = completeReply(events.reduce(applyStreamEvent, EMPTY_DRAFT));

    expect(reply).toEqual({
      id: "msg_01RecordedStream",
      model: "claude-opus-5-5",
      blocks: [
        {
          type: "thinking",
          text: "I'm keeping it simple here: the reply is just a five-word greeting.\n\n",
          providerMetadata: { signature: "cGxhY2Vob2xkZXItc2lnbmF0dXJl" },
        },
        { type: "text", text: "Hello there, how are you?" },
      ],
      stop: "end",
      stopReason: "end_turn",
      usage: {
        inputTokens: 15,
        outputTokens: 24,
        thinkingTokens: 13,
        cacheReadTokens: 0,
        cacheWrite1hTokens: 0,
        cacheWriteTokens: 0,
      },
    });
  });
});

describe("toStreamEvents: each event", () => {
  test("message_start carries the id, the model and the counts reported so far", () => {
    const message = { id: "msg_1", model: "m", usage: { input_tokens: 15, output_tokens: 6 } };

    expect(map({ type: "message_start", message })).toEqual([
      {
        type: "message_start",
        id: "msg_1",
        model: "m",
        usage: {
          inputTokens: 15,
          outputTokens: 6,
          thinkingTokens: undefined,
          cacheReadTokens: undefined,
          cacheWriteTokens: undefined,
        },
      },
    ]);
  });

  test("content_block_start becomes block_start with the block as it stands", () => {
    const start = (content_block: unknown) =>
      map({ type: "content_block_start", index: 2, content_block });

    expect(start({ type: "text", text: "" })).toEqual([
      { type: "block_start", index: 2, block: { type: "text", text: "" } },
    ]);
    expect(start({ type: "thinking", thinking: "", signature: "" })).toEqual([
      { type: "block_start", index: 2, block: { type: "thinking", text: "" } },
    ]);
    expect(start({ type: "thinking", thinking: "Done.", signature: "sig" })).toEqual([
      {
        type: "block_start",
        index: 2,
        block: { type: "thinking", text: "Done.", providerMetadata: { signature: "sig" } },
      },
    ]);
  });

  test("a block type that is not modelled is kept whole as unrecognized", () => {
    const search = { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: {} };

    expect(map({ type: "content_block_start", index: 0, content_block: search })).toEqual([
      {
        type: "block_start",
        index: 0,
        block: { type: "unrecognized", providerType: "server_tool_use", raw: search },
      },
    ]);
  });

  test("a tool_use block starts a call, its other fields kept as provider data", () => {
    const toolUse = {
      type: "tool_use",
      id: "toolu_1",
      name: "clock",
      input: {},
      caller: { type: "direct" },
    };

    expect(map({ type: "content_block_start", index: 0, content_block: toolUse })).toEqual([
      {
        type: "block_start",
        index: 0,
        block: {
          type: "tool_call",
          callId: "toolu_1",
          name: "clock",
          input: "",
          providerMetadata: { caller: { type: "direct" } },
        },
      },
    ]);
  });

  test("a tool_use block that carries its input whole starts with it as text, and without provider data", () => {
    const toolUse = { type: "tool_use", id: "toolu_1", name: "clock", input: { zone: "UTC" } };

    expect(map({ type: "content_block_start", index: 2, content_block: toolUse })).toEqual([
      {
        type: "block_start",
        index: 2,
        block: { type: "tool_call", callId: "toolu_1", name: "clock", input: '{"zone":"UTC"}' },
      },
    ]);
  });

  test("a tool_use block without its id is malformed", () => {
    const toolUse = { type: "tool_use", name: "clock", input: {} };

    expect(() => map({ type: "content_block_start", index: 0, content_block: toolUse })).toThrow(
      MalformedResponseError,
    );
  });

  test("text, thinking and signature deltas", () => {
    const delta = (delta: unknown) => map({ type: "content_block_delta", index: 1, delta });

    expect(delta({ type: "text_delta", text: "Hi" })).toEqual([
      { type: "text_delta", index: 1, text: "Hi" },
    ]);
    expect(delta({ type: "thinking_delta", thinking: "Hm" })).toEqual([
      { type: "thinking_delta", index: 1, text: "Hm" },
    ]);
    expect(delta({ type: "signature_delta", signature: "sig" })).toEqual([
      { type: "block_metadata", index: 1, providerMetadata: { signature: "sig" } },
    ]);
  });

  test("content_block_stop and message_stop", () => {
    expect(map({ type: "content_block_stop", index: 1 })).toEqual([
      { type: "block_stop", index: 1 },
    ]);
    expect(map({ type: "message_stop" })).toEqual([{ type: "message_end" }]);
  });

  test("message_delta carries the stop reason and whichever counts it reports", () => {
    const [event] = map({
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 12 },
    });

    expect(event).toMatchObject({ type: "message_delta", stop: "end", stopReason: "end_turn" });
    expect(event).toHaveProperty("usage.outputTokens", 12);
    expect(event).toHaveProperty("usage.inputTokens", undefined);
  });

  test("message_delta without a stop reason or usage reports neither", () => {
    expect(map({ type: "message_delta", delta: { stop_reason: null } })).toEqual([
      { type: "message_delta", usage: {} },
    ]);
  });

  test("ping maps to nothing", () => {
    expect(map({ type: "ping" })).toEqual([]);
  });
});

describe("toStreamEvents: what it does not know", () => {
  test("a piece of a call's input becomes a tool_input_delta", () => {
    const event = {
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: '{"pa' },
    };

    expect(map(event)).toEqual([{ type: "tool_input_delta", index: 0, text: '{"pa' }]);
  });

  test("an unknown delta type is passed on whole, named by the delta", () => {
    const event = {
      type: "content_block_delta",
      index: 0,
      delta: { type: "citations_delta", citation: {} },
    };

    expect(map(event)).toEqual([
      { type: "unrecognized", providerType: "citations_delta", raw: event },
    ]);
  });

  test("an unknown event type is passed on whole, named by its type", () => {
    const event = { type: "future_event", detail: 1 };

    expect(map(event)).toEqual([
      { type: "unrecognized", providerType: "future_event", raw: event },
    ]);
  });

  test("an event whose JSON has no type is named by the SSE event field", () => {
    expect(map({ detail: 1 }, "mystery")).toEqual([
      { type: "unrecognized", providerType: "mystery", raw: { detail: 1 } },
    ]);
  });
});

describe("toStreamEvents: failures", () => {
  test("an error event throws an ApiError with no HTTP status", () => {
    const event = {
      type: "error",
      error: { type: "overloaded_error", message: "Overloaded" },
      request_id: "req_1",
    };
    const error = thrownBy(event);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: undefined,
      errorType: "overloaded_error",
      requestId: "req_1",
      message: "Anthropic API error during the stream: Overloaded",
      body: JSON.stringify(event),
    });
  });

  test.each([
    ["overloaded_error", true],
    ["api_error", true],
    ["rate_limit_error", true],
    ["invalid_request_error", false],
    [undefined, false],
  ])("marks an error event of type %p as worth another try: %p", (type, retryable) => {
    const error = thrownBy({ type: "error", error: { type, message: "x" } });

    expect(error).toMatchObject({ retryable });
  });

  test("data that is not JSON, or not an object", () => {
    expect(() => toStreamEvents({ event: "message_start", data: '{"type":' })).toThrow(
      '"message_start" event data is not valid JSON',
    );
    expect(() => toStreamEvents({ event: "ping", data: "[]" })).toThrow(MalformedResponseError);
  });

  test("a known event without its documented fields", () => {
    const messages = [
      thrownBy({ type: "message_start", message: { id: "msg_1" } }),
      thrownBy({ type: "message_start", message: { id: "msg_1", model: "m" } }),
      thrownBy({ type: "content_block_stop" }),
      thrownBy({ type: "content_block_delta", index: 0, delta: { type: "text_delta" } }),
      thrownBy({ type: "content_block_start", index: 0, content_block: { type: "text" } }),
      thrownBy({ type: "message_delta", usage: 7 }),
    ].map((error) => (error instanceof MalformedResponseError ? error.message : error));

    expect(messages).toEqual([
      "Malformed Messages API response: message_start has no message id and model",
      'Malformed Messages API response: "usage" is not an object',
      'Malformed Messages API response: content_block_stop has no numeric "index"',
      'Malformed Messages API response: text_delta has no string "text"',
      'Malformed Messages API response: content[0] is a text block without "text"',
      'Malformed Messages API response: "usage" is not an object',
    ]);
  });
});

describe("stopKindOf", () => {
  test("puts Anthropic's words for why a reply stopped in core's words", () => {
    expect(
      ["end_turn", "max_tokens", "refusal", "stop_sequence", "pause_turn", "tool_use"].map(
        stopKindOf,
      ),
    ).toEqual(["end", "length", "refused", "other", "other", "tool"]);
  });

  test("gives a reply cut at the end of the model's window a kind of its own (ADR-0044)", () => {
    expect(stopKindOf("model_context_window_exceeded")).toBe("window");
  });
});
