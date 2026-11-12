// What `probe-edited-history.ts` sends and how it reads the answers, as pure
// functions, so that a malformed request is caught by a test and not by a
// billed call.
//
// The probes ask the provider what it does with a conversation that was
// edited after the fact: message shapes a removal can leave behind, and
// thinking blocks whose conversation has changed (ADR-0018).

import { createSseParser } from "../src/core/sse.ts";
import type { WireRequestBlock, WireRequestMessage } from "../src/providers/anthropic/wire.ts";

export const PROMPTS = {
  first: "What is a monad? Answer in one sentence.",
  second: "Is every functor a monad? Answer in one sentence, with one example.",
  last: "Say that in five words.",
} as const;

/** The beta that lets a request say what to do with a thinking block whose conversation changed. */
export const BINDING_BETA = "thinking-binding-controls-2026-08-01";

/** A probe needs the provider's verdict, not an answer, so its reply is kept short. */
export const PROBE_MAX_TOKENS = 64;

type ThinkingBlock = Extract<WireRequestBlock, { type: "thinking" }>;

/** A turn the provider really answered: its prompt, and the reply's thinking block and text as the wire has them. */
export type Turn = {
  readonly prompt: string;
  readonly thinking: ThinkingBlock;
  readonly text: string;
};

/**
 * What a request says about thinking blocks that no longer fit:
 * `unset` sends neither the beta header nor the field, which is what the
 * harness sends today; `error` asks for a refusal; `drop_block` asks the
 * provider to drop them and list what it dropped.
 */
export type Check = "unset" | "error" | "drop_block";

export type Probe = {
  readonly id: string;
  /** What was done to the conversation. */
  readonly sends: string;
  /** The question the answer settles. */
  readonly asks: string;
  readonly check: Check;
  readonly messages: readonly WireRequestMessage[];
};

const user = (text: string): WireRequestMessage => ({ role: "user", content: text });
const reply = (...content: WireRequestBlock[]): WireRequestMessage => ({
  role: "assistant",
  content,
});
const text = (words: string): WireRequestBlock => ({ type: "text", text: words });

/** The eleven probes, built from two turns that were really answered. Each ends with the same new prompt. */
export function probesOf(first: Turn, second: Turn): Probe[] {
  const last = user(PROMPTS.last);
  const whole = [
    user(first.prompt),
    reply(first.thinking, text(first.text)),
    user(second.prompt),
    reply(second.thinking, text(second.text)),
  ];
  // Turn 1 gone, turn 2 as it was: its thinking block was written with turn 1 in view.
  const firstTurnRemoved = [user(second.prompt), reply(second.thinking, text(second.text)), last];

  return [
    {
      id: "1",
      sends: "two user messages in a row",
      asks: "Is what the harness sends after a failed or cancelled reply accepted?",
      check: "unset",
      messages: [user(first.prompt), last],
    },
    {
      id: "2",
      sends: "a conversation that starts with a reply",
      asks: "Can the first prompt be removed while its reply stays?",
      check: "unset",
      messages: [reply(text(first.text)), last],
    },
    {
      id: "3",
      sends: "two replies in a row",
      asks: "Can a prompt between two replies be removed?",
      check: "unset",
      messages: [user(first.prompt), reply(text(first.text)), reply(text(second.text)), last],
    },
    {
      id: "4",
      sends: "a reply that holds only its thinking block",
      asks: "Can a reply's text be removed while its thinking stays?",
      check: "unset",
      messages: [user(first.prompt), reply(first.thinking), last],
    },
    {
      id: "5",
      sends: "turn 1 removed, turn 2's thinking replayed, nothing set",
      asks: "Does this account enforce the check by default?",
      check: "unset",
      messages: firstTurnRemoved,
    },
    {
      id: "6",
      sends: "turn 1 removed, turn 2's thinking replayed, the check set to error",
      asks: "What does the refusal look like?",
      check: "error",
      messages: firstTurnRemoved,
    },
    {
      id: "7",
      sends: "turn 1 removed, turn 2's thinking replayed, the check set to drop_block",
      asks: "Which blocks does the provider drop, and where in the stream does it say so?",
      check: "drop_block",
      messages: firstTurnRemoved,
    },
    {
      id: "8",
      sends: "the whole conversation, unchanged",
      asks: "Is nothing dropped when nothing was edited? (the baseline)",
      check: "drop_block",
      messages: [...whole, last],
    },
    {
      id: "9",
      sends: "turn 1 removed, and turn 2's thinking left out by us",
      asks: "Is our own leaving-out enough: is nothing dropped?",
      check: "drop_block",
      messages: [user(second.prompt), reply(text(second.text)), last],
    },
    {
      id: "10",
      sends: "turn 2 removed, turn 1's thinking kept",
      asks: "Does a removal after a thinking block leave that block valid?",
      check: "drop_block",
      messages: [user(first.prompt), reply(first.thinking, text(first.text)), last],
    },
    {
      id: "11",
      sends: "turn 1's thinking removed and its text kept, turn 2 as it was",
      asks: "Can the first thinking block go while a later one stays valid?",
      check: "drop_block",
      messages: [
        user(first.prompt),
        reply(text(first.text)),
        user(second.prompt),
        reply(second.thinking, text(second.text)),
        last,
      ],
    },
  ];
}

/** A probe as a request: the headers it adds to the usual ones, and its body. */
export function requestOf(
  probe: Probe,
  model: string,
): { headers: Record<string, string>; body: object } {
  const set = probe.check !== "unset";
  return {
    headers: set ? { "anthropic-beta": BINDING_BETA } : {},
    body: {
      model,
      max_tokens: PROBE_MAX_TOKENS,
      stream: true,
      thinking: {
        type: "adaptive",
        display: "summarized",
        ...(set ? { block_binding: { prefix_mismatch_behavior: probe.check } } : {}),
      },
      messages: probe.messages,
    },
  };
}

/** What a response said, as far as a probe cares. */
export type Outcome = {
  readonly status: number;
  /** From a refusal. */
  readonly error?: { readonly type: string | undefined; readonly message: string | undefined };
  /** From a stream: how many records of each type arrived. */
  readonly events?: Readonly<Record<string, number>>;
  readonly stopReason?: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  /** The provider's list of what it did to the thinking blocks, and the record it arrived in. */
  readonly transformations?: { readonly in: string; readonly entries: readonly unknown[] };
};

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const parse = (data: string): Json => {
  try {
    const value: unknown = JSON.parse(data);
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
};

/** Reads a response body: an error envelope, or an event stream. */
export function readOutcome(status: number, body: string): Outcome {
  if (status !== 200) {
    const { error } = parse(body);
    const { type, message } = isObject(error) ? error : {};
    return {
      status,
      error: {
        type: typeof type === "string" ? type : undefined,
        message: typeof message === "string" ? message : undefined,
      },
    };
  }

  const events: Record<string, number> = {};
  let outcome: Outcome = { status };
  for (const record of createSseParser().push(body)) {
    const json = parse(record.data);
    const { type: named, message, delta, usage: own } = json;
    const type = typeof named === "string" ? named : (record.event ?? "unnamed");
    events[type] = (events[type] ?? 0) + 1;

    // The list may sit on the record itself or on the object the record wraps.
    const holders = [
      [type, json],
      [`${type}.message`, message],
      [`${type}.delta`, delta],
    ] as const;
    for (const [where, holder] of holders) {
      const { input_transformations: entries } = isObject(holder) ? holder : {};
      if (Array.isArray(entries)) outcome = { ...outcome, transformations: { in: where, entries } };
    }
    // A stream reports usage twice: at its start, inside the message, and at its end, on the record.
    const { usage: nested } = isObject(message) ? message : {};
    const usage = isObject(own) ? own : isObject(nested) ? nested : {};
    const { input_tokens: inputTokens, output_tokens: outputTokens } = usage;
    const { stop_reason: stopReason } = isObject(delta) ? delta : {};
    if (typeof inputTokens === "number") outcome = { ...outcome, inputTokens };
    if (typeof outputTokens === "number") outcome = { ...outcome, outputTokens };
    if (typeof stopReason === "string") outcome = { ...outcome, stopReason };
  }
  return { ...outcome, events };
}

/**
 * Takes out what must not be written down: thinking signatures, which are
 * replaced by their length, and the provider's ids for messages and requests.
 */
export function redact(text: string): string {
  return text
    .replace(
      /("signature":\s*")([^"]+)(")/g,
      (_all, before: string, signature: string, after: string) =>
        `${before}<signature, ${signature.length} characters>${after}`,
    )
    .replace(/\bmsg_[A-Za-z0-9]+/g, "msg_<redacted>")
    .replace(/\breq_[A-Za-z0-9]+/g, "req_<redacted>");
}
