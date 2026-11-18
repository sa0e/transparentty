/**
 * The Calls panel's rows: every tool call any agent in the session asked
 * for, one row each, newest first. Read from core's history and the calls
 * fold, so a row cannot disagree with the call's card in the Agent panel.
 * Like the other view models it holds no display text.
 */

import type { EventId } from "../../src/core/agent-event.ts";
import type { History } from "../../src/core/history.ts";
import type { CallsView, Decision } from "./calls.ts";
import { type ToolState, toolStatesOf } from "./conversation.ts";
import { firstPromptsOf } from "./conversations.ts";

/** How a call stands: as its result says, running, waiting for an answer, or not taken up yet. */
export type CallEnd = ToolState["state"] | "waiting" | "pending";

export type CallRow = {
  /** The id of the call's block in its reply. */
  readonly item: EventId;
  /** The conversation whose reply asked; `undefined` in a log made before conversations. */
  readonly conversation: EventId | undefined;
  /** The agent that conversation was started as, by name (ADR-0030). */
  readonly agent?: string;
  /** That conversation's first prompt, which names it when no profile does. */
  readonly prompt?: string;
  readonly name: string;
  /** Its path or its command, for a tool that names one, or else its input. */
  readonly what: string;
  /** Its whole input, on one line. */
  readonly input: string;
  /** The diff of what its run wrote. */
  readonly diff?: string;
  readonly decision?: Decision;
  /** Whether it was asked about: one that was, and has no decision, was stopped before an answer. */
  readonly asked: boolean;
  /** The rule Always allow made from its ask. */
  readonly made?: string;
  readonly end: CallEnd;
  /** When the agent took it up: asked about it, started it, or skipped it. */
  readonly at?: number;
  /** How long its run took, once it ended, in milliseconds. */
  readonly took?: number;
  /** The subagent its run started (ADR-0039). */
  readonly subagent?: EventId;
};

export function callRowsOf(history: History, calls: CallsView): readonly CallRow[] {
  const states = toolStatesOf(history);
  const firstPrompts = firstPromptsOf(history);
  // Each prompt's text, by id, for a call that gave a subagent one (ADR-0039).
  const promptTexts = new Map(
    history.messages.flatMap((message) => {
      const [block] = message.role === "user" ? message.blocks : [];
      return block?.type === "text" ? [[message.id, block.text] as const] : [];
    }),
  );
  const rows: CallRow[] = [];
  for (const message of history.messages) {
    if (message.role !== "assistant") continue;
    const { conversation } = message;
    const agent = conversation === undefined ? undefined : history.agents.get(conversation)?.name;
    const prompt = conversation === undefined ? undefined : firstPrompts.get(conversation);
    for (const block of message.blocks) {
      if (block.type !== "tool_call") continue;
      const call = calls.byItem.get(block.id) ?? {};
      const { target, change, decision, made, askedAt, startedAt, endedAt } = call;
      const at = askedAt ?? startedAt ?? endedAt;
      const input = block.input.replace(/\s+/g, " ").trim();
      // A question's call is named by its first question, once it is put (ADR-0038).
      const asking = call.question?.questions[0]?.question;
      // A call that started or spoke to a subagent is named by the prompt it gave it (ADR-0039).
      const tasked =
        call.subagentPrompt === undefined ? undefined : promptTexts.get(call.subagentPrompt);
      const what =
        target === undefined
          ? (asking ?? tasked ?? input)
          : "path" in target
            ? target.path
            : target.command;
      rows.push({
        item: block.id,
        conversation,
        ...(agent === undefined ? {} : { agent }),
        ...(prompt === undefined ? {} : { prompt }),
        name: block.name,
        what,
        input,
        ...(change === undefined ? {} : { diff: change.diff }),
        ...(decision === undefined ? {} : { decision }),
        asked: call.ask !== undefined,
        ...(made === undefined ? {} : { made }),
        end:
          call.question?.open === true
            ? "waiting"
            : (states.get(block.id)?.state ?? (call.ask?.open === true ? "waiting" : "pending")),
        ...(at === undefined ? {} : { at }),
        ...(startedAt === undefined || endedAt === undefined ? {} : { took: endedAt - startedAt }),
        ...(call.subagent === undefined ? {} : { subagent: call.subagent }),
      });
    }
  }
  return rows.reverse();
}
