/**
 * What core knows of sessions (ADR-0027, ADR-0028): what a saved session's
 * events say about it, for the page's list, and how a session opened again
 * closes what its last run left open. Pure: the files are an adapter's.
 */

import type { AgentEvent, EventId } from "./agent-event.ts";
import type { EventLog } from "./event-log.ts";
import { historyOf } from "./history.ts";

/** One saved session as the page lists it. */
export type SessionSummary = {
  readonly session: string;
  /** Its first prompt, cut short; empty when it has none. */
  readonly title: string;
  readonly conversations: number;
  readonly prompts: number;
  /** When its first and its last event were recorded, in milliseconds since 1970. */
  readonly started: number;
  readonly lastUsed: number;
  /** The size of its file. */
  readonly bytes: number;
  /** Whether it is the session this run has open. */
  readonly open: boolean;
  /** Its file cannot be read back: a line in its middle is not an event. */
  readonly unreadable?: true;
  /** The folder it works in, as its log last recorded it with its tools (ADR-0034). */
  readonly folder?: string;
  /** It is a chat, with no folder (ADR-0053). */
  readonly chat?: true;
};

/** The longest title a session is given; its first prompt is cut there. */
export const TITLE_CHARS = 80;

/** What a session's events say about it: everything a summary holds but its name, size and whether it is open. */
export function summaryOf(
  events: readonly AgentEvent[],
): Pick<
  SessionSummary,
  "title" | "conversations" | "prompts" | "started" | "lastUsed" | "folder" | "chat"
> {
  let title = "";
  let conversations = 0;
  let prompts = 0;
  let folder: string | undefined;
  let chat = false;
  for (const event of events) {
    if (event.kind === "tools_available") folder = event.folder;
    if (event.kind === "chat_opened") chat = true;
    if (event.kind === "conversation_started") conversations += 1;
    if (event.kind !== "prompt_submitted") continue;
    prompts += 1;
    if (title === "") title = titleOf(event.text);
  }
  return {
    title,
    conversations,
    prompts,
    started: events[0]?.time ?? 0,
    lastUsed: events.at(-1)?.time ?? 0,
    ...(folder === undefined ? {} : { folder }),
    ...(chat ? { chat: true as const } : {}),
  };
}

/**
 * Ends what the last run of a session left open when it stopped mid-turn,
 * with the events a stop records (the owner's choice, ADR-0028), so that no
 * view shows it as still going: a reply arriving is cancelled, a tool run
 * going ends cancelled, and a call that waited for an answer, or never ran,
 * is skipped as `program_stopped`, which tells the model the program
 * stopped, not the user. Returns how many events it appended.
 */
export function closeUnfinished(log: EventLog): number {
  const events = log.since();
  const before = events.length;
  const ended = new Set<EventId>();
  const finishedRuns = new Set<EventId>();
  const settledItems = new Set<EventId>();
  const promptOf = new Map<EventId, EventId>();
  for (const event of events) {
    if (event.parent === undefined) continue;
    switch (event.kind) {
      case "model_call_started":
        promptOf.set(event.id, event.parent);
        break;
      case "reply_completed":
      case "reply_failed":
      case "reply_cancelled":
        ended.add(event.parent);
        break;
      case "tool_run_finished":
        finishedRuns.add(event.parent);
        break;
      case "tool_run_started":
      case "tool_run_skipped":
        settledItems.add(event.item);
        break;
      default:
        break;
    }
  }
  const roundsOf = (call: EventId): number => {
    const prompt = promptOf.get(call);
    return [...promptOf.values()].filter((each) => each === prompt).length;
  };
  for (const event of events) {
    if (event.kind === "model_call_started" && !ended.has(event.id)) {
      const prompt = promptOf.get(event.id);
      if (prompt === undefined) continue;
      const stop = log.append({ kind: "cancel_requested", source: "session_opened" }, prompt);
      log.append({ kind: "reply_cancelled", by: stop.id }, event.id);
    }
    if (event.kind === "tool_run_started" && !finishedRuns.has(event.id)) {
      log.append({ kind: "tool_run_finished", outcome: { kind: "cancelled" } }, event.id);
    }
  }
  // Every call of a reply that asked for tools, and has no run, skip or ask answered by now, is skipped.
  const history = historyOf(log.since());
  for (const message of history.messages) {
    if (message.role !== "assistant" || message.outcome.status !== "completed") continue;
    if (message.outcome.stop !== "tool" || message.call === undefined) continue;
    for (const block of message.blocks) {
      if (block.type !== "tool_call" || settledItems.has(block.id)) continue;
      log.append(
        {
          kind: "tool_run_skipped",
          item: block.id,
          name: block.name,
          reason: "program_stopped",
          rounds: roundsOf(message.call),
        },
        message.call,
      );
    }
  }
  return log.since().length - before;
}

/** A session's title made from its first prompt: on one line, cut at `TITLE_CHARS`. */
export function titleOf(prompt: string): string {
  const text = prompt.replace(/\s+/g, " ").trim();
  return text.length <= TITLE_CHARS ? text : `${text.slice(0, TITLE_CHARS - 1)}…`;
}
