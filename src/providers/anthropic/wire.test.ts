import { describe, expect, test } from "bun:test";
import basicMessage from "../../../test/fixtures/anthropic/message-basic.json" with {
  type: "json",
};
import summarizedMessage from "../../../test/fixtures/anthropic/message-thinking-summarized.json" with {
  type: "json",
};
import {
  buildMessagesRequest,
  extractText,
  MalformedResponseError,
  parseMessagesResponse,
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

describe("parseMessagesResponse", () => {
  test("accepts a documented response and keeps the fields we rely on", () => {
    const response = parseMessagesResponse(basicMessage);

    expect(response.id).toBe("msg_01RecordedFixture");
    expect(response.model).toBe("claude-opus-5-5");
    expect(response.stop_reason).toBe("end_turn");
  });

  test("translates usage, including the thinking and cache breakdown", () => {
    const response = parseMessagesResponse(basicMessage);

    expect(response.usage).toEqual({
      inputTokens: 15,
      outputTokens: 26,
      thinkingTokens: 13,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  test("reports breakdown counts the provider left out as undefined, not zero", () => {
    const response = parseMessagesResponse({
      ...basicMessage,
      usage: { input_tokens: 15, output_tokens: 26 },
    });

    expect(response.usage).toEqual({
      inputTokens: 15,
      outputTokens: 26,
      thinkingTokens: undefined,
      cacheReadTokens: undefined,
      cacheWriteTokens: undefined,
    });
  });

  test("models thinking blocks, keeping an empty summary and the signature", () => {
    const response = parseMessagesResponse(basicMessage);

    expect(response.content).toEqual([
      { type: "thinking", thinking: "", signature: "cGxhY2Vob2xkZXItc2lnbmF0dXJl" },
      { type: "text", text: "Hello there, nice to meet!" },
    ]);
  });

  test("carries the reasoning summary and thinking token count of a summarized response", () => {
    const response = parseMessagesResponse(summarizedMessage);
    const [thinking] = response.content;

    expect(thinking).toMatchObject({ type: "thinking" });
    expect(thinking?.type === "thinking" && thinking.thinking).toStartWith(
      "I need a greeting of exactly five words",
    );
    expect(response.usage).toMatchObject({ outputTokens: 63, thinkingTokens: 52 });
    expect(extractText(response)).toBe("Hi there, how are you?");
  });

  test("keeps block types it does not model, whole, instead of dropping them", () => {
    const block = { type: "server_tool_use", id: "srvtoolu_1", name: "web_search" };
    const response = parseMessagesResponse({ ...basicMessage, content: [block] });

    expect(response.content).toEqual([
      { type: "unrecognized", wireType: "server_tool_use", raw: block },
    ]);
  });

  test("accepts a null stop_reason", () => {
    const response = parseMessagesResponse({ ...basicMessage, stop_reason: null });

    expect(response.stop_reason).toBeNull();
  });

  test.each([
    ["a non-object body", "not json object", "expected a JSON object"],
    ["an error envelope", { type: "error", error: { type: "overloaded_error" } }, 'got "error"'],
    ["a missing id", { ...basicMessage, id: undefined }, '"id" is not a string'],
    ["non-array content", { ...basicMessage, content: "hi" }, '"content" is not an array'],
    ["a block with no type", { ...basicMessage, content: [{}] }, "content[0] has no string"],
    [
      "a thinking block with no thinking field",
      { ...basicMessage, content: [{ type: "thinking", signature: "x" }] },
      "content[0] is a thinking block without",
    ],
    [
      "a text block with no text",
      { ...basicMessage, content: [{ type: "text" }] },
      "content[0] is a text block without",
    ],
    ["a numeric stop_reason", { ...basicMessage, stop_reason: 7 }, '"stop_reason" is neither'],
    ["missing usage", { ...basicMessage, usage: undefined }, '"usage" is not an object'],
    [
      "non-numeric token counts",
      { ...basicMessage, usage: { input_tokens: "14" } },
      "missing numeric token counts",
    ],
  ])("rejects %s", (_label, body, expectedDetail) => {
    expect(() => parseMessagesResponse(body)).toThrow(MalformedResponseError);
    expect(() => parseMessagesResponse(body)).toThrow(expectedDetail);
  });

  test("attaches the offending body to the error for inspection", () => {
    const body = { type: "error" };

    try {
      parseMessagesResponse(body);
      throw new Error("expected parseMessagesResponse to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(MalformedResponseError);
      expect((error as MalformedResponseError).body).toBe(body);
    }
  });
});

describe("extractText", () => {
  test("joins text blocks in order and ignores other block types", () => {
    const response = parseMessagesResponse({
      ...basicMessage,
      content: [
        { type: "text", text: "Hello" },
        { type: "thinking", thinking: "", signature: "x" },
        { type: "text", text: ", world" },
      ],
    });

    expect(extractText(response)).toBe("Hello, world");
  });

  test("returns an empty string when there are no text blocks", () => {
    const response = parseMessagesResponse({ ...basicMessage, content: [] });

    expect(extractText(response)).toBe("");
  });
});
