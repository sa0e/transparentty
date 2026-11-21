// What `probe-gemini.ts` sends to Google's Gemini API and how it reads the
// answers, as pure functions, so that a malformed request is caught by a test
// and not by a billed call. It comes before the Gemini provider's ADR.
//
// It asks two of Google's APIs the same tool round. Of the Interactions API:
// does a round work with nothing stored (`store: false`) and the whole
// conversation sent each time; is a thought's signature still taken after an
// earlier message changed; what does a model do with a thinking level it may
// not take. Of generateContent: the same round, and is it refused without the
// call's signature. The shapes are read from Google's docs of 2026-11-21.

import { createSseParser } from "../src/core/sse.ts";

export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
export const TOOL_PROMPT = "What time is it in Oslo? Use the tool.";
/** The first prompt, changed after the call was made, to see whether a signature binds to it. */
export const EDITED_PROMPT = "What is the time in Oslo now? Use the tool.";
export const SHORT_PROMPT = "Say hi in five words.";
export const TOOL_RESULT = { city: "Oslo", time: "14:05" } as const;
const MAX_TOKENS = 4000;

/** A made-up tool's input in the JSON Schema our tools use: a required field, a bound, nothing else allowed. */
export const TIME_SCHEMA = {
  type: "object",
  properties: {
    city: { type: "string", description: "The city's name in English" },
    days_ahead: { type: "integer", minimum: 0, description: "Days from today; 0 is today" },
  },
  required: ["city"],
  additionalProperties: false,
} as const;
const TOOL = { name: "get_time", description: "The current local time in a city." } as const;

type Json = Record<string, unknown>;

/** One request: where it goes under the base address, what it sends, and why. */
export type GeminiProbe = {
  readonly id: string;
  readonly path: string;
  readonly sends: string;
  readonly asks: string;
  readonly body: Json;
};

/** A call the model asked for. Gemini 2.5 may give no id. */
export type Call = { readonly id?: string; readonly name: string };

// --- The Interactions API ---

const userInput = (text: string): Json => ({
  type: "user_input",
  content: [{ type: "text", text }],
});

/** Every Interactions request: streamed, stored nowhere, the one tool offered. */
function interaction(model: string, input: readonly Json[], config: Json = {}): Json {
  return {
    model,
    stream: true,
    store: false,
    input,
    tools: [{ type: "function", ...TOOL, parameters: TIME_SCHEMA }],
    generation_config: { max_output_tokens: MAX_TOKENS, thinking_summaries: "auto", ...config },
  };
}

export function firstInteraction(model: string): GeminiProbe {
  return {
    id: "I1",
    path: "/interactions",
    sends: `"${TOOL_PROMPT}", one tool, stored nowhere`,
    asks: "What do a thought and a tool call look like in the stream?",
    body: interaction(model, [userInput(TOOL_PROMPT)]),
  };
}

/** I1's steps sent back whole with the call's result, as they came (I2), and under a changed first prompt (I3). */
export function answeredInteractions(
  model: string,
  steps: readonly Json[],
  call: Call,
): [GeminiProbe, GeminiProbe] {
  const result = {
    type: "function_result",
    name: call.name,
    ...(call.id === undefined ? {} : { call_id: call.id }),
    result: { content: [{ type: "text", text: JSON.stringify(TOOL_RESULT) }] },
  };
  const round = (prompt: string) => interaction(model, [userInput(prompt), ...steps, result]);
  return [
    {
      id: "I2",
      path: "/interactions",
      sends: "I1's steps and the call's result, the whole conversation, stored nowhere",
      asks: "Does a tool round work with nothing stored on Google's side?",
      body: round(TOOL_PROMPT),
    },
    {
      id: "I3",
      path: "/interactions",
      sends: "the same, with the first prompt changed",
      asks: "Is a thought's signature still taken after an earlier message changed?",
      body: round(EDITED_PROMPT),
    },
  ];
}

export function levelInteraction(model: string): GeminiProbe {
  return {
    id: "I4",
    path: "/interactions",
    sends: `"${SHORT_PROMPT}" at thinking level xhigh`,
    asks: "What does a model do with a level it may not take: refuse, or use another?",
    body: interaction(model, [userInput(SHORT_PROMPT)], { thinking_level: "xhigh" }),
  };
}

/**
 * The steps of an Interactions stream put together from its events, to send
 * back: each `step.start`'s step, with its deltas' text, summary, signature
 * and arguments added. Arguments come as JSON text, sent back as an object.
 */
export function stepsOf(body: string): Json[] {
  const built: Building[] = [];
  for (const { kind, data } of eventsOf(body)) {
    const { index, step, delta } = data;
    if (typeof index !== "number") continue;
    if (kind === "step.start" && isObject(step)) built[index] = { step };
    const at = built[index];
    if (kind !== "step.delta" || at === undefined || !isObject(delta)) continue;
    const { type, text, content, signature, arguments: piece } = delta;
    const { text: summary } = isObject(content) ? content : {};
    if (type === "text") at.text = `${at.text ?? ""}${text}`;
    if (type === "thought_summary") at.summary = `${at.summary ?? ""}${summary}`;
    if (type === "thought_signature") at.signature = signature;
    if (type === "arguments_delta") at.args = `${at.args ?? ""}${piece}`;
  }
  return built.filter((at) => at !== undefined).map(stepOf);
}

/** A step being put together: as it started, and what its deltas have added so far. */
type Building = { step: Json; text?: string; summary?: string; signature?: unknown; args?: string };

function stepOf({ step, text, summary, signature, args }: Building): Json {
  return {
    ...step,
    ...(text === undefined ? {} : { content: [{ type: "text", text }] }),
    ...(summary === undefined ? {} : { summary: [{ type: "text", text: summary }] }),
    ...(signature === undefined ? {} : { signature }),
    ...(args === undefined ? {} : { arguments: parse(args) ?? args }),
  };
}

export function interactionCallOf(steps: readonly Json[]): Call | undefined {
  const step = steps.find(({ type }) => type === "function_call");
  return step === undefined ? undefined : callOf(step);
}

// --- generateContent ---

const generatePath = (model: string): string => `/models/${model}:streamGenerateContent?alt=sse`;
const user = (text: string): Json => ({ role: "user", parts: [{ text }] });

function generate(contents: readonly Json[]): Json {
  return {
    contents,
    tools: [{ functionDeclarations: [{ ...TOOL, parametersJsonSchema: TIME_SCHEMA }] }],
    generationConfig: { maxOutputTokens: MAX_TOKENS, thinkingConfig: { includeThoughts: true } },
  };
}

export function firstGenerate(model: string): GeminiProbe {
  return {
    id: "G1",
    path: generatePath(model),
    sends: `"${TOOL_PROMPT}", one tool`,
    asks: "Where do thoughts, the call and its signature come in the chunks?",
    body: generate([user(TOOL_PROMPT)]),
  };
}

/** G1's parts sent back as they came with the call's result (G2), and without their signatures (G3). */
export function answeredGenerates(
  model: string,
  parts: readonly Json[],
  call: Call,
): [GeminiProbe, GeminiProbe] {
  const response = { functionResponse: { ...call, response: TOOL_RESULT } };
  const round = (sent: readonly Json[]) =>
    generate([
      user(TOOL_PROMPT),
      { role: "model", parts: sent },
      { role: "user", parts: [response] },
    ]);
  const unsigned = parts.map(({ thoughtSignature: _, ...part }) => part);
  return [
    {
      id: "G2",
      path: generatePath(model),
      sends: "G1's parts as they came, and the call's result",
      asks: "Does the round end in an answer?",
      body: round(parts),
    },
    {
      id: "G3",
      path: generatePath(model),
      sends: "the same, with every signature taken out",
      asks: "Is the round refused without the call's signature?",
      body: round(unsigned),
    },
  ];
}

/** The parts of a generateContent stream, each as it came, in order. */
export function partsOf(body: string): Json[] {
  return eventsOf(body).flatMap(({ data }) => partsIn(data));
}

export function generateCallOf(parts: readonly Json[]): Call | undefined {
  const call = parts.map(({ functionCall }) => functionCall).find(isObject);
  return call === undefined ? undefined : callOf(call);
}

function partsIn({ candidates }: Json): Json[] {
  const [candidate] = listOf(candidates);
  const { content } = isObject(candidate) ? candidate : {};
  const { parts } = isObject(content) ? content : {};
  return listOf(parts).filter(isObject);
}

function finishIn({ candidates }: Json): unknown {
  const [candidate] = listOf(candidates);
  const { finishReason } = isObject(candidate) ? candidate : {};
  return finishReason;
}

// --- Reading either ---

/** What a response came to: the model's text, how it ended, its counts, or its error. */
export type Outcome = { text?: string; end?: unknown; usage?: unknown; error?: unknown };

export function outcomeOf(status: number, body: string): Outcome {
  if (status !== 200) {
    const parsed = parse(body);
    const { error } = isObject(parsed) ? parsed : {};
    return { error: error ?? parsed ?? body.slice(0, 2000) };
  }
  const outcome: Outcome = {};
  let said = "";
  for (const { kind, data } of eventsOf(body)) {
    const { delta, interaction, error, usageMetadata } = data;
    const { type, text } = isObject(delta) ? delta : {};
    if (kind === "step.delta" && type === "text") said += String(text);
    for (const { thought, text } of partsIn(data)) {
      if (thought !== true && typeof text === "string") said += text;
    }
    const { status: end, usage } = isObject(interaction) ? interaction : {};
    outcome.end = finishIn(data) ?? end ?? outcome.end;
    outcome.usage = usageMetadata ?? usage ?? outcome.usage;
    if (error !== undefined) outcome.error = error;
  }
  return { ...(said === "" ? {} : { text: said }), ...outcome };
}

/** A run of records of one shape: what they carried, and how many came in a row. */
export type Run = { readonly shape: string; readonly count: number };

/** A stream as runs of records of one shape, in the order they came. */
export function runsOf(body: string): Run[] {
  const runs: Run[] = [];
  for (const shape of eventsOf(body).map(shapeOf)) {
    const last = runs.at(-1);
    if (last?.shape === shape) runs[runs.length - 1] = { shape, count: last.count + 1 };
    else runs.push({ shape, count: 1 });
  }
  return runs;
}

/**
 * What one record carried. An Interactions event by its name and what it
 * holds, `step.delta:thought_summary`; a generateContent chunk by its parts,
 * `thought`, `text`, `empty` or `call`, each `+sig` when signed, then its
 * finish reason and `usage`.
 */
export function shapeOf({ kind, data }: { kind: string; data: Json }): string {
  const { candidates, usageMetadata, delta, step, interaction } = data;
  if (candidates === undefined && usageMetadata === undefined) {
    const { type } = [delta, step].find(isObject) ?? {};
    const { status } = isObject(interaction) ? interaction : {};
    const held = type ?? status;
    return typeof held === "string" ? `${kind}:${held}` : kind;
  }
  const shapes = partsIn(data).map(({ thought, functionCall, text, thoughtSignature }) => {
    const what = thought ? "thought" : functionCall ? "call" : text ? "text" : "empty";
    return thoughtSignature === undefined ? what : `${what}+sig`;
  });
  const finish = finishIn(data);
  if (typeof finish === "string") shapes.push(`finish:${finish}`);
  if (usageMetadata !== undefined) shapes.push("usage");
  return shapes.join("+") || "empty";
}

/**
 * Text fit to keep: Google's ids taken out, and each signature cut to its
 * length, since it is an opaque blob that no test reads.
 */
export function recordingOf(text: string): string {
  return text
    .replace(
      /"(signature|thoughtSignature)":\s*"([^"]*)"/g,
      (_, key: string, value: string) => `"${key}": "<${value.length} characters>"`,
    )
    .replace(/"(id|call_id|responseId)":\s*"[^"]*"/g, '"$1": "<redacted>"');
}

/** The models in the answer of `GET /models`, each as listed, its name without `models/`. */
export function modelsOf(body: string): Json[] {
  const parsed = parse(body);
  const { models } = isObject(parsed) ? parsed : {};
  return listOf(models)
    .filter(isObject)
    .map(({ name, ...rest }) => ({ ...rest, name: String(name).replace(/^models\//, "") }));
}

/** Each record's name, from its `event:` field or else its data's `event_type`, and its data. */
function eventsOf(body: string): { kind: string; data: Json }[] {
  return createSseParser()
    .push(body)
    .flatMap(({ event, data }) => {
      const parsed = parse(data);
      if (!isObject(parsed)) return [];
      const { event_type: named } = parsed;
      const kind = event === "message" && typeof named === "string" ? named : event;
      return [{ kind, data: parsed }];
    });
}

function callOf({ id, name }: Json): Call {
  return { ...(typeof id === "string" ? { id } : {}), name: String(name) };
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
