/**
 * O1's live check (ADR-0039, increment 4): the pure part. The run is the
 * program itself, in the terminal, in a scratch folder this plan describes:
 * three files with a number on their first line, and a profile on the
 * local endpoint. This reads the session's log as the harness saved it,
 * sums it up per agent (who answers it, its boss, its prompts, requests and
 * tokens, its calls and how each ended, when it worked, its last reply),
 * and sets what we hope of the run against it. `subagents-live.ts` writes
 * the folder and the summary; nothing here is billed.
 */

import type { AgentEvent, EventId } from "../src/core/agent-event.ts";
import { historyOf } from "../src/core/history.ts";

/** The files the subagents read, each with its number on its first line. */
export const FILES = {
  "notes-a.txt": "417\nThe first file of three.\n",
  "notes-b.txt": "92\nThe second file of three.\n",
  "notes-c.txt": "1388\nThe third file of three.\n",
} as const;

/** The profile the boss is to name: the local endpoint, its configured model, the default prompt. */
export const PROFILE = {
  description: "Reads files and reports what they say, on the local model.",
  prompt: "system-prompt",
  provider: "openai-compatible",
} as const;

export const PROMPT =
  "Using delegate with the profile local, have one subagent read notes-a.txt and notes-b.txt and " +
  "another read notes-c.txt, each reporting the number on its files' first line. Then ask the first " +
  "subagent, with message_subagent, which of its two numbers is larger. Finally tell me the three " +
  "numbers and that answer.";

/** One agent of the run, as its events tell it. */
export type AgentSummary = {
  readonly id: EventId;
  readonly provider?: string;
  readonly model?: string;
  readonly boss?: EventId;
  readonly profile?: string;
  readonly prompts: number;
  readonly requests: number;
  readonly failed: number;
  readonly tokens: {
    readonly input: number;
    readonly output: number;
    readonly read: number;
    readonly written: number;
  };
  /** Each call it made: its tool, its input cut short, and how it ended (not yet when it has no result). */
  readonly calls: readonly {
    readonly name: string;
    readonly input: string;
    /** The profile its whole input names, for a `delegate` call that names one. */
    readonly profile?: string;
    readonly ended: string;
  }[];
  /** When its first request began and its last reply ended, in the log's time. */
  readonly from?: number;
  readonly to?: number;
  /** Its last reply's text. */
  readonly reply?: string;
};

export function summaryOf(events: readonly AgentEvent[]): AgentSummary[] {
  const history = historyOf(events);
  const conversationOf = (call: EventId | undefined) =>
    call === undefined ? undefined : history.callsIn.get(call);
  const ended = new Map<EventId, string>();
  for (const message of history.messages) {
    for (const block of message.blocks) {
      if (block.type === "tool_result") ended.set(block.answers, block.ended);
    }
  }
  return [...history.conversations.keys()].map((id) => {
    const tokens = { input: 0, output: 0, read: 0, written: 0 };
    let requests = 0;
    let failed = 0;
    let from: number | undefined;
    let to: number | undefined;
    for (const event of events) {
      if (event.kind === "model_call_started" && conversationOf(event.id) === id) {
        requests += 1;
        from ??= event.time;
      }
      const own = conversationOf(event.parent) === id;
      if (own && (event.kind === "reply_completed" || event.kind === "reply_failed")) {
        to = event.time;
        if (event.kind === "reply_failed") failed += 1;
        else {
          tokens.input += event.usage.inputTokens ?? 0;
          tokens.output += event.usage.outputTokens ?? 0;
          tokens.read += event.usage.cacheReadTokens ?? 0;
          tokens.written += event.usage.cacheWriteTokens ?? 0;
        }
      }
    }
    const own = history.messages.filter((message) => message.conversation === id);
    const calls = own.flatMap((message) =>
      message.role === "assistant"
        ? message.blocks.flatMap((block) =>
            block.type === "tool_call"
              ? [
                  {
                    name: block.name,
                    input: block.input.slice(0, 160),
                    ...profileOf(block.input),
                    ended: ended.get(block.id) ?? "not yet",
                  },
                ]
              : [],
          )
        : [],
    );
    const last = own.findLast((message) => message.role === "assistant");
    const reply =
      last?.role === "assistant"
        ? last.blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
        : undefined;
    const answerer = history.answeredBy.get(id);
    const boss = history.bosses.get(id);
    const profile = history.agents.get(id)?.name;
    return {
      id,
      ...(answerer === undefined ? {} : { provider: answerer.provider, model: answerer.model }),
      ...(boss === undefined ? {} : { boss }),
      ...(profile === undefined ? {} : { profile }),
      prompts: own.filter((message) => message.role === "user").length,
      requests,
      failed,
      tokens,
      calls,
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
      ...(reply === undefined ? {} : { reply }),
    };
  });
}

/** The profile a call's whole input names, read before the input is cut short for the summary. */
function profileOf(input: string): { readonly profile?: string } {
  try {
    const { profile } = JSON.parse(input) as { readonly profile?: unknown };
    return typeof profile === "string" ? { profile } : {};
  } catch {
    return {};
  }
}

/** One hope, and whether the run kept it. */
export type Check = { readonly expects: string; readonly held: boolean };

/** What we hope of the run, set against its summary: the boss is the first agent with no boss. */
export function checksOf(agents: readonly AgentSummary[]): Check[] {
  const boss = agents.find((agent) => agent.boss === undefined);
  const subagents = agents.filter((agent) => boss !== undefined && agent.boss === boss.id);
  const named = (name: string) => boss?.calls.filter((call) => call.name === name) ?? [];
  const [one, two] = subagents;
  const again = subagents.find((agent) => agent.prompts > 1);
  const said = boss?.reply ?? "";
  return [
    {
      expects: "the boss called delegate twice, naming the profile local",
      held:
        named("delegate").length === 2 &&
        named("delegate").every(({ profile }) => profile === "local"),
    },
    {
      expects: "it spoke to a subagent again with message_subagent, and had its reply",
      held: named("message_subagent").some(({ ended }) => ended === "done"),
    },
    {
      expects: "both subagents ran on the local endpoint",
      held:
        subagents.length === 2 &&
        subagents.every(({ provider }) => provider === "openai-compatible"),
    },
    {
      expects: "each subagent read a file with read_file",
      held:
        subagents.length > 0 &&
        subagents.every(({ calls }) =>
          calls.some(({ name, ended }) => name === "read_file" && ended === "done"),
        ),
    },
    {
      expects: "the two subagents worked at the same time",
      held:
        one?.from !== undefined &&
        one.to !== undefined &&
        two?.from !== undefined &&
        two.to !== undefined &&
        one.from < two.to &&
        two.from < one.to,
    },
    {
      expects: "the subagent spoken to again answered 417",
      held: again?.reply?.includes("417") ?? false,
    },
    {
      expects: "the boss's answer holds 417, 92 and 1388",
      held: ["417", "92", "1388"].every((number) => said.includes(number)),
    },
  ];
}

/** What the agents on Anthropic cost, at Opus 5.5's prices of 2026-11-18; the local endpoint costs nothing. */
export function dollarsOf(agents: readonly AgentSummary[]): number {
  return agents
    .filter(({ provider }) => provider === "anthropic")
    .reduce(
      (sum, { tokens }) =>
        sum +
        (tokens.input * 4 + tokens.read * 0.2 + tokens.written * 5 + tokens.output * 20) /
          1_000_000,
      0,
    );
}
