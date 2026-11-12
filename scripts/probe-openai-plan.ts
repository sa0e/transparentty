// What `probe-openai-compatible.ts` sends and how it reads the answers, as
// pure functions, so that a malformed request is caught by a test and not by
// a call to someone's endpoint.
//
// The probes ask an OpenAI-compatible Chat Completions endpoint the questions
// `probe-plan.ts` asks Anthropic's: what a stream looks like, which message
// shapes are accepted, and whether anything ties a reply to what came before.

import { createSseParser } from "../src/core/sse.ts";
import { PROMPTS } from "./probe-plan.ts";

/**
 * The cap for a reply the probe builds on, and for one it only needs a verdict
 * from. A model that reasons spends its cap on reasoning first: with 600 the
 * first run got 2,784 characters of reasoning and no text.
 */
export const TURN_MAX_TOKENS = 4000;
export const PROBE_MAX_TOKENS = 64;

/** Which field carries the cap: endpoints differ, and the script finds out by asking. */
export type CapField = "max_tokens" | "max_completion_tokens";

export type ChatMessage = {
  readonly role: "user" | "assistant";
  readonly content: string;
  /** A field the endpoint used for reasoning, sent back under the same name. */
  readonly [extra: string]: string;
};

/** A turn the endpoint really answered. `reasoning` is set when the stream carried any, with the field it came in. */
export type ChatTurn = {
  readonly prompt: string;
  readonly text: string;
  readonly reasoning?: { readonly field: string; readonly text: string };
};

export type ChatProbe = {
  readonly id: string;
  readonly sends: string;
  readonly asks: string;
  readonly messages: readonly ChatMessage[];
  /** For the probe that asks about a refusal: a model name to send in place of the real one. */
  readonly model?: string;
  /** Extra fields for the body. */
  readonly extra?: Readonly<Record<string, unknown>>;
};

const user = (content: string): ChatMessage => ({ role: "user", content });
const reply = (content: string): ChatMessage => ({ role: "assistant", content });

/** The probes, built from two turns that were really answered. Each ends with the same new prompt. */
export function chatProbesOf(first: ChatTurn, second: ChatTurn): ChatProbe[] {
  const last = user(PROMPTS.last);
  const probes: ChatProbe[] = [
    {
      id: "1",
      sends: "two user messages in a row",
      asks: "Is what the harness sends after a failed or cancelled reply accepted?",
      messages: [user(first.prompt), last],
    },
    {
      id: "2",
      sends: "a conversation that starts with a reply",
      asks: "Can the first prompt be removed while its reply stays?",
      messages: [reply(first.text), last],
    },
    {
      id: "3",
      sends: "two replies in a row",
      asks: "Can a prompt between two replies be removed?",
      messages: [user(first.prompt), reply(first.text), reply(second.text), last],
    },
    {
      id: "4",
      sends: "turn 1 removed, turn 2 as it was",
      asks: "Does anything tie a reply to what came before it?",
      messages: [user(second.prompt), reply(second.text), last],
    },
  ];
  if (first.reasoning !== undefined) {
    const { field, text } = first.reasoning;
    probes.push({
      id: "5",
      sends: `turn 1 with its reasoning sent back in "${field}"`,
      asks: "Is reasoning that is sent back accepted, ignored or refused?",
      messages: [user(first.prompt), { ...reply(first.text), [field]: text }, last],
    });
  }
  probes.push(
    {
      id: "6",
      sends: "a model name that does not exist",
      asks: "What does a refusal look like?",
      model: "transparentty-probe-no-such-model",
      messages: [user(first.prompt)],
    },
    {
      id: "7",
      sends: "the first prompt again, asking for token counts in the stream",
      asks: "Does stream_options.include_usage give token counts, and where?",
      extra: { stream_options: { include_usage: true } },
      messages: [user(first.prompt)],
    },
  );
  return probes;
}

/** A body for the endpoint. `cap` names the field this endpoint takes its length limit in. */
export function chatBodyOf(
  messages: readonly ChatMessage[],
  options: {
    model: string;
    cap: CapField;
    maxTokens: number;
    extra?: Readonly<Record<string, unknown>>;
  },
): object {
  return {
    model: options.model,
    stream: true,
    [options.cap]: options.maxTokens,
    ...options.extra,
    messages,
  };
}

/** What a response said, as far as a probe cares. */
export type ChatOutcome = {
  readonly status: number;
  /** From a refusal, or from an error sent inside a stream. */
  readonly error?: Readonly<Record<string, unknown>> | string;
  /** How many chunks the stream held, and whether it ended with its marker. */
  readonly chunks?: number;
  readonly done?: boolean;
  /** Every field name seen on a chunk, and on a chunk's delta. */
  readonly chunkFields?: readonly string[];
  readonly deltaFields?: readonly string[];
  /** The text of every delta field that carried text, joined, by field. */
  readonly texts?: Readonly<Record<string, string>>;
  readonly finishReason?: string;
  /** The usage object as it arrived, and the fields of the chunk it arrived on. */
  readonly usage?: Readonly<Record<string, unknown>>;
};

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const parse = (data: string): unknown => {
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
};

/** Reads a response body: an error, or a stream of `chat.completion.chunk` objects. */
export function readChatOutcome(status: number, body: string): ChatOutcome {
  if (status !== 200) {
    const parsed = parse(body);
    const { error } = isObject(parsed) ? parsed : {};
    return { status, error: isObject(error) ? error : body.slice(0, 500) };
  }

  const chunkFields = new Set<string>();
  const deltaFields = new Set<string>();
  const texts: Record<string, string> = {};
  let outcome: ChatOutcome = { status };
  let chunks = 0;
  let done = false;
  for (const record of createSseParser().push(body)) {
    if (record.data.trim() === "[DONE]") {
      done = true;
      continue;
    }
    const chunk = parse(record.data);
    if (!isObject(chunk)) continue;
    chunks += 1;
    for (const field of Object.keys(chunk)) chunkFields.add(field);
    const { error, usage, choices } = chunk;
    if (isObject(error)) outcome = { ...outcome, error };
    if (isObject(usage)) outcome = { ...outcome, usage };
    const [choice] = Array.isArray(choices) ? choices : [];
    const { delta, finish_reason: finishReason } = isObject(choice) ? choice : {};
    if (typeof finishReason === "string") outcome = { ...outcome, finishReason };
    for (const [field, value] of Object.entries(isObject(delta) ? delta : {})) {
      deltaFields.add(field);
      if (typeof value === "string" && field !== "role")
        texts[field] = (texts[field] ?? "") + value;
    }
  }
  return {
    ...outcome,
    chunks,
    done,
    chunkFields: [...chunkFields].sort(),
    deltaFields: [...deltaFields].sort(),
    texts,
  };
}

/** A turn out of an outcome: its text, and its reasoning when a field other than `content` carried text. */
export function turnOf(prompt: string, outcome: ChatOutcome): ChatTurn {
  const { content = "", ...others } = outcome.texts ?? {};
  const [field] = Object.keys(others).filter((name) => others[name] !== "");
  return {
    prompt,
    text: content,
    ...(field === undefined ? {} : { reasoning: { field, text: others[field] ?? "" } }),
  };
}

/** The ids in the answer of `GET /models`. */
export function readModelIds(body: string): string[] {
  const parsed = parse(body);
  const { data } = isObject(parsed) ? parsed : {};
  return (Array.isArray(data) ? data : []).flatMap((model) => {
    const { id } = isObject(model) ? model : {};
    return typeof id === "string" ? [id] : [];
  });
}

/**
 * Whether a host is one where nothing is billed: this machine, or the home
 * network 192.168.1.0/24, which the owner named. A name that only starts
 * like such an address is not one.
 */
export function isLocalHost(hostname: string): boolean {
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]") return true;
  const parts = hostname.split(".");
  const [a, b, c, d] = parts;
  const last = d !== undefined && /^\d{1,3}$/.test(d) ? Number(d) : Number.NaN;
  return parts.length === 4 && a === "192" && b === "168" && c === "1" && last >= 0 && last <= 255;
}

/** Takes out the endpoint's ids for completions, which nothing here needs. */
export function redactChat(text: string): string {
  return text.replace(/\bchatcmpl-[A-Za-z0-9_-]+/g, "chatcmpl-<redacted>");
}
