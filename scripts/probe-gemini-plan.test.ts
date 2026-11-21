import { describe, expect, test } from "bun:test";
import {
  answeredGenerates,
  answeredInteractions,
  EDITED_PROMPT,
  firstGenerate,
  firstInteraction,
  generateCallOf,
  interactionCallOf,
  levelInteraction,
  modelsOf,
  outcomeOf,
  partsOf,
  recordingOf,
  runsOf,
  stepsOf,
  TIME_SCHEMA,
  TOOL_PROMPT,
  TOOL_RESULT,
} from "./probe-gemini-plan.ts";

const MODEL = "gemini-3.8-flash";

/** An Interactions stream: each event named by its `event:` line. */
function events(...records: [string, object][]): string {
  return records
    .map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
    .join("");
}

/** A generateContent stream: one `data:` line per chunk. */
function chunks(...records: object[]): string {
  return records.map((data) => `data: ${JSON.stringify(data)}\n\n`).join("");
}
const chunk = (parts: object[], more: object = {}): object => ({
  candidates: [{ content: { role: "model", parts }, ...more }],
});

const TOOL_ROUND = events(
  ["interaction.created", { interaction: { id: "ix-1", status: "in_progress" } }],
  ["step.start", { index: 0, step: { type: "thought" } }],
  [
    "step.delta",
    { index: 0, delta: { type: "thought_summary", content: { type: "text", text: "Need " } } },
  ],
  [
    "step.delta",
    { index: 0, delta: { type: "thought_summary", content: { type: "text", text: "the tool." } } },
  ],
  ["step.delta", { index: 0, delta: { type: "thought_signature", signature: "c2lnbmVk" } }],
  ["step.stop", { index: 0 }],
  [
    "step.start",
    { index: 1, step: { type: "function_call", id: "call-7", name: "get_time", arguments: {} } },
  ],
  ["step.delta", { index: 1, delta: { type: "arguments_delta", arguments: '{"city":' } }],
  ["step.delta", { index: 1, delta: { type: "arguments_delta", arguments: '"Oslo"}' } }],
  ["step.stop", { index: 1 }],
  [
    "interaction.completed",
    { interaction: { status: "requires_action", usage: { total_tokens: 90 } } },
  ],
);

describe("the Interactions API", () => {
  test("asks for a streamed tool round that is stored nowhere, the tool's input in JSON Schema", () => {
    const { path, body } = firstInteraction(MODEL);

    expect(path).toBe("/interactions");
    expect(body).toEqual({
      model: MODEL,
      stream: true,
      store: false,
      input: [{ type: "user_input", content: [{ type: "text", text: TOOL_PROMPT }] }],
      tools: [
        {
          type: "function",
          name: "get_time",
          description: "The current local time in a city.",
          parameters: TIME_SCHEMA,
        },
      ],
      generation_config: { max_output_tokens: 4000, thinking_summaries: "auto" },
    });
  });

  test("puts a stream's steps together: a thought's summary and signature, a call's arguments as an object", () => {
    const steps = stepsOf(TOOL_ROUND);

    expect(steps).toEqual([
      {
        type: "thought",
        summary: [{ type: "text", text: "Need the tool." }],
        signature: "c2lnbmVk",
      },
      { type: "function_call", id: "call-7", name: "get_time", arguments: { city: "Oslo" } },
    ]);
    expect(interactionCallOf(steps)).toEqual({ id: "call-7", name: "get_time" });
  });

  test("reads an event's name from its data when the record has no event line", () => {
    const body = chunks(
      { event_type: "step.start", index: 0, step: { type: "model_output" } },
      { event_type: "step.delta", index: 0, delta: { type: "text", text: "Hi " } },
      { event_type: "step.delta", index: 0, delta: { type: "text", text: "there" } },
    );

    expect(stepsOf(body)).toEqual([
      { type: "model_output", content: [{ type: "text", text: "Hi there" }] },
    ]);
    expect(runsOf(body)).toEqual([
      { shape: "step.start:model_output", count: 1 },
      { shape: "step.delta:text", count: 2 },
    ]);
  });

  test("sends the steps back whole with the result, then the same under a changed first prompt", () => {
    const steps = stepsOf(TOOL_ROUND);
    const [same, edited] = answeredInteractions(MODEL, steps, { id: "call-7", name: "get_time" });
    const result = {
      type: "function_result",
      name: "get_time",
      call_id: "call-7",
      result: { content: [{ type: "text", text: JSON.stringify(TOOL_RESULT) }] },
    };

    const { input, store } = same.body;
    const { input: editedInput, store: editedStore } = edited.body;

    expect(input).toEqual([
      { type: "user_input", content: [{ type: "text", text: TOOL_PROMPT }] },
      ...steps,
      result,
    ]);
    expect(editedInput).toEqual([
      { type: "user_input", content: [{ type: "text", text: EDITED_PROMPT }] },
      ...steps,
      result,
    ]);
    expect([store, editedStore]).toEqual([false, false]);
    expect("previous_interaction_id" in same.body).toBe(false);
  });

  test("asks for the level xhigh on a short prompt", () => {
    const { generation_config: config } = levelInteraction(MODEL).body;

    expect(config).toEqual({
      max_output_tokens: 4000,
      thinking_summaries: "auto",
      thinking_level: "xhigh",
    });
  });
});

const SIGNED_CALL = chunks(
  chunk([{ text: "Need the tool.", thought: true }]),
  chunk([
    {
      functionCall: { id: "fc-1", name: "get_time", args: { city: "Oslo" } },
      thoughtSignature: "c2ln",
    },
  ]),
  chunk([{ text: "", thoughtSignature: "bW9yZQ" }], { finishReason: "STOP" }),
);

describe("generateContent", () => {
  test("asks for a streamed tool round, the tool's input as full JSON Schema, with thought summaries", () => {
    const { path, body } = firstGenerate(MODEL);

    expect(path).toBe(`/models/${MODEL}:streamGenerateContent?alt=sse`);
    expect(body).toEqual({
      contents: [{ role: "user", parts: [{ text: TOOL_PROMPT }] }],
      tools: [
        {
          functionDeclarations: [
            {
              name: "get_time",
              description: "The current local time in a city.",
              parametersJsonSchema: TIME_SCHEMA,
            },
          ],
        },
      ],
      generationConfig: { maxOutputTokens: 4000, thinkingConfig: { includeThoughts: true } },
    });
  });

  test("keeps each part as it came, a signed empty text part too, and finds the call", () => {
    const parts = partsOf(SIGNED_CALL);

    expect(parts).toHaveLength(3);
    expect(parts[2]).toEqual({ text: "", thoughtSignature: "bW9yZQ" });
    expect(generateCallOf(parts)).toEqual({ id: "fc-1", name: "get_time" });
    expect(runsOf(SIGNED_CALL).map(({ shape }) => shape)).toEqual([
      "thought",
      "call+sig",
      "empty+sig+finish:STOP",
    ]);
  });

  test("sends the parts back as they came with the result, then with every signature taken out", () => {
    const parts = partsOf(SIGNED_CALL);
    const [signed, unsigned] = answeredGenerates(MODEL, parts, { id: "fc-1", name: "get_time" });
    const response = {
      role: "user",
      parts: [{ functionResponse: { id: "fc-1", name: "get_time", response: TOOL_RESULT } }],
    };

    const { contents } = signed.body;

    expect(contents).toEqual([
      { role: "user", parts: [{ text: TOOL_PROMPT }] },
      { role: "model", parts },
      response,
    ]);
    expect(JSON.stringify(unsigned.body)).not.toContain("thoughtSignature");
    expect(JSON.stringify(unsigned.body)).toContain('"functionCall"');
  });

  test("answers a call that had no id without one", () => {
    const [signed] = answeredGenerates(MODEL, [], { name: "get_time" });

    expect(JSON.stringify(signed.body)).toContain(
      '{"functionResponse":{"name":"get_time","response":{"city":"Oslo","time":"14:05"}}}',
    );
  });
});

describe("outcomeOf", () => {
  test("reads an error status as the error the body holds", () => {
    const body = JSON.stringify({
      error: { code: 400, status: "INVALID_ARGUMENT", message: "no" },
    });

    expect(outcomeOf(400, body)).toEqual({
      error: { code: 400, status: "INVALID_ARGUMENT", message: "no" },
    });
    expect(outcomeOf(502, "Bad gateway")).toEqual({ error: "Bad gateway" });
  });

  test("reads an Interactions stream's end and counts from its last event", () => {
    expect(outcomeOf(200, TOOL_ROUND)).toEqual({
      end: "requires_action",
      usage: { total_tokens: 90 },
    });
  });

  test("reads a generateContent stream's text without its thoughts, its finish reason and counts", () => {
    const body = chunks(
      chunk([{ text: "Thinking.", thought: true }]),
      chunk([{ text: "It is 14:05." }]),
      { ...chunk([], { finishReason: "STOP" }), usageMetadata: { totalTokenCount: 40 } },
    );

    expect(outcomeOf(200, body)).toEqual({
      text: "It is 14:05.",
      end: "STOP",
      usage: { totalTokenCount: 40 },
    });
  });
});

describe("recordingOf", () => {
  test("takes out Google's ids and cuts each signature to its length", () => {
    const text =
      '{"id": "ix-1", "call_id":"call-7", "responseId": "r9", "signature": "c2lnbmVk", "thoughtSignature":"c2ln"}';

    expect(recordingOf(text)).toBe(
      '{"id": "<redacted>", "call_id": "<redacted>", "responseId": "<redacted>", "signature": "<8 characters>", "thoughtSignature": "<4 characters>"}',
    );
  });
});

describe("modelsOf", () => {
  test("lists each model as given, its name without the prefix", () => {
    const body = JSON.stringify({
      models: [
        { name: "models/gemini-3.8-flash", inputTokenLimit: 1048576, thinking: true },
        "junk",
      ],
    });

    expect(modelsOf(body)).toEqual([
      { inputTokenLimit: 1048576, thinking: true, name: "gemini-3.8-flash" },
    ]);
    expect(modelsOf("not json")).toEqual([]);
  });
});
