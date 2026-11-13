// What `probe-openai-second.ts` sends and how it reads the answers, as pure
// functions, so that a malformed request is caught by a test and not by a call
// to someone's endpoint. Milestone 4, increment 1 (ADR-0022).
//
// The first probe (`probe-openai-plan.ts`) kept summaries of each stream. This
// one keeps the order of the chunks, and asks four new questions: where a
// reply starts and where its parts change, whether the server counts earlier
// reasoning as input, what a tool call looks like, and whether two requests
// are answered together.

import { createSseParser } from "../src/core/sse.ts";
import { type ChatTurn, redactChat } from "./probe-openai-plan.ts";
import { PROMPTS } from "./probe-plan.ts";

/** A message as the Chat Completions API takes it, tool calls and tool results included. */
export type AnyMessage = Readonly<Record<string, unknown>>;

/** A request of this probe: what it sends, and why. */
export type SecondProbe = {
  readonly id: string;
  readonly sends: string;
  readonly asks: string;
  readonly messages: readonly AnyMessage[];
  readonly maxTokens: number;
  readonly extra?: Readonly<Record<string, unknown>>;
};

/** Token counts come only when asked for (the first probe). */
export const WITH_USAGE = { stream_options: { include_usage: true } } as const;

/** Short prompts, so a reply is short enough to be a recording. */
export const SHORT_PROMPT = "Say hi in five words.";
export const COUNT_PROMPT = "Count from 1 to 20, separated by spaces.";
export const TOOL_PROMPT = "What time is it in Oslo? Use the tool.";

/** A made-up tool. Nothing runs it: the probe only looks at what the model asks for. */
export const TIME_TOOL = {
  type: "function",
  function: {
    name: "get_time",
    description: "The current local time in a city.",
    parameters: {
      type: "object",
      properties: { city: { type: "string", description: "The city's name in English" } },
      required: ["city"],
    },
  },
} as const;

/** The made-up result the probe answers a tool call with. */
export const TOOL_RESULT = { city: "Oslo", time: "14:05" } as const;

const user = (content: string): AnyMessage => ({ role: "user", content });

/**
 * One conversation sent twice: with the first turn's reasoning sent back, and
 * without it. If the server reports the same input count for both, it drops
 * the reasoning before the model sees it. The reply is capped short: only
 * the input count is wanted.
 */
export function reasoningCountProbes(first: ChatTurn): [SecondProbe, SecondProbe] {
  const reasoning =
    first.reasoning === undefined ? {} : { [first.reasoning.field]: first.reasoning.text };
  const turn = (withReasoning: boolean): AnyMessage[] => [
    user(first.prompt),
    { role: "assistant", content: first.text, ...(withReasoning ? reasoning : {}) },
    user(PROMPTS.second),
  ];
  const common = { maxTokens: 16, extra: WITH_USAGE };
  return [
    {
      id: "R1",
      sends: "turn 1 with its reasoning sent back, then the second prompt",
      asks: "How many input tokens does the server count?",
      messages: turn(true),
      ...common,
    },
    {
      id: "R2",
      sends: "the same, without the reasoning",
      asks: "Is the input count lower? If not, the server drops the reasoning.",
      messages: turn(false),
      ...common,
    },
  ];
}

/** A tool call put together from the stream's pieces. */
export type ToolCall = { readonly id: string; readonly name: string; readonly arguments: string };

/**
 * The first tool call a stream asked for, put together from its deltas, which
 * may split the name and the arguments over many chunks. A delta names its
 * call by `index`; only the first call is kept.
 */
export function toolCallOf(body: string): ToolCall | undefined {
  let call: { id: string; name: string; arguments: string } | undefined;
  for (const chunk of chunksOf(body)) {
    for (const piece of toolDeltas(chunk)) {
      const { index = 0, id, function: fn } = piece;
      if (index !== 0) continue;
      call ??= { id: "", name: "", arguments: "" };
      if (typeof id === "string" && id !== "") call.id = id;
      const { name, arguments: args } = isObject(fn) ? fn : {};
      if (typeof name === "string") call.name += name;
      if (typeof args === "string") call.arguments += args;
    }
  }
  return call;
}

/** The tool call answered with the made-up result, then sent back. */
export function toolAnswerProbe(call: ToolCall): SecondProbe {
  return {
    id: "T2",
    sends: "the tool call answered with a made-up result",
    asks: "Does the endpoint take a tool result, and does the model answer with it?",
    messages: [
      user(TOOL_PROMPT),
      {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: call.arguments },
          },
        ],
      },
      { role: "tool", tool_call_id: call.id, content: JSON.stringify(TOOL_RESULT) },
    ],
    maxTokens: 4000,
    extra: { ...WITH_USAGE, tools: [TIME_TOOL] },
  };
}

/** A run of chunks of the same shape: what they carried, and how many came in a row. */
export type ChunkRun = { readonly shape: string; readonly count: number };

/**
 * A stream as runs of chunks of one shape, in the order they came. A shape
 * names what a chunk carried: the delta fields that held something, its
 * finish reason, and its usage. So `role+content, content ×40, finish:stop,
 * usage` says where the reply started, where its parts changed, and where
 * the counts came.
 */
export function chunkRunsOf(body: string): { readonly runs: ChunkRun[]; readonly done: boolean } {
  const runs: ChunkRun[] = [];
  let done = false;
  for (const record of createSseParser().push(body)) {
    if (record.data.trim() === "[DONE]") {
      done = true;
      continue;
    }
    const shape = shapeOf(parse(record.data));
    const last = runs.at(-1);
    if (last?.shape === shape) runs[runs.length - 1] = { shape, count: last.count + 1 };
    else runs.push({ shape, count: 1 });
  }
  return { runs, done };
}

/** What one chunk carried, in a word or a few joined by `+`. */
export function shapeOf(chunk: unknown): string {
  if (!isObject(chunk)) return "not json";
  const parts: string[] = [];
  const { choices, usage } = chunk;
  const [choice] = Array.isArray(choices) ? choices : [];
  const { delta, finish_reason: finish } = isObject(choice) ? choice : {};
  for (const [field, value] of Object.entries(isObject(delta) ? delta : {})) {
    if (carries(value)) parts.push(field);
  }
  if (typeof finish === "string") parts.push(`finish:${finish}`);
  if (isObject(usage)) parts.push("usage");
  return parts.length === 0 ? "empty" : parts.join("+");
}

/**
 * A stream made fit to keep as a recording: the endpoint's ids taken out. A
 * completion's id keeps its prefix; any other id, such as a tool call's,
 * which this server makes a random string, becomes a placeholder, and so does
 * a tool result's reference to it.
 */
export function recordingOf(body: string): string {
  return redactChat(body)
    .replace(/"id":\s*"(?!chatcmpl-<redacted>)[^"]*"/g, '"id": "<redacted>"')
    .replace(/"tool_call_id":\s*"[^"]*"/g, '"tool_call_id": "<redacted>"');
}

/** When each part of a response arrived, in milliseconds after it was sent. */
export type Timing = { readonly firstByte: number; readonly end: number };

/** Whether two responses were being written at the same time, or one after the other. */
export function overlapOf(a: Timing & { sent: number }, b: Timing & { sent: number }): string {
  const span = (t: Timing & { sent: number }) => [t.sent + t.firstByte, t.sent + t.end] as const;
  const [aStart, aEnd] = span(a);
  const [bStart, bEnd] = span(b);
  if (bStart >= aEnd || aStart >= bEnd) return "one after the other";
  return "at the same time";
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parse(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

function chunksOf(body: string): Json[] {
  return [...createSseParser().push(body)]
    .map((record) => parse(record.data))
    .filter((chunk) => isObject(chunk));
}

function toolDeltas(chunk: Json): Array<Json & { index?: number }> {
  const { choices } = chunk;
  const [choice] = Array.isArray(choices) ? choices : [];
  const { delta } = isObject(choice) ? choice : {};
  const { tool_calls: calls } = isObject(delta) ? delta : {};
  return (Array.isArray(calls) ? calls : []).filter((call) => isObject(call));
}

/** Whether a delta field held anything: text that is not empty, a list that is not empty, an object. */
function carries(value: unknown): boolean {
  if (typeof value === "string") return value !== "";
  if (Array.isArray(value)) return value.length > 0;
  return isObject(value);
}
