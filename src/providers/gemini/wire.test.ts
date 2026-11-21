import { describe, expect, test } from "bun:test";
import type { ModelRequest } from "../../core/provider.ts";
import { UnsendableRequestError } from "../unsendable.ts";
import { toInteractionsRequest } from "./wire.ts";

const PROMPT: ModelRequest = {
  model: "gemini-3.8-flash",
  maxTokens: 4000,
  messages: [{ role: "user", blocks: [{ type: "text", text: "What time is it in Oslo?" }] }],
};

const GET_TIME = {
  name: "get_time",
  description: "The current local time in a city.",
  inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
};

/** The probe's I2 as the harness holds it: the prompt, the thought and the call, then the result. */
const ROUND: ModelRequest = {
  ...PROMPT,
  tools: [GET_TIME],
  messages: [
    ...PROMPT.messages,
    {
      role: "assistant",
      blocks: [
        { type: "thinking", text: "", providerMetadata: { signature: "sig-1" } },
        { type: "tool_call", callId: "call-1", name: "get_time", input: '{"city":"Oslo"}' },
      ],
    },
    {
      role: "tool",
      blocks: [{ type: "tool_result", callId: "call-1", text: '{"time":"14:05"}', failed: false }],
    },
  ],
};

describe("toInteractionsRequest", () => {
  test("sends a tool round as the steps the probe sent in I2, which Google answered", () => {
    expect(toInteractionsRequest(ROUND).input).toEqual([
      { type: "user_input", content: [{ type: "text", text: "What time is it in Oslo?" }] },
      { type: "thought", signature: "sig-1" },
      { type: "function_call", id: "call-1", name: "get_time", arguments: { city: "Oslo" } },
      {
        type: "function_result",
        name: "get_time",
        call_id: "call-1",
        result: { content: [{ type: "text", text: '{"time":"14:05"}' }] },
      },
    ]);
  });

  test("offers the tools as functions, and asks for summaries and the effort's level", () => {
    const body = toInteractionsRequest({
      ...ROUND,
      system: ["Be brief.", "Use tools."],
      effort: "low",
    });

    expect(body).toMatchObject({
      system_instruction: "Be brief.\n\nUse tools.",
      tools: [
        {
          type: "function",
          name: "get_time",
          description: "The current local time in a city.",
          parameters: GET_TIME.inputSchema,
        },
      ],
      generation_config: {
        max_output_tokens: 4000,
        thinking_summaries: "auto",
        thinking_level: "low",
      },
    });
    expect(Object.keys(body)).toEqual([
      "model",
      "store",
      "system_instruction",
      "tools",
      "generation_config",
      "input",
    ]);
  });

  test("stores nothing, whatever the request holds, and names no earlier interaction", () => {
    const requests: ModelRequest[] = [
      PROMPT,
      ROUND,
      { ...ROUND, system: ["A system prompt."], effort: "high", cache: "1h" },
      { ...PROMPT, noReasoning: true },
    ];
    for (const request of requests) {
      const body = toInteractionsRequest(request);
      expect(body).toHaveProperty("store", false);
      expect(body).not.toHaveProperty("previous_interaction_id");
    }
  });

  test("leaves out what was not asked for: tools, a system prompt, summaries, a level", () => {
    const body = toInteractionsRequest({ ...PROMPT, noReasoning: true });

    expect(body).not.toHaveProperty("tools");
    expect(body).not.toHaveProperty("system_instruction");
    expect(body.generation_config).toEqual({ max_output_tokens: 4000 });
  });

  test("sends a thought's summary, a reply's text, a user's texts as parts, and an ask after results", () => {
    const body = toInteractionsRequest({
      ...PROMPT,
      messages: [
        {
          role: "user",
          blocks: [
            { type: "text", text: "A summary." },
            { type: "text", text: "A prompt." },
          ],
        },
        {
          role: "assistant",
          blocks: [
            { type: "thinking", text: "Thought.", providerMetadata: { signature: "sig-2" } },
            { type: "text", text: "Calling." },
            { type: "tool_call", callId: "call-2", name: "get_time", input: "" },
          ],
        },
        {
          role: "tool",
          blocks: [
            { type: "tool_result", callId: "call-2", text: "No city given.", failed: true },
            { type: "text", text: "Relief's ask." },
          ],
        },
      ],
    });

    expect(body.input).toEqual([
      {
        type: "user_input",
        content: [
          { type: "text", text: "A summary." },
          { type: "text", text: "A prompt." },
        ],
      },
      { type: "thought", signature: "sig-2", summary: [{ type: "text", text: "Thought." }] },
      { type: "model_output", content: [{ type: "text", text: "Calling." }] },
      // A call that sent no input text goes as an empty object.
      { type: "function_call", id: "call-2", name: "get_time", arguments: {} },
      // The format has no mark for a failure, so it is said in the text alone.
      {
        type: "function_result",
        name: "get_time",
        call_id: "call-2",
        result: { content: [{ type: "text", text: "No city given." }] },
      },
      { type: "user_input", content: [{ type: "text", text: "Relief's ask." }] },
    ]);
  });

  test("refuses, before sending, what Google would refuse or the format cannot say", () => {
    const [prompt, reply, results] = ROUND.messages;
    if (prompt === undefined || reply === undefined || results === undefined) throw new Error();
    const unsigned: ModelRequest = {
      ...ROUND,
      messages: [prompt, { role: "assistant", blocks: [{ type: "thinking", text: "Hm." }] }],
    };
    const notAnObject: ModelRequest = {
      ...ROUND,
      messages: [
        prompt,
        {
          role: "assistant",
          blocks: [{ type: "tool_call", callId: "c", name: "get_time", input: "[1]" }],
        },
      ],
    };
    const orphan: ModelRequest = { ...ROUND, messages: [prompt, results] };

    expect(() => toInteractionsRequest(unsigned)).toThrow(
      new UnsendableRequestError(
        "Message 2 holds a thought without a Gemini signature, which Google wants back with it.",
      ),
    );
    expect(() => toInteractionsRequest(notAnObject)).toThrow(UnsendableRequestError);
    expect(() => toInteractionsRequest(orphan)).toThrow(
      new UnsendableRequestError(
        "Message 2 holds the result of a call the request does not hold, so its tool cannot be named.",
      ),
    );
  });
});
