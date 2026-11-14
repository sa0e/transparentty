// What `probe-tools.ts` sends and how it reads the answers, as pure functions,
// so that a malformed request is caught by a test and not by a billed call.
// Milestone 5, increment 1 (ADR-0023).
//
// Both providers are offered the same made-up tool, shaped like the clock that
// increment 4 builds. Nothing runs it: every call is answered with a made-up
// time, fixed so that the answers do not depend on when the probe ran.

import { createSseParser } from "../src/core/sse.ts";
import { redactChat } from "./probe-openai-plan.ts";
import { WITH_USAGE } from "./probe-openai-second-plan.ts";
import { redact } from "./probe-plan.ts";

type Json = Record<string, unknown>;

/** Two cities, so that one reply may ask for the tool twice. */
export const TOOL_PROMPT = "What time is it in Oslo and in Tokyo? Use the tool.";
export const ONE_CITY = "What time is it in Oslo? Use the tool.";

/** Room for reasoning and an answer, and a cap for requests that only ask whether they are accepted. */
export const ANSWER_CAP = 4000;
export const SHORT_CAP = 64;

const CLOCK = {
  name: "clock",
  description: "The current date and time, in a time zone when one is given.",
  schema: {
    type: "object",
    properties: {
      zone: { type: "string", description: "An IANA time zone, such as Europe/Oslo" },
    },
    additionalProperties: false,
  },
} as const;

/** The tool as each provider takes a tool's description. */
export const ANTHROPIC_CLOCK = {
  name: CLOCK.name,
  description: CLOCK.description,
  input_schema: CLOCK.schema,
};
export const CHAT_CLOCK = {
  type: "function",
  function: { name: CLOCK.name, description: CLOCK.description, parameters: CLOCK.schema },
};

/** An id shaped like the other provider's, made up: 32 letters and digits, and `toolu_` with more. */
export const ENDPOINT_SHAPED_ID = "q7Rk2mXv9LpT4sNw8YbE1cHf6JdA3uGz";
export const ANTHROPIC_SHAPED_ID = "toolu_01AnthropicShapedCallId";
/** An id no call in the conversation has. */
const MISSING_ID = "toolu_01NotInThisConversation";

/** The made-up answer to a call, by the zone its input names. */
export function madeUpTime(input: string): string {
  const times: Readonly<Record<string, string>> = {
    "Europe/Oslo": "2026-11-13 14:05 CET",
    "Asia/Tokyo": "2026-11-13 22:05 JST",
  };
  const { zone } = asObject(parse(input));
  return (typeof zone === "string" ? times[zone] : undefined) ?? "2026-11-13 13:05 UTC";
}

/** A request of this probe: what it sends, why, and the most tokens its reply may have. */
export type ToolProbe = {
  readonly id: string;
  readonly sends: string;
  readonly asks: string;
  readonly messages: readonly Json[];
  readonly maxTokens: number;
  /** Fields of the request beyond the usual ones, for the endpoint. */
  readonly extra?: Json;
};

// --- Anthropic ---------------------------------------------------------------

export const FIRST_ANTHROPIC: ToolProbe = {
  id: "A1",
  sends: `${TOOL_PROMPT}, with the clock offered`,
  asks: "What does a call look like as it streams? Does reasoning come first? Two calls in one reply?",
  messages: [{ role: "user", content: TOOL_PROMPT }],
  maxTokens: ANSWER_CAP,
};

/** A probe as the Messages API takes it: thinking set as the program sets it, the clock offered. */
export function anthropicBodyOf(probe: ToolProbe, model: string): Json {
  return {
    model,
    max_tokens: probe.maxTokens,
    stream: true,
    thinking: { type: "adaptive", display: "summarized" },
    tools: [ANTHROPIC_CLOCK],
    messages: probe.messages,
  };
}

/** A call as it streamed: its input as the text that arrived, and in how many pieces. */
export type StreamedCall = {
  readonly id: string;
  readonly name: string;
  readonly input: string;
  readonly pieces: number;
};

export type AnthropicReading = {
  readonly status: number;
  readonly error?: Json;
  /** The reply's blocks in order, as the API takes them back. */
  readonly content: readonly Json[];
  readonly calls: readonly StreamedCall[];
  readonly stopReason?: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
};

/** A block as its records arrive: how it started, and what its deltas added. */
type Collected = {
  readonly start: Json;
  text: string;
  thinking: string;
  signature?: string;
  /** A call's input, as the text that arrived. */
  partial: string;
  pieces: number;
};

/** Reads a Messages API response: an error envelope, or an event stream put together. */
export function readAnthropic(status: number, body: string): AnthropicReading {
  if (status !== 200) {
    const { error } = asObject(parse(body));
    return { status, error: asObject(error), content: [], calls: [] };
  }
  const blocks = new Map<number, Collected>();
  let reading: Omit<AnthropicReading, "content" | "calls"> = { status };
  for (const record of createSseParser().push(body)) {
    const {
      type,
      index,
      content_block: start,
      delta,
      message,
      usage,
      error,
    } = asObject(parse(record.data));
    const at = typeof index === "number" ? index : -1;
    const block = blocks.get(at);
    if (type === "error") reading = { ...reading, error: asObject(error) };
    if (type === "message_start") {
      const { usage: opening } = asObject(message);
      const { input_tokens: input } = asObject(opening);
      if (typeof input === "number") reading = { ...reading, inputTokens: input };
    }
    if (type === "content_block_start") {
      blocks.set(at, { start: asObject(start), text: "", thinking: "", partial: "", pieces: 0 });
    }
    if (type === "content_block_delta" && block !== undefined) addDelta(block, asObject(delta));
    if (type === "message_delta") {
      const { stop_reason: stop } = asObject(delta);
      const { output_tokens: output } = asObject(usage);
      if (typeof stop === "string") reading = { ...reading, stopReason: stop };
      if (typeof output === "number") reading = { ...reading, outputTokens: output };
    }
  }
  const ordered = [...blocks.entries()].sort(([a], [b]) => a - b).map(([, block]) => block);
  const calls = ordered.filter(({ start }) => typeOf(start) === "tool_use").map(callOf);
  return { ...reading, content: ordered.map(sendableOf), calls };
}

function addDelta(block: Collected, delta: Json): void {
  const { type, text, thinking, signature, partial_json: json } = delta;
  if (type === "text_delta" && typeof text === "string") block.text += text;
  if (type === "thinking_delta" && typeof thinking === "string") block.thinking += thinking;
  if (type === "signature_delta" && typeof signature === "string") block.signature = signature;
  if (type === "input_json_delta" && typeof json === "string") {
    block.partial += json;
    block.pieces += 1;
  }
}

function callOf({ start, partial, pieces }: Collected): StreamedCall {
  const { id, name } = start;
  return { id: String(id), name: String(name), input: partial, pieces };
}

/** A block as it goes back to the API: its text put together, a call's input parsed. */
function sendableOf({ start, text, thinking, signature, partial }: Collected): Json {
  switch (typeOf(start)) {
    case "text":
      return { ...start, text };
    case "thinking":
      return { ...start, thinking, ...(signature === undefined ? {} : { signature }) };
    case "tool_use":
      return { ...start, input: asObject(parse(partial === "" ? "{}" : partial)) };
    default:
      return start;
  }
}

function typeOf(block: Json): unknown {
  const { type } = block;
  return type;
}

const ask = (text: string): Json => ({ role: "user", content: text });

/** One user message answering every call, the first marked as an error when asked. */
function resultsFor(calls: readonly StreamedCall[], firstFails = false): Json {
  return {
    role: "user",
    content: calls.map((call, at) =>
      firstFails && at === 0
        ? {
            type: "tool_result",
            tool_use_id: call.id,
            content: "The time zone could not be read.",
            is_error: true,
          }
        : { type: "tool_result", tool_use_id: call.id, content: madeUpTime(call.input) },
    ),
  };
}

/** A2 to A7: what is asked once A1 has asked for the tool. */
export function anthropicFollowUps(first: AnthropicReading): ToolProbe[] {
  const asked = ask(TOOL_PROMPT);
  const reply = { role: "assistant", content: first.content };
  const unreasoned = {
    role: "assistant",
    content: first.content.filter(({ type }) => type !== "thinking"),
  };
  const oslo = { zone: "Europe/Oslo" };
  return [
    {
      id: "A2",
      sends: "A1's reply sent back whole, and a made-up result for each call",
      asks: "Is the round trip accepted? Does the model reason again before it answers?",
      messages: [asked, reply, resultsFor(first.calls)],
      maxTokens: ANSWER_CAP,
    },
    {
      id: "A3",
      sends: "A2 with A1's reasoning left out",
      asks: "Is a round refused when the reasoning before its calls is missing?",
      messages: [asked, unreasoned, resultsFor(first.calls)],
      maxTokens: SHORT_CAP,
    },
    {
      id: "A4",
      sends: "A2 with the first result marked as an error",
      asks: "What does the model do with an error result?",
      messages: [asked, reply, resultsFor(first.calls, true)],
      maxTokens: ANSWER_CAP,
    },
    {
      id: "A5",
      sends: "A1's calls followed by a plain prompt, with no results",
      asks: "Is a call without its result refused?",
      messages: [asked, reply, ask("Never mind. Say hi.")],
      maxTokens: SHORT_CAP,
    },
    {
      id: "A6",
      sends: "a result whose call is not in the conversation",
      asks: "Is a result without its call refused?",
      messages: [
        ask(ONE_CITY),
        { role: "assistant", content: [{ type: "text", text: "Let me look." }] },
        {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: MISSING_ID, content: madeUpTime("{}") }],
        },
      ],
      maxTokens: SHORT_CAP,
    },
    {
      id: "A7",
      sends:
        "a call written by another model: an id of the endpoint's shape, no reasoning before it",
      asks: "Does Anthropic take a round that another provider's model began?",
      messages: [
        ask(ONE_CITY),
        {
          role: "assistant",
          content: [{ type: "tool_use", id: ENDPOINT_SHAPED_ID, name: CLOCK.name, input: oslo }],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: ENDPOINT_SHAPED_ID,
              content: madeUpTime(JSON.stringify(oslo)),
            },
          ],
        },
      ],
      maxTokens: SHORT_CAP,
    },
  ];
}

// --- The OpenAI-compatible endpoint ------------------------------------------

const TOOLS_AND_USAGE = { ...WITH_USAGE, tools: [CHAT_CLOCK] };

export const FIRST_CHAT: ToolProbe = {
  id: "E1",
  sends: `${TOOL_PROMPT}, with the clock offered`,
  asks: "Two calls in one reply, at index 0 and 1?",
  messages: [ask(TOOL_PROMPT)],
  maxTokens: ANSWER_CAP,
  extra: TOOLS_AND_USAGE,
};

/** Every call a Chat Completions stream asked for, put together by its index. */
export function chatCallsOf(body: string): Array<StreamedCall & { readonly index: number }> {
  const calls = new Map<number, { id: string; name: string; input: string; pieces: number }>();
  for (const record of createSseParser().push(body)) {
    const { choices } = asObject(parse(record.data));
    const [choice] = arrayOf(choices);
    const { delta } = asObject(choice);
    const { tool_calls: pieces } = asObject(delta);
    for (const piece of arrayOf(pieces).map(asObject)) {
      const { index, id, function: named } = piece;
      const at = typeof index === "number" ? index : 0;
      const call = calls.get(at) ?? { id: "", name: "", input: "", pieces: 0 };
      const { name, arguments: input } = asObject(named);
      if (typeof id === "string" && id !== "") call.id = id;
      if (typeof name === "string") call.name += name;
      if (typeof input === "string") call.input += input;
      call.pieces += 1;
      calls.set(at, call);
    }
  }
  return [...calls.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, call]) => ({ index, ...call }));
}

const chatCall = (id: string, name: string, input: string): Json => ({
  id,
  type: "function",
  function: { name, arguments: input },
});
const chatResult = (id: string, input: string): Json => ({
  role: "tool",
  tool_call_id: id,
  content: madeUpTime(input),
});

/** E2 to E5. E2 needs E1's calls; it is left out when there were none. */
export function chatFollowUps(calls: readonly StreamedCall[]): ToolProbe[] {
  const oslo = JSON.stringify({ zone: "Europe/Oslo" });
  const answered: ToolProbe = {
    id: "E2",
    sends: "E1's calls answered, each with a made-up result",
    asks: "Is the round trip accepted?",
    messages: [
      ask(TOOL_PROMPT),
      {
        role: "assistant",
        content: "",
        tool_calls: calls.map(({ id, name, input }) => chatCall(id, name, input)),
      },
      ...calls.map(({ id, input }) => chatResult(id, input)),
    ],
    maxTokens: ANSWER_CAP,
    extra: TOOLS_AND_USAGE,
  };
  return [
    ...(calls.length === 0 ? [] : [answered]),
    {
      id: "E3",
      sends: "E1 with reasoning switched off through chat_template_kwargs",
      asks: "What does a call with no reasoning before it look like, if the server honours the switch?",
      messages: [ask(TOOL_PROMPT)],
      maxTokens: ANSWER_CAP,
      extra: { ...TOOLS_AND_USAGE, chat_template_kwargs: { enable_thinking: false } },
    },
    {
      id: "E4",
      sends: "a call with an id of Anthropic's shape, and its result",
      asks: "Does the endpoint take a round that another provider's model began?",
      messages: [
        ask(ONE_CITY),
        {
          role: "assistant",
          content: "",
          tool_calls: [chatCall(ANTHROPIC_SHAPED_ID, "clock", oslo)],
        },
        chatResult(ANTHROPIC_SHAPED_ID, oslo),
      ],
      maxTokens: SHORT_CAP,
      extra: TOOLS_AND_USAGE,
    },
    {
      id: "E5",
      sends: "a result whose call is not in the conversation",
      asks: "Is a result without its call refused?",
      messages: [
        ask(ONE_CITY),
        { role: "assistant", content: "Let me look." },
        chatResult(MISSING_ID, oslo),
      ],
      maxTokens: SHORT_CAP,
      extra: TOOLS_AND_USAGE,
    },
  ];
}

// --- What is written down -----------------------------------------------------

/** Base64 of "placeholder-signature", the stand-in the other recordings use. */
const PLACEHOLDER_SIGNATURE = "cGxhY2Vob2xkZXItc2lnbmF0dXJl";

/**
 * Gives every distinct value of an id field a placeholder, the same one each
 * time it appears, so a call and the result that names it still match.
 * Our own made-up ids are kept: they say what shape was sent.
 */
function renameIds(text: string, placeholder: (value: string, n: number) => string): string {
  const made = new Set([ENDPOINT_SHAPED_ID, ANTHROPIC_SHAPED_ID, MISSING_ID]);
  const names = new Map<string, string>();
  const placeholders = new Set<string>();
  // Our own ids, ids that are redacted elsewhere, and placeholders stay as they are.
  const stays = (value: string): boolean =>
    made.has(value) || placeholders.has(value) || /^(msg_|req_|chatcmpl-)|</.test(value);
  const nameOf = (value: string): string => {
    const name = names.get(value) ?? placeholder(value, names.size + 1);
    names.set(value, name);
    placeholders.add(name);
    return name;
  };
  return (
    text
      .replace(
        /("(?:id|tool_use_id|tool_call_id)":\s*")([^"]+)(")/g,
        (all, before: string, value: string, after: string) =>
          stays(value) ? all : `${before}${nameOf(value)}${after}`,
      )
      // A call's id can also be quoted inside a text, such as a refusal's message.
      .replace(/\btoolu_[A-Za-z0-9]+/g, (value) => (stays(value) ? value : nameOf(value)))
  );
}

/** An Anthropic stream fit to keep as a recording that the adapter's tests can read. */
export function anthropicRecordingOf(body: string): string {
  return (
    renameIds(body, (_value, n) => `toolu_01Recorded${n}`)
      // Only a signature that was sent: a thinking block starts with an empty one, which stays empty.
      .replace(/("signature":\s*")[^"]+(")/g, `$1${PLACEHOLDER_SIGNATURE}$2`)
      .replace(/\bmsg_[A-Za-z0-9]+/g, "msg_01RecordedStream")
  );
}

/** An endpoint stream fit to keep as a recording. */
export function chatRecordingOf(body: string): string {
  return renameIds(redactChat(body), (_value, n) => `recordedCall${n}`);
}

/** The results file: signatures as their length, the providers' ids as placeholders that keep their shape. */
export function reportOf(text: string): string {
  return renameIds(redactChat(redact(text)), (value, n) =>
    value.startsWith("toolu_") ? `toolu_<${n}>` : `<id ${n}, ${value.length} characters>`,
  );
}

function parse(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

function asObject(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
