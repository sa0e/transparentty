import { describe, expect, test } from "bun:test";
import type { ModelRequest } from "../../core/provider.ts";
import { UnsendableRequestError } from "../unsendable.ts";
import {
  type AnthropicSettings,
  MalformedResponseError,
  parseBlock,
  parseUsageUpdate,
  readErrorEnvelope,
  toMessagesRequest,
} from "./wire.ts";

const PROMPT: ModelRequest = {
  model: "claude-opus-5-5",
  maxTokens: 1024,
  messages: [{ role: "user", blocks: [{ type: "text", text: "Say hi" }] }],
};

/** The request with this adapter's settings, which leave out the thinking field unless asked. */
const SUMMARIZED: AnthropicSettings = { thinking: "summarized" };
const build = (request: ModelRequest, settings: AnthropicSettings = { thinking: "omitted" }) =>
  toMessagesRequest(request, settings);

describe("toMessagesRequest", () => {
  test("maps a request onto the snake_case wire body, a single prompt as plain text", () => {
    expect(build({ ...PROMPT, system: ["Be brief.", "In English."] })).toEqual({
      model: "claude-opus-5-5",
      max_tokens: 1024,
      system: [
        { type: "text", text: "Be brief." },
        { type: "text", text: "In English." },
      ],
      messages: [{ role: "user", content: "Say hi" }],
    });
  });

  test("writes the same bytes for a single prompt as the harness has always sent", () => {
    const body = build({ ...PROMPT, maxTokens: 16000 }, SUMMARIZED);

    expect(JSON.stringify({ ...body, stream: true })).toBe(
      '{"model":"claude-opus-5-5","max_tokens":16000,"thinking":{"type":"adaptive","display":"summarized"},"messages":[{"role":"user","content":"Say hi"}],"stream":true}',
    );
  });

  test("omits the system field entirely when no system prompt is given", () => {
    expect(Object.keys(build(PROMPT))).not.toContain("system");
  });

  test("asks for summarized adaptive thinking when that is chosen, and sends no field otherwise", () => {
    expect(build(PROMPT, SUMMARIZED).thinking).toEqual({
      type: "adaptive",
      display: "summarized",
    });
    expect(Object.keys(build(PROMPT))).not.toContain("thinking");
  });

  test("asks a model that takes no adaptive thinking for none, even when it is chosen", () => {
    expect(Object.keys(build({ ...PROMPT, noReasoning: true }, SUMMARIZED))).not.toContain(
      "thinking",
    );
  });

  test("names the effort in output_config when the request has one, and nothing otherwise (ADR-0037)", () => {
    expect(build({ ...PROMPT, effort: "xhigh" }).output_config).toEqual({ effort: "xhigh" });
    expect(Object.keys(build(PROMPT))).not.toContain("output_config");
  });

  test("sends an earlier reply back as blocks, its thinking block unchanged and signed", () => {
    const body = build({
      ...PROMPT,
      messages: [
        { role: "user", blocks: [{ type: "text", text: "why?" }] },
        {
          role: "assistant",
          blocks: [
            { type: "thinking", text: "Because.", providerMetadata: { signature: "sig" } },
            { type: "text", text: "Because." },
          ],
        },
        { role: "user", blocks: [{ type: "text", text: "again" }] },
      ],
    });

    expect(body.messages).toEqual([
      { role: "user", content: "why?" },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "Because.", signature: "sig" },
          { type: "text", text: "Because." },
        ],
      },
      { role: "user", content: "again" },
    ]);
  });

  test("sends a thinking block whose summary is empty, since the signature is what counts", () => {
    const blocks = [
      { type: "thinking", text: "", providerMetadata: { signature: "sig" } },
    ] as const;

    expect(build({ ...PROMPT, messages: [{ role: "assistant", blocks }] }).messages).toEqual([
      { role: "assistant", content: [{ type: "thinking", thinking: "", signature: "sig" }] },
    ]);
  });

  test("sends several texts of one message as blocks, and a message with none as an empty list", () => {
    const blocks = [
      { type: "text", text: "a" },
      { type: "text", text: "b" },
    ] as const;

    expect(
      build({
        ...PROMPT,
        messages: [
          { role: "user", blocks },
          { role: "user", blocks: [] },
        ],
      }).messages,
    ).toEqual([
      { role: "user", content: [...blocks] },
      { role: "user", content: [] },
    ]);
  });

  test.each([
    ["no metadata", undefined],
    ["an empty signature", { signature: "" }],
    ["another provider's metadata", { encrypted: "abc" }],
    ["metadata that is not an object", "sig"],
  ])(
    "refuses a thinking block with %s, and says which message holds it",
    (_label, providerMetadata) => {
      const thinking = { type: "thinking", text: "x", providerMetadata } as const;
      const messages = [...PROMPT.messages, { role: "assistant", blocks: [thinking] } as const];

      expect(() => build({ ...PROMPT, messages })).toThrow(
        new UnsendableRequestError(
          "Message 2 holds a thinking block without an Anthropic signature, which the API would refuse.",
        ),
      );
    },
  );
});

describe("toMessagesRequest, with cache markers", () => {
  const TWO: ModelRequest = {
    ...PROMPT,
    system: ["You are a coding agent.", "Run the tests."],
    messages: [
      { role: "user", blocks: [{ type: "text", text: "Say hi" }] },
      { role: "assistant", blocks: [{ type: "text", text: "Hi" }] },
      { role: "user", blocks: [{ type: "text", text: "Again" }] },
    ],
  };

  test("marks the system prompt's last block and the last message's last block, and nothing else (ADR-0031)", () => {
    const body = build({ ...TWO, cache: "5m" });
    expect(body.system?.map(({ cache_control }) => cache_control)).toEqual([
      undefined,
      { type: "ephemeral" },
    ]);
    expect(body.messages.map(({ content }) => content)).toEqual([
      "Say hi",
      "Hi",
      [{ type: "text", text: "Again", cache_control: { type: "ephemeral" } }],
    ]);
  });

  test("asks for an hour when that is the lifetime, and sends no marker when none is asked for", () => {
    expect(build({ ...TWO, cache: "1h" }).system?.[1]?.cache_control).toEqual({
      type: "ephemeral",
      ttl: "1h",
    });
    expect(JSON.stringify(build(TWO))).not.toContain("cache_control");
  });
});

describe("toMessagesRequest, with tools", () => {
  const CLOCK = {
    name: "clock",
    description: "The time.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  };
  const ROUND: ModelRequest = {
    ...PROMPT,
    tools: [CLOCK],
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
          { type: "tool_call", callId: "toolu_2", name: "clock", input: "" },
        ],
      },
      {
        role: "tool",
        blocks: [
          { type: "tool_result", callId: "toolu_1", text: "12:00", failed: false },
          { type: "tool_result", callId: "toolu_2", text: "No zone.", failed: true },
        ],
      },
    ],
  };

  test("offers the tools, sends each call with what came with it, and the results as one user message", () => {
    expect(build(ROUND)).toEqual({
      model: "claude-opus-5-5",
      max_tokens: 1024,
      tools: [
        {
          name: "clock",
          description: "The time.",
          input_schema: { type: "object", properties: {}, additionalProperties: false },
        },
      ],
      messages: [
        { role: "user", content: "Time?" },
        {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "toolu_1",
              name: "clock",
              input: { zone: "UTC" },
              caller: { type: "direct" },
            },
            { type: "tool_use", id: "toolu_2", name: "clock", input: {} },
          ],
        },
        {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "toolu_1", content: "12:00" },
            { type: "tool_result", tool_use_id: "toolu_2", content: "No zone.", is_error: true },
          ],
        },
      ],
    });
  });

  test("puts the tools before the messages, so a request's bytes keep one order", () => {
    expect(Object.keys(build(ROUND, SUMMARIZED))).toEqual([
      "model",
      "max_tokens",
      "thinking",
      "tools",
      "messages",
    ]);
  });

  test("sends no tools field when none are offered", () => {
    expect(build({ ...PROMPT, tools: [] })).not.toHaveProperty("tools");
  });

  test("refuses a call whose input is not a JSON object, which the API would refuse", () => {
    const call = { type: "tool_call", callId: "c", name: "clock", input: "[1, 2]" } as const;
    const request: ModelRequest = { ...PROMPT, messages: [{ role: "assistant", blocks: [call] }] };

    expect(() => build(request)).toThrow(UnsendableRequestError);
    expect(() => build(request)).toThrow(
      "Message 1 holds a tool call whose input is not a JSON object",
    );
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

  test("reads the writes kept an hour from the split by lifetime, which comes at the stream's start", () => {
    const usage = {
      input_tokens: 4,
      cache_creation_input_tokens: 2359,
      cache_read_input_tokens: 0,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 2359 },
      output_tokens: 4,
    };
    expect(parseUsageUpdate(usage, {})).toMatchObject({
      cacheWriteTokens: 2359,
      cacheWrite1hTokens: 2359,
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
      code: undefined,
    });
  });

  test("reports every field as undefined for anything else", () => {
    const nothing = {
      errorType: undefined,
      message: undefined,
      requestId: undefined,
      code: undefined,
    };

    expect(readErrorEnvelope(undefined)).toEqual(nothing);
    expect(readErrorEnvelope({ error: "boom" })).toEqual(nothing);
  });
});
