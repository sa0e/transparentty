// What `probe-edits.ts` sends and how it reads the answers, as pure functions,
// so that a malformed request is caught by a test and not by a billed call.
// C3, increment 1 (ADR-0024, decision 11).
//
// The probes ask Anthropic what it does with a conversation in which one item
// was edited: a prompt, a reply's text, or a tool result. Every request is built
// by the program's own wire builder and offers the program's own tools, so its
// bytes are the program's apart from the edit, the reasoning left out, and the
// binding control on the probes that ask for the provider's list.

import type { ModelBlock, ModelMessage, ToolOffer } from "../src/core/provider.ts";
import type { AssistantBlock, StopKind } from "../src/core/reply.ts";
import { type MessagesRequest, toMessagesRequest } from "../src/providers/anthropic/wire.ts";
import { isRecord } from "../src/providers/json.ts";
import { BINDING_BETA, type Check, type Outcome, PROBE_MAX_TOKENS } from "./probe-plan.ts";

export const PROMPTS = {
  first: "Is 391 a prime number? Answer in one sentence.",
  tool: "What time is it in Oslo? Use the clock, then say in one sentence whether the shops there are likely open.",
  last: "Say that in five words.",
} as const;

/** The clock's answer, made up in the clock's own format, so that the answers do not depend on when the probe ran. */
export const MADE_UP_TIME = "2026-11-14T14:05:09+01:00 (Saturday, Europe/Oslo)";

/** Each edit replaces the whole text of one block (ADR-0024, decision 10). */
export const EDITS = {
  prompt:
    "What time is it in Oslo? Use the clock, then say in one sentence whether the museums there are likely open.",
  reply: "No: 391 is 17 times 23.",
  result: "14:05 in Oslo",
} as const;
export type EditKind = keyof typeof EDITS;

/** A block's place in a conversation: its message, and its place in that message's content. */
export type At = { readonly message: number; readonly block: number };

/** What a reply must hold for the probes to be worth sending. */
export type Needed = "signed reasoning" | "text" | "call";
export type Want = { readonly stop: StopKind; readonly needs: readonly Needed[] };

/** The three replies that build the conversation: two that reason and answer, and one that calls the clock between them. */
export const WANTS: Readonly<Record<"first" | "call" | "after", Want>> = {
  first: { stop: "end", needs: ["signed reasoning", "text"] },
  call: { stop: "tool", needs: ["call"] },
  after: { stop: "end", needs: ["signed reasoning", "text"] },
};

/** What a reply lacks of what is wanted, in words; empty when it has it all. */
export function problemsOf(
  reply: { readonly stop: StopKind; readonly blocks: readonly ModelBlock[] },
  want: Want,
): string[] {
  const has: Record<Needed, boolean> = {
    "signed reasoning": reply.blocks.some(
      (block) => block.type === "thinking" && isSigned(block.providerMetadata),
    ),
    text: reply.blocks.some((block) => block.type === "text"),
    call: reply.blocks.some((block) => block.type === "tool_call"),
  };
  return [
    ...(reply.stop === want.stop ? [] : [`it stopped as "${reply.stop}", not "${want.stop}"`]),
    ...want.needs.filter((need) => !has[need]).map((need) => `it holds no ${need}`),
  ];
}

function isSigned(metadata: unknown): boolean {
  const { signature } = isRecord(metadata) ? metadata : {};
  return typeof signature === "string" && signature !== "";
}

/** A reply's blocks as a request holds them, the way the selection rebuilds them: a block the harness does not model is left out. */
export function modelBlocksOf(blocks: readonly AssistantBlock[]): ModelBlock[] {
  return blocks.flatMap((block): ModelBlock[] => {
    if (block.type === "text") return [{ type: "text", text: block.text }];
    if (block.type === "thinking") {
      return [{ type: "thinking", text: block.text, providerMetadata: block.providerMetadata }];
    }
    if (block.type === "tool_call") {
      const { callId, name, input, providerMetadata } = block;
      return [{ type: "tool_call", callId, name, input, providerMetadata }];
    }
    return [];
  });
}

export const user = (text: string): ModelMessage => ({
  role: "user",
  blocks: [{ type: "text", text }],
});

/** One round's results: the made-up time for every call. Nothing runs the clock. */
export function resultsFor(call: readonly ModelBlock[]): ModelMessage {
  return {
    role: "tool",
    blocks: call.flatMap((block): ModelBlock[] =>
      block.type === "tool_call"
        ? [{ type: "tool_result", callId: block.callId, text: MADE_UP_TIME, failed: false }]
        : [],
    ),
  };
}

export type Conversation = {
  readonly messages: readonly ModelMessage[];
  /** Where each edit is made. */
  readonly edits: Readonly<Record<EditKind, At>>;
};

/** The conversation the three replies make, and the place of each edit in it. */
export function conversationOf(
  first: readonly ModelBlock[],
  call: readonly ModelBlock[],
  after: readonly ModelBlock[],
): Conversation {
  return {
    messages: [
      user(PROMPTS.first),
      { role: "assistant", blocks: first },
      user(PROMPTS.tool),
      { role: "assistant", blocks: call },
      resultsFor(call),
      { role: "assistant", blocks: after },
    ],
    edits: {
      prompt: { message: 2, block: 0 },
      reply: { message: 1, block: first.findIndex((block) => block.type === "text") },
      result: { message: 4, block: 0 },
    },
  };
}

const isAfter = (place: At, at: At): boolean =>
  place.message > at.message || (place.message === at.message && place.block > at.block);

/**
 * The conversation with the text at `at` replaced. Only a text or a tool
 * result can be edited (ADR-0024, decision 1), and an edit that changes
 * nothing would prove nothing.
 */
export function editAt(messages: readonly ModelMessage[], at: At, text: string): ModelMessage[] {
  const target = messages[at.message]?.blocks[at.block];
  if (target === undefined) throw new Error(`There is no block at ${pathOf(at)}.`);
  if (target.type !== "text" && target.type !== "tool_result") {
    throw new Error(`A ${target.type} block cannot be edited.`);
  }
  if (target.text === text) throw new Error(`The edit at ${pathOf(at)} changes nothing.`);
  return messages.map((message, m) =>
    m !== at.message
      ? message
      : {
          ...message,
          blocks: message.blocks.map((block, b) => (b === at.block ? { ...target, text } : block)),
        },
  );
}

/** What the selection will send after an edit at `at`: every reasoning block after it left out, a message left empty dropped. */
export function leaveOutAfter(messages: readonly ModelMessage[], at: At): ModelMessage[] {
  return messages
    .map((message, m) => ({
      ...message,
      blocks: message.blocks.filter(
        (block, b) => block.type !== "thinking" || !isAfter({ message: m, block: b }, at),
      ),
    }))
    .filter((message) => message.blocks.length > 0);
}

/** Where the reasoning after `at` stands on the wire, as the provider's list names a place. */
export function thinkingAfter(messages: readonly ModelMessage[], at: At): string[] {
  return messages.flatMap((message, m) =>
    message.blocks.flatMap((block, b) =>
      block.type === "thinking" && isAfter({ message: m, block: b }, at)
        ? [pathOf({ message: m, block: b })]
        : [],
    ),
  );
}

const pathOf = ({ message, block }: At): string => `messages.${message}.content.${block}`;

/** `drop_block` asks the provider to drop what no longer fits and list it; `unset` is the program's request. */
export type ProbeCheck = Extract<Check, "unset" | "drop_block">;

export type EditProbe = {
  readonly id: string;
  /** What was done to the conversation. */
  readonly sends: string;
  /** The question the answer settles. */
  readonly asks: string;
  readonly check: ProbeCheck;
  readonly messages: readonly ModelMessage[];
  /** What the rule predicts: every probe is accepted, and on one that asks for the list, these are dropped. */
  readonly expects: { readonly dropped: readonly string[] };
};

const KINDS: ReadonlyArray<{ kind: EditKind; ids: readonly [string, string]; what: string }> = [
  { kind: "prompt", ids: ["E2", "E3"], what: "the tool prompt edited" },
  { kind: "reply", ids: ["E4", "E5"], what: "the first reply's text edited" },
  { kind: "result", ids: ["E6", "E7"], what: "the tool result cut down" },
];

/** The seven probes: a baseline, then for each kind of edit the provider's own list, and the program's request. */
export function probesOf({ messages, edits }: Conversation): EditProbe[] {
  const last = user(PROMPTS.last);
  const baseline: EditProbe = {
    id: "E1",
    sends: "nothing edited, every reasoning block kept",
    asks: "Is nothing dropped when nothing changed, with tools offered and a round of them? (The baseline.)",
    check: "drop_block",
    messages: [...messages, last],
    expects: { dropped: [] },
  };
  return [
    baseline,
    ...KINDS.flatMap(({ kind, ids: [kept, ours], what }): EditProbe[] => {
      const at = edits[kind];
      const edited = editAt(messages, at, EDITS[kind]);
      return [
        {
          id: kept,
          sends: `${what}, every reasoning block kept`,
          asks:
            kind === "reply"
              ? "Which reasoning does the provider drop? Does the reasoning before the edited text, in the same reply, still fit?"
              : "Which reasoning does the provider drop: exactly what was written after the edit?",
          check: "drop_block",
          messages: [...edited, last],
          expects: { dropped: thinkingAfter(edited, at) },
        },
        {
          id: ours,
          sends: `${what}, the reasoning after it left out`,
          asks: "Is the request the program will send accepted with nothing set?",
          check: "unset",
          messages: [...leaveOutAfter(edited, at), last],
          expects: { dropped: [] },
        },
      ];
    }),
  ];
}

/** A probe's body: the program's request, streamed, with the binding control when the probe asks for the list. */
export type ProbeBody = Omit<MessagesRequest, "thinking" | "stream"> & {
  readonly stream: true;
  readonly thinking: {
    readonly type: "adaptive";
    readonly display: "summarized";
    readonly block_binding?: { readonly prefix_mismatch_behavior: "drop_block" };
  };
};

/** A probe as a request: the headers it adds to the usual ones, and its body. */
export function requestOf(
  probe: EditProbe,
  model: string,
  tools: readonly ToolOffer[],
): { headers: Record<string, string>; body: ProbeBody } {
  const { thinking: _usual, ...rest } = toMessagesRequest(
    { model, maxTokens: PROBE_MAX_TOKENS, tools, messages: probe.messages },
    { thinking: "summarized" },
  );
  const thinking = { type: "adaptive", display: "summarized" } as const;
  if (probe.check === "unset") return { headers: {}, body: { ...rest, stream: true, thinking } };
  return {
    headers: { "anthropic-beta": BINDING_BETA },
    body: {
      ...rest,
      stream: true,
      thinking: { ...thinking, block_binding: { prefix_mismatch_behavior: probe.check } },
    },
  };
}

export type Verdict = { readonly asPredicted: boolean; readonly said: string };

/** Sets what came back against what the rule predicts, in words. */
export function verdictOf(probe: EditProbe, outcome: Outcome): Verdict {
  if (outcome.status !== 200) {
    const type = outcome.error?.type ?? "?";
    const message = outcome.error?.message ?? "no message";
    return { asPredicted: false, said: `refused, ${outcome.status} ${type}: ${message}` };
  }
  if (probe.check === "unset") {
    return { asPredicted: true, said: `accepted, stop ${outcome.stopReason ?? "not reported"}` };
  }
  const entries = outcome.transformations?.entries;
  if (entries === undefined) return { asPredicted: false, said: "accepted, and no list came back" };
  const read = entries.map((entry) => {
    const { type, path, reason } = isRecord(entry) ? entry : {};
    return { type: String(type), path: String(path), reason: String(reason) };
  });
  const dropped = read.filter(
    ({ type, reason }) => type === "thinking_dropped" && reason === "prefix_binding_mismatch",
  );
  const asPredicted =
    dropped.length === read.length &&
    dropped.length === probe.expects.dropped.length &&
    dropped.every(({ path }, at) => path === probe.expects.dropped[at]);
  const listed =
    read.length === 0
      ? "nothing dropped"
      : `listed ${read.map(({ type, path, reason }) => `${path} (${type}, ${reason})`).join(", ")}`;
  const predicted = probe.expects.dropped.join(", ") || "nothing";
  return {
    asPredicted,
    said: `accepted, ${listed}${asPredicted ? "" : `; the rule predicted ${predicted}`}`,
  };
}
