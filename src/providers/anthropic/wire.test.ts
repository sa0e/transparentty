import { describe, expect, test } from "bun:test";
import {
  buildMessagesRequest,
  MalformedResponseError,
  parseBlock,
  parseUsageUpdate,
  readErrorEnvelope,
} from "./wire.ts";

describe("buildMessagesRequest", () => {
  test("maps options onto the snake_case wire body", () => {
    const body = buildMessagesRequest({
      model: "claude-opus-5-5",
      maxTokens: 1024,
      system: "Be brief.",
      prompt: "Say hi",
    });

    expect(body).toEqual({
      model: "claude-opus-5-5",
      max_tokens: 1024,
      system: "Be brief.",
      messages: [{ role: "user", content: "Say hi" }],
    });
  });

  test("omits the system field entirely when no system prompt is given", () => {
    const body = buildMessagesRequest({ model: "m", maxTokens: 1, prompt: "x" });

    expect(Object.keys(body)).not.toContain("system");
  });

  test("asks for summarized adaptive thinking when that display is chosen", () => {
    const body = buildMessagesRequest({
      model: "m",
      maxTokens: 1,
      thinkingDisplay: "summarized",
      prompt: "x",
    });

    expect(body.thinking).toEqual({ type: "adaptive", display: "summarized" });
  });

  test.each([
    ["omitted", { thinkingDisplay: "omitted" as const }],
    ["not specified", {}],
  ])("sends no thinking field when the display is %s", (_label, options) => {
    const body = buildMessagesRequest({ model: "m", maxTokens: 1, prompt: "x", ...options });

    expect(Object.keys(body)).not.toContain("thinking");
  });
});

describe("parseBlock", () => {
  test("models a text block", () => {
    expect(parseBlock({ type: "text", text: "Hello" }, 0, {})).toEqual({
      type: "text",
      text: "Hello",
    });
  });

  test("models a thinking block, keeping an empty summary and the signature", () => {
    const block = { type: "thinking", thinking: "", signature: "cGxhY2Vob2xkZXI=" };

    expect(parseBlock(block, 0, {})).toEqual({
      type: "thinking",
      thinking: "",
      signature: "cGxhY2Vob2xkZXI=",
    });
  });

  test("reports a thinking block's missing signature as undefined", () => {
    expect(parseBlock({ type: "thinking", thinking: "Plan." }, 0, {})).toEqual({
      type: "thinking",
      thinking: "Plan.",
      signature: undefined,
    });
  });

  test("keeps a block type it does not model, whole, instead of dropping it", () => {
    const block = { type: "server_tool_use", id: "srvtoolu_1", name: "web_search" };

    expect(parseBlock(block, 0, {})).toEqual({
      type: "unrecognized",
      wireType: "server_tool_use",
      raw: block,
    });
  });

  test.each([
    ["something that is not an object", "text", "content[2] is not an object"],
    ["a block with no type", {}, "content[2] has no string"],
    [
      "a thinking block with no thinking field",
      { type: "thinking", signature: "x" },
      "content[2] is a thinking block without",
    ],
    ["a text block with no text", { type: "text" }, "content[2] is a text block without"],
  ])("rejects %s, naming the block's position", (_label, block, expectedDetail) => {
    expect(() => parseBlock(block, 2, {})).toThrow(MalformedResponseError);
    expect(() => parseBlock(block, 2, {})).toThrow(expectedDetail);
  });

  test("attaches the enclosing body to the error for inspection", () => {
    const body = { type: "content_block_start", index: 0, content_block: {} };

    try {
      parseBlock({}, 0, body);
      throw new Error("expected parseBlock to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(MalformedResponseError);
      expect((error as MalformedResponseError).body).toBe(body);
    }
  });
});

describe("parseUsageUpdate", () => {
  test("translates the counts, including the thinking and cache breakdown", () => {
    const usage = {
      input_tokens: 15,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      output_tokens: 26,
      output_tokens_details: { thinking_tokens: 13 },
      service_tier: "standard",
    };

    expect(parseUsageUpdate(usage, {})).toEqual({
      inputTokens: 15,
      outputTokens: 26,
      thinkingTokens: 13,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  test("reports counts the provider left out as undefined, not zero", () => {
    expect(parseUsageUpdate({ output_tokens: 24 }, {})).toEqual({
      inputTokens: undefined,
      outputTokens: 24,
      thinkingTokens: undefined,
      cacheReadTokens: undefined,
      cacheWriteTokens: undefined,
    });
  });

  test("treats a count that is not a number as not reported", () => {
    expect(parseUsageUpdate({ input_tokens: "14" }, {}).inputTokens).toBeUndefined();
  });

  test("rejects usage that is not an object", () => {
    expect(() => parseUsageUpdate(undefined, {})).toThrow('"usage" is not an object');
  });
});

describe("readErrorEnvelope", () => {
  test("reads the documented envelope", () => {
    const envelope = {
      type: "error",
      error: { type: "overloaded_error", message: "Overloaded" },
      request_id: "req_1",
    };

    expect(readErrorEnvelope(envelope)).toEqual({
      errorType: "overloaded_error",
      message: "Overloaded",
      requestId: "req_1",
    });
  });

  test("reports every field as undefined for anything else", () => {
    const nothing = { errorType: undefined, message: undefined, requestId: undefined };

    expect(readErrorEnvelope(undefined)).toEqual(nothing);
    expect(readErrorEnvelope({ error: "boom" })).toEqual(nothing);
  });
});
