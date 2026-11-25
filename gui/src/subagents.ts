/**
 * A boss's subagents as its Agent panel shows them (ADR-0039): for each, its
 * task, what it runs as, what it is doing, and its work as short lines for
 * the box on its `delegate` card. Read from core's history and the calls
 * fold; like the other view models it holds no display text.
 */

import type { EventId } from "../../src/core/agent-event.ts";
import type { History } from "../../src/core/history.ts";
import type { AgentStatus } from "./agent-status.ts";
import type { CallsView } from "./calls.ts";
import { type ToolState, toolStatesOf } from "./conversation.ts";
import { firstPromptsOf } from "./conversations.ts";

/** One line of a subagent's work: what it wrote, or a call it made, with its path or command and how it stands. */
export type WorkLine = (
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "call";
      readonly name: string;
      readonly what?: string;
      readonly state?: ToolState["state"];
    }
) & {
  /** The prompt it answers, so a call's card shows the work of its own prompt only. */
  readonly prompt?: EventId;
};

export type SubagentView = {
  readonly id: EventId;
  /** Its first prompt: the task its boss gave it. */
  readonly task?: string;
  /** Each of its prompts' text, by id: what each call of its boss told it. */
  readonly prompts: ReadonlyMap<EventId, string>;
  /** The profile it runs as, when it was started as one. */
  readonly profile?: string;
  readonly model?: string;
  readonly status: AgentStatus;
  readonly lines: readonly WorkLine[];
  /** Set once the user closed it for good, so it can no longer be opened. */
  readonly closed?: true;
};

export const NO_SUBAGENTS: ReadonlyMap<EventId, SubagentView> = new Map();

/**
 * The subagents `boss` started, by id; `statusOf` says what each is doing,
 * and `promptOfCall` which prompt each model call answers.
 */
export function subagentsOf(
  history: History,
  calls: CallsView,
  boss: EventId,
  statusOf: (subagent: EventId) => AgentStatus,
  promptOfCall: ReadonlyMap<EventId, EventId> = new Map(),
): ReadonlyMap<EventId, SubagentView> {
  const own = [...history.bosses].filter(([, of]) => of === boss).map(([id]) => id);
  if (own.length === 0) return NO_SUBAGENTS;
  const tasks = firstPromptsOf(history);
  const states = toolStatesOf(history);
  const views = new Map<EventId, SubagentView>();
  for (const id of own) {
    const lines: WorkLine[] = [];
    const prompts = new Map<EventId, string>();
    for (const message of history.messages) {
      if (message.role === "user" && message.conversation === id) {
        const [block] = message.blocks;
        if (block?.type === "text") prompts.set(message.id, block.text);
      }
      if (message.role !== "assistant" || message.conversation !== id) continue;
      const answers = message.call === undefined ? undefined : promptOfCall.get(message.call);
      const prompt = answers === undefined ? {} : { prompt: answers };
      for (const block of message.blocks) {
        if (block.type === "text" && block.text.trim() !== "") {
          lines.push({ kind: "text", text: block.text.trim(), ...prompt });
        }
        if (block.type !== "tool_call") continue;
        const target = calls.byItem.get(block.id)?.target;
        const state = states.get(block.id)?.state;
        lines.push({
          kind: "call",
          name: block.name,
          ...(target === undefined
            ? {}
            : { what: "path" in target ? target.path : target.command }),
          ...(state === undefined ? {} : { state }),
          ...prompt,
        });
      }
    }
    const task = tasks.get(id);
    const profile = history.agents.get(id)?.name;
    const model = history.answeredBy.get(id)?.model;
    views.set(id, {
      id,
      ...(task === undefined ? {} : { task }),
      ...(profile === undefined ? {} : { profile }),
      ...(model === undefined ? {} : { model }),
      status: statusOf(id),
      prompts,
      lines,
      ...(history.closed.has(id) ? { closed: true } : {}),
    });
  }
  return views;
}
