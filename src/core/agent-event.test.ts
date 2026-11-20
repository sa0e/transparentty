import { describe, expect, test } from "bun:test";
import { describeError, replyCompleted } from "./agent-event.ts";
import { ApiError, NetworkError, StreamProtocolError } from "./errors.ts";
import { createEventLog } from "./event-log.ts";
import type { AssistantReply } from "./reply.ts";
import type { StreamEvent } from "./stream-event.ts";

describe("describeError", () => {
  test("keeps the name and message of an error", () => {
    expect(describeError(new StreamProtocolError("a delta with no block"))).toStrictEqual({
      name: "StreamProtocolError",
      message: "Stream protocol violation: a delta with no block",
    });
  });

  test("follows the chain of causes", () => {
    const error = new NetworkError("Could not reach the server", new TypeError("fetch failed"));

    expect(describeError(error)).toStrictEqual({
      name: "NetworkError",
      message: "Could not reach the server",
      cause: { name: "TypeError", message: "fetch failed" },
    });
  });

  test("says when the request was refused as longer than the model's window (ADR-0044)", () => {
    const error = new ApiError({
      status: 400,
      message: "Anthropic API error 400: prompt is too long",
      errorType: "invalid_request_error",
      requestId: undefined,
      body: "{}",
      window: true,
    });

    expect(describeError(error)).toMatchObject({ status: 400, window: true });
  });

  test("adds what an ApiError knows about the provider's answer", () => {
    const error = new ApiError({
      status: 429,
      message: "Too many requests",
      errorType: "rate_limit_error",
      requestId: "req_1",
      body: '{"type":"error"}',
    });

    expect(describeError(error)).toStrictEqual({
      name: "ApiError",
      message: "Too many requests",
      status: 429,
      errorType: "rate_limit_error",
      requestId: "req_1",
    });
  });

  test("adds the wait the provider asked for, when it asked for one", () => {
    const error = new ApiError({
      status: 429,
      message: "Too many requests",
      errorType: undefined,
      requestId: undefined,
      body: "",
      retryable: true,
      retryAfterMs: 3000,
    });

    expect(describeError(error)).toStrictEqual({
      name: "ApiError",
      message: "Too many requests",
      status: 429,
      retryAfterMs: 3000,
    });
  });

  test("leaves out the ApiError fields that were not known", () => {
    const error = new ApiError({
      status: undefined,
      message: "Overloaded",
      errorType: "overloaded_error",
      requestId: undefined,
      body: "",
    });

    expect(describeError(error)).toStrictEqual({
      name: "ApiError",
      message: "Overloaded",
      errorType: "overloaded_error",
    });
  });

  test("describes a cancelled call by the runtime's own name for it", () => {
    expect(
      describeError(new DOMException("The operation was aborted.", "AbortError")),
    ).toStrictEqual({
      name: "AbortError",
      message: "The operation was aborted.",
    });
  });

  test("describes a thrown value that is not an error", () => {
    expect(describeError("just a string")).toStrictEqual({
      name: "NonError",
      message: "just a string",
    });
    expect(describeError(new Error("outer", { cause: 42 })).cause).toStrictEqual({
      name: "NonError",
      message: "42",
    });
  });

  test("stops after eight causes, so a chain that loops still ends", () => {
    const loop = new Error("loop");
    loop.cause = loop;

    let depth = 0;
    for (let at = describeError(loop).cause; at !== undefined; at = at.cause) depth += 1;

    expect(depth).toBe(8);
  });
});

describe("a reply event", () => {
  const streamEvents: StreamEvent[] = [
    { type: "message_start", id: "msg_1", model: "a-model", usage: { inputTokens: 3 } },
    { type: "block_start", index: 0, block: { type: "thinking", text: "" } },
    { type: "thinking_delta", index: 0, text: "hm" },
    { type: "block_metadata", index: 0, providerMetadata: { signature: "sig" } },
    { type: "block_stop", index: 0 },
    { type: "block_start", index: 1, block: { type: "text", text: "" } },
    { type: "text_delta", index: 1, text: "hi" },
    { type: "block_stop", index: 1 },
    { type: "message_delta", stop: "end", stopReason: "end_turn", usage: { outputTokens: 2 } },
    { type: "message_end" },
    { type: "unrecognized", providerType: "new_thing", raw: { type: "new_thing", n: 1 } },
  ];

  test("wraps a stream event whole, whatever its type, and is unchanged by a trip through JSON", () => {
    const log = createEventLog(() => 7);

    for (const event of streamEvents) log.append({ kind: "reply", event });

    expect(log.since()).toStrictEqual(
      streamEvents.map((event, index) => ({ id: index + 1, time: 7, kind: "reply", event })),
    );
    expect(JSON.parse(JSON.stringify(log.since()))).toStrictEqual(log.since());
  });
});

describe("replyCompleted", () => {
  const reply: AssistantReply = {
    id: "msg_1",
    model: "a-model",
    blocks: [{ type: "text", text: "hi" }],
    stop: "end",
    stopReason: "end_turn",
    usage: {
      inputTokens: 15,
      outputTokens: 26,
      thinkingTokens: 13,
      cacheReadTokens: 0,
      cacheWriteTokens: undefined,
    },
  };

  test("states why the reply stopped and the counts that were reported, zero included", () => {
    expect(replyCompleted(reply)).toStrictEqual({
      kind: "reply_completed",
      stop: "end",
      stopReason: "end_turn",
      model: "a-model",
      usage: { inputTokens: 15, outputTokens: 26, thinkingTokens: 13, cacheReadTokens: 0 },
    });
  });

  test("is unchanged by a trip through JSON, because unreported counts are left out", () => {
    const body = replyCompleted({
      ...reply,
      usage: { ...reply.usage, thinkingTokens: undefined, cacheReadTokens: undefined },
    });

    expect(body).toStrictEqual({
      kind: "reply_completed",
      stop: "end",
      stopReason: "end_turn",
      model: "a-model",
      usage: { inputTokens: 15, outputTokens: 26 },
    });
    expect(JSON.parse(JSON.stringify(body))).toStrictEqual(body);
  });
});
