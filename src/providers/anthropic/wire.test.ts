import { describe, expect, test } from "bun:test";
import basicMessage from "../../../test/fixtures/anthropic/message-basic.json" with {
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
});

describe("parseMessagesResponse", () => {
  test("accepts a documented response and keeps the fields we rely on", () => {
    const response = parseMessagesResponse(basicMessage);

    expect(response.id).toBe("msg_01HandWrittenFixture");
    expect(response.model).toBe("claude-opus-5-5");
    expect(response.stop_reason).toBe("end_turn");
    expect(response.usage).toEqual({ input_tokens: 14, output_tokens: 21 });
  });

  test("keeps block types it does not model, whole, instead of dropping them", () => {
    const response = parseMessagesResponse(basicMessage);

    expect(response.content).toEqual([
      {
        type: "unrecognized",
        wireType: "thinking",
        raw: { type: "thinking", thinking: "", signature: "cGxhY2Vob2xkZXItc2lnbmF0dXJl" },
      },
      { type: "text", text: "Hello there, nice to meet you." },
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
