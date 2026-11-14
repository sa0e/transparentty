import { describe, expect, test } from "bun:test";
import { outlineMessagesRequest } from "./outline.ts";
import { toMessagesRequest } from "./wire.ts";

function sent(body: unknown) {
  return {
    method: "POST",
    url: "https://api.example/v1/messages",
    headers: {},
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

describe("outlineMessagesRequest", () => {
  test("reads the request the harness builds today: its settings, and the prompt as one item", () => {
    const request = toMessagesRequest(
      {
        model: "m",
        maxTokens: 4096,
        messages: [{ role: "user", blocks: [{ type: "text", text: "Say hi in five words" }] }],
      },
      { thinking: "summarized" },
    );

    expect(outlineMessagesRequest(sent({ ...request, stream: true }))).toStrictEqual({
      settings: [
        { name: "model", value: '"m"' },
        { name: "max_tokens", value: "4096" },
        { name: "thinking", value: '{"type":"adaptive","display":"summarized"}' },
        { name: "stream", value: "true" },
      ],
      items: [{ role: "user", kind: "text", text: "Say hi in five words" }],
    });
  });

  test("puts the system prompt first, whether it is one text or a list of blocks", () => {
    const messages = [{ role: "user", content: "hi" }];
    const hi = { role: "user", kind: "text", text: "hi" } as const;

    expect(outlineMessagesRequest(sent({ system: "Be brief.", messages })).items).toStrictEqual([
      { role: "system", kind: "text", text: "Be brief." },
      hi,
    ]);
    expect(
      outlineMessagesRequest(sent({ system: [{ type: "text", text: "Be brief." }], messages }))
        .items,
    ).toStrictEqual([{ role: "system", kind: "text", text: "Be brief." }, hi]);
  });

  test("makes one item of each block of a message, in order", () => {
    const outline = outlineMessagesRequest(
      sent({
        messages: [
          { role: "user", content: "why?" },
          {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "Because.", signature: "sig" },
              { type: "text", text: "Because." },
            ],
          },
        ],
      }),
    );

    expect(outline.items).toStrictEqual([
      { role: "user", kind: "text", text: "why?" },
      { role: "assistant", kind: "thinking", text: "Because.", signed: true },
      { role: "assistant", kind: "text", text: "Because." },
    ]);
  });

  test("does not call a thinking block signed when its signature is empty", () => {
    const content = [{ type: "thinking", thinking: "", signature: "" }];

    expect(
      outlineMessagesRequest(sent({ messages: [{ role: "assistant", content }] })).items,
    ).toStrictEqual([{ role: "assistant", kind: "thinking", text: "" }]);
  });

  test("keeps a block it does not model whole, under the provider's name for it", () => {
    const image = { type: "image", source: { type: "base64", data: "AAAA" } };
    const cached = { type: "text", text: "long", cache_control: { type: "ephemeral" } };

    expect(
      outlineMessagesRequest(sent({ messages: [{ role: "user", content: [image, cached, 7] }] }))
        .items,
    ).toStrictEqual([
      { role: "user", kind: "other", providerKind: "image", text: JSON.stringify(image) },
      { role: "user", kind: "other", providerKind: "text", text: JSON.stringify(cached) },
      { role: "user", kind: "other", text: "7" },
    ]);
  });

  test("reads the tools offered first, then a call and its result, each as an item of its own", () => {
    const request = toMessagesRequest(
      {
        model: "m",
        maxTokens: 100,
        tools: [{ name: "clock", description: "The time.", inputSchema: { type: "object" } }],
        messages: [
          { role: "user", blocks: [{ type: "text", text: "Time?" }] },
          {
            role: "assistant",
            blocks: [
              {
                type: "tool_call",
                callId: "toolu_1",
                name: "clock",
                input: '{"zone": "UTC"}',
                providerMetadata: { caller: { type: "direct" } },
              },
            ],
          },
          {
            role: "tool",
            blocks: [
              { type: "tool_result", callId: "toolu_1", text: "14:05", failed: false },
              { type: "tool_result", callId: "toolu_1", text: "No.", failed: true },
            ],
          },
        ],
      },
      { thinking: "omitted" },
    );

    const outline = outlineMessagesRequest(sent(request));

    expect(outline.items).toStrictEqual([
      {
        role: "",
        kind: "tool",
        name: "clock",
        text: '{"name":"clock","description":"The time.","input_schema":{"type":"object"}}',
      },
      { role: "user", kind: "text", text: "Time?" },
      {
        role: "assistant",
        kind: "tool_call",
        name: "clock",
        callId: "toolu_1",
        text: '{"zone":"UTC"}',
      },
      { role: "user", kind: "tool_result", callId: "toolu_1", text: "14:05" },
      { role: "user", kind: "tool_result", callId: "toolu_1", text: "No.", failed: true },
    ]);
    expect(outline.settings.map(({ name }) => name)).toEqual(["model", "max_tokens"]);
  });

  test("keeps a call or a result of a shape it does not know whole", () => {
    const call = { type: "tool_use", id: "t", name: "clock", input: {}, extra: 1 };
    const result = {
      type: "tool_result",
      tool_use_id: "t",
      content: [{ type: "text", text: "x" }],
    };

    expect(
      outlineMessagesRequest(sent({ messages: [{ role: "user", content: [call, result] }] })).items,
    ).toStrictEqual([
      { role: "user", kind: "other", providerKind: "tool_use", text: JSON.stringify(call) },
      { role: "user", kind: "other", providerKind: "tool_result", text: JSON.stringify(result) },
    ]);
  });

  test("keeps a message whole when it has a field this code does not know, or no role", () => {
    const timed = { role: "system", content: "Be terse.", clear_at: "next_user_message" };

    expect(
      outlineMessagesRequest(sent({ messages: [timed, { content: "x" }, "loose"] })).items,
    ).toStrictEqual([
      { role: "system", kind: "other", text: JSON.stringify(timed) },
      { role: "", kind: "other", text: '{"content":"x"}' },
      { role: "", kind: "other", text: '"loose"' },
    ]);
  });

  test("keeps content and messages of an unexpected shape", () => {
    expect(
      outlineMessagesRequest(sent({ messages: [{ role: "user", content: 5 }] })).items,
    ).toStrictEqual([{ role: "user", kind: "other", text: "5" }]);
    expect(outlineMessagesRequest(sent({ messages: "none" })).items).toStrictEqual([
      { role: "", kind: "other", providerKind: "messages", text: '"none"' },
    ]);
  });

  test("has no items for a request without messages", () => {
    expect(outlineMessagesRequest(sent({ model: "m" }))).toStrictEqual({
      settings: [{ name: "model", value: '"m"' }],
      items: [],
    });
  });

  test.each([
    ["not json", "The request body is not JSON."],
    ["", "The request body is not JSON."],
    ["[1]", "The request body is not a JSON object."],
  ])("says why it could not read the body %j", (body, reason) => {
    expect(outlineMessagesRequest(sent(body))).toStrictEqual({
      settings: [],
      items: [],
      unread: reason,
    });
  });
});
