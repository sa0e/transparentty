import { describe, expect, test } from "bun:test";
import type { ModelRequest } from "../../core/provider.ts";
import { toChatRequest } from "./wire.ts";

const PROMPT: ModelRequest = {
  model: "a-model",
  maxTokens: 100,
  messages: [{ role: "user", blocks: [{ type: "text", text: "Time?" }] }],
};

const CLOCK = {
  name: "clock",
  description: "The time.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
};

describe("toChatRequest, with tools", () => {
  const ROUND: ModelRequest = {
    ...PROMPT,
    tools: [CLOCK],
    messages: [
      ...PROMPT.messages,
      {
        role: "assistant",
        blocks: [
          { type: "tool_call", callId: "id_1", name: "clock", input: '{"zone": "UTC"}' },
          { type: "tool_call", callId: "id_2", name: "clock", input: "" },
        ],
      },
      {
        role: "tool",
        blocks: [
          { type: "tool_result", callId: "id_1", text: "12:00", failed: false },
          { type: "tool_result", callId: "id_2", text: "No zone.", failed: true },
        ],
      },
    ],
  };

  test("offers the tools as functions, the calls on their message, and a tool message per result", () => {
    expect(toChatRequest(ROUND)).toEqual({
      model: "a-model",
      max_tokens: 100,
      stream_options: { include_usage: true },
      tools: [
        {
          type: "function",
          function: {
            name: "clock",
            description: "The time.",
            parameters: { type: "object", properties: {}, additionalProperties: false },
          },
        },
      ],
      messages: [
        { role: "user", content: "Time?" },
        {
          role: "assistant",
          content: "",
          tool_calls: [
            {
              id: "id_1",
              type: "function",
              function: { name: "clock", arguments: '{"zone": "UTC"}' },
            },
            { id: "id_2", type: "function", function: { name: "clock", arguments: "{}" } },
          ],
        },
        { role: "tool", tool_call_id: "id_1", content: "12:00" },
        // The format has no mark for a failure, so it is said in the text alone.
        { role: "tool", tool_call_id: "id_2", content: "No zone." },
      ],
    });
  });

  test("puts the tools before the messages, so a request's bytes keep one order", () => {
    expect(Object.keys(toChatRequest(ROUND))).toEqual([
      "model",
      "max_tokens",
      "stream_options",
      "tools",
      "messages",
    ]);
  });

  test("sends no tools field when none are offered, and a message's text as before", () => {
    const body = toChatRequest(PROMPT);

    expect(body).not.toHaveProperty("tools");
    expect(body.messages).toEqual([{ role: "user", content: "Time?" }]);
  });
});
