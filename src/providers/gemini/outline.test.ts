import { describe, expect, test } from "bun:test";
import type { ModelRequest } from "../../core/provider.ts";
import { outlineInteractionsRequest } from "./outline.ts";
import { toInteractionsRequest } from "./wire.ts";

function sent(body: unknown) {
  return {
    method: "POST",
    url: "https://generativelanguage.example/v1beta/interactions",
    headers: {},
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

const GET_TIME = {
  name: "get_time",
  description: "The current local time in a city.",
  inputSchema: { type: "object", properties: { city: { type: "string" } } },
};

const ROUND: ModelRequest = {
  model: "gemini-3.8-flash",
  maxTokens: 4000,
  system: ["Be brief."],
  tools: [GET_TIME],
  messages: [
    { role: "user", blocks: [{ type: "text", text: "Time in Oslo?" }] },
    {
      role: "assistant",
      blocks: [
        { type: "thinking", text: "", providerMetadata: { signature: "sig-1" } },
        { type: "tool_call", callId: "call-1", name: "get_time", input: '{"city":"Oslo"}' },
      ],
    },
    {
      role: "tool",
      blocks: [
        { type: "tool_result", callId: "call-1", text: "14:05", failed: false },
        { type: "text", text: "Relief's ask." },
      ],
    },
  ],
};

describe("outlineInteractionsRequest", () => {
  test("reads the body the harness builds, store among its settings, every step an item", () => {
    const body = { ...toInteractionsRequest(ROUND), stream: true };

    expect(outlineInteractionsRequest(sent(body))).toStrictEqual({
      settings: [
        { name: "model", value: '"gemini-3.8-flash"' },
        { name: "store", value: "false" },
        {
          name: "generation_config",
          value: '{"max_output_tokens":4000,"thinking_summaries":"auto"}',
        },
        { name: "stream", value: "true" },
      ],
      items: [
        {
          role: "",
          kind: "tool",
          name: "get_time",
          text: JSON.stringify({
            type: "function",
            name: "get_time",
            description: GET_TIME.description,
            parameters: GET_TIME.inputSchema,
          }),
        },
        { role: "system", kind: "text", text: "Be brief." },
        { role: "user", kind: "text", text: "Time in Oslo?" },
        { role: "assistant", kind: "thinking", text: "", signed: true },
        {
          role: "assistant",
          kind: "tool_call",
          name: "get_time",
          callId: "call-1",
          text: '{"city":"Oslo"}',
        },
        { role: "tool", kind: "tool_result", callId: "call-1", text: "14:05" },
        { role: "user", kind: "text", text: "Relief's ask." },
      ],
    });
  });

  test("makes an item of each text part, and reads a thought's summary", () => {
    const input = [
      {
        type: "user_input",
        content: [
          { type: "text", text: "A summary." },
          { type: "text", text: "A prompt." },
        ],
      },
      { type: "thought", summary: [{ type: "text", text: "Thought." }], signature: "" },
      { type: "model_output", content: [{ type: "text", text: "Done." }] },
    ];

    expect(outlineInteractionsRequest(sent({ input })).items).toStrictEqual([
      { role: "user", kind: "text", text: "A summary." },
      { role: "user", kind: "text", text: "A prompt." },
      // An empty signature does not make it signed.
      { role: "assistant", kind: "thinking", text: "Thought." },
      { role: "assistant", kind: "text", text: "Done." },
    ]);
  });

  test("keeps whole what it does not know: a new step, a field, a part, an empty list", () => {
    const input = [
      { type: "code_execution", code: "1 + 1" },
      { type: "function_call", id: "c", name: "get_time", arguments: {}, extra: 1 },
      { type: "user_input", content: [{ type: "image", uri: "x" }] },
      { type: "model_output", content: [] },
      "a bare string",
    ];
    const items = outlineInteractionsRequest(sent({ input })).items;

    expect(items.map(({ role, kind, providerKind }) => [role, kind, providerKind])).toEqual([
      ["", "other", "code_execution"],
      ["assistant", "other", "function_call"],
      ["user", "other", "user_input"],
      ["assistant", "other", "model_output"],
      ["", "other", undefined],
    ]);
    expect(items.map(({ text }) => JSON.parse(text))).toEqual(input);
  });

  test("keeps a system instruction or tools of another shape whole", () => {
    const outline = outlineInteractionsRequest(
      sent({ tools: [{ type: "google_search" }], system_instruction: { parts: [] } }),
    );

    expect(outline.items).toStrictEqual([
      { role: "", kind: "other", providerKind: "tool", text: '{"type":"google_search"}' },
      { role: "system", kind: "other", providerKind: "system_instruction", text: '{"parts":[]}' },
    ]);
  });

  test("says why a body could not be read", () => {
    expect(outlineInteractionsRequest(sent("not json"))).toStrictEqual({
      settings: [],
      items: [],
      unread: "The request body is not JSON.",
    });
    expect(outlineInteractionsRequest(sent("[]")).unread).toBe(
      "The request body is not a JSON object.",
    );
  });
});
