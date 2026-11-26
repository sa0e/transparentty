/**
 * What each agent is doing now, for its line in the Session panel: read from
 * the activity of its own model calls, its tool calls, the reply it is
 * writing, and its rationing and summary calls. One state per agent, the
 * most urgent first: waiting for you, stopping, waiting to try again, waiting
 * for its subagents, running a tool, writing a reply, rationing or
 * summarizing, then idle with how its last reply ended. Like the other view models it is read from the log alone
 * and holds no display text.
 */

import type { AgentEvent, ErrorDescription, EventId } from "../../src/core/agent-event.ts";
import type { AssistantMessage, History } from "../../src/core/history.ts";
import { type Activity, activityOf, statusOf } from "./activity.ts";
import type { CallRow } from "./call-feed.ts";
import { inConversation } from "./conversations.ts";

/** How the agent's last reply ended, when it is idle. */
export type LastReply =
  /** Its last text, empty when it wrote none; `asked` when it ended asking for tools. */
  | { readonly outcome: "completed"; readonly text: string; readonly asked: boolean }
  | { readonly outcome: "failed"; readonly error: ErrorDescription }
  | { readonly outcome: "cancelled" };

export type AgentStatus =
  /** A call waits for the user's answer; `more` counts the others that wait. */
  | { readonly kind: "waiting"; readonly call: CallRow; readonly more: number }
  | { readonly kind: "stopping" }
  | { readonly kind: "retrying" }
  /** A tool runs; `more` counts the others running beside it. */
  | { readonly kind: "running"; readonly call: CallRow; readonly more: number }
  /** Every call that runs started a subagent, and waits for it (ADR-0039). */
  | { readonly kind: "delegating"; readonly subagents: number }
  /** A reply is awaited or written: the kind of its newest block, `none` before the first. */
  | {
      readonly kind: "writing";
      readonly block: "none" | "reasoning" | "text" | "call";
      readonly tool?: string;
    }
  | { readonly kind: "rationing" }
  | { readonly kind: "summarizing" }
  /** Nothing goes on: how its last reply ended, if it has one. */
  | { readonly kind: "idle"; readonly last?: LastReply };

type SideCall = { readonly kind: "rationing" | "summarizing"; readonly conversation?: EventId };

/**
 * The rationing and summary calls still going, by their start. The activity
 * does not count them: they are not the turn's own model calls.
 */
export type SideCalls = {
  readonly open: ReadonlyMap<EventId, SideCall>;
  /** Each prompt's conversation, where a rationing call's prompt is looked up. */
  readonly conversationOf: ReadonlyMap<EventId, EventId>;
};

export const NO_SIDE_CALLS: SideCalls = { open: new Map(), conversationOf: new Map() };

export function applySideCallsEvent(side: SideCalls, event: AgentEvent): SideCalls {
  const { parent } = event;
  switch (event.kind) {
    case "prompt_submitted":
      return parent === undefined
        ? side
        : { ...side, conversationOf: new Map(side.conversationOf).set(event.id, parent) };
    case "ration_started":
    case "summary_started": {
      const kind: SideCall["kind"] = event.kind === "ration_started" ? "rationing" : "summarizing";
      // A rationing call hangs under its turn's prompt, a summary under its conversation.
      const conversation =
        parent === undefined || kind === "summarizing" ? parent : side.conversationOf.get(parent);
      const call: SideCall = conversation === undefined ? { kind } : { kind, conversation };
      return { ...side, open: new Map(side.open).set(event.id, call) };
    }
    case "relief_started": {
      // Relief's summary is written for the conversation it names (ADR-0044).
      const call: SideCall = { kind: "summarizing", conversation: event.conversation };
      return { ...side, open: new Map(side.open).set(event.id, call) };
    }
    case "ration_finished":
    case "ration_failed":
    case "summary_proposed":
    case "summary_failed":
    case "relief_applied":
    case "relief_failed": {
      if (parent === undefined || !side.open.has(parent)) return side;
      const open = new Map(side.open);
      open.delete(parent);
      return { ...side, open };
    }
    case "session_started":
      // A call of an earlier run cannot still be going once the session is opened again.
      return side.open.size === 0 ? side : { ...side, open: new Map() };
    default:
      return side;
  }
}

/** The status of the agent whose conversation is `conversation`; `rows` are the Calls panel's. */
export function agentStatusOf(
  conversation: EventId,
  history: History,
  activity: Activity,
  rows: readonly CallRow[],
  side: SideCalls,
): AgentStatus {
  const own = activityOf(activity, inConversation(history, conversation));
  const status = statusOf(own);
  if (status === "stopping" || status === "retrying") return { kind: status };
  if (status === "waiting" || status === "working") {
    const calls = rows.filter((row) => row.conversation === conversation);
    const running = calls.filter((row) => row.end === "running");
    const waiting = calls.some((row) => row.end === "waiting");
    if (!waiting && running.length > 0 && running.every((row) => row.subagent !== undefined)) {
      return { kind: "delegating", subagents: running.length };
    }
    for (const kind of ["waiting", "running"] as const) {
      const [call, ...others] = calls.filter((row) => row.end === kind);
      if (call !== undefined) return { kind, call, more: others.length };
    }
    const drafts = [...own.open].flatMap((call) => history.open.get(call)?.draft ?? []);
    const draft = drafts.at(-1);
    if (draft !== undefined && draft.blocks.size > 0) {
      const block = draft.blocks.get(Math.max(...draft.blocks.keys()));
      if (block?.type === "thinking") return { kind: "writing", block: "reasoning" };
      if (block?.type === "tool_call") return { kind: "writing", block: "call", tool: block.name };
      return { kind: "writing", block: "text" };
    }
    // A reply that asked for tools has ended; the next of its calls is about to run.
    const next = calls.find((row) => row.end === "pending");
    return next === undefined
      ? { kind: "writing", block: "none" }
      : { kind: "writing", block: "call", tool: next.name };
  }
  for (const call of side.open.values()) {
    if (call.conversation === conversation) return { kind: call.kind };
  }
  const last = history.messages.findLast(
    (message): message is AssistantMessage =>
      message.role === "assistant" && message.conversation === conversation,
  );
  const ended = last === undefined ? undefined : lastReplyOf(last);
  return ended === undefined ? { kind: "idle" } : { kind: "idle", last: ended };
}

/**
 * Whether an agent has a row in the Session panel and the Monitor (ADR-0059):
 * an agent always, and a subagent while it works, while a call of its boss
 * waits on it, or while it is the one `shown`. A subagent that is done leaves
 * them; its boss's card still opens it, and a new prompt brings it back.
 */
export function listedAgent(
  conversation: EventId,
  history: History,
  activity: Activity,
  rows: readonly CallRow[],
  side: SideCalls,
  shown: EventId | undefined,
): boolean {
  if (!history.bosses.has(conversation) || conversation === shown) return true;
  if (rows.some((row) => row.subagent === conversation && row.end === "running")) return true;
  return agentStatusOf(conversation, history, activity, rows, side).kind !== "idle";
}

function lastReplyOf({ blocks, outcome }: AssistantMessage): LastReply | undefined {
  switch (outcome.status) {
    case "failed":
      return { outcome: "failed", error: outcome.error };
    case "cancelled":
      return { outcome: "cancelled" };
    case "completed": {
      const text = blocks.findLast((block) => block.type === "text");
      return {
        outcome: "completed",
        text: text?.type === "text" ? text.text : "",
        asked: outcome.stop === "tool",
      };
    }
    default:
      return undefined;
  }
}
