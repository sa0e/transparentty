/**
 * The agent's working plan, for the strip above its prompt box and its
 * `update_plan` cards (ADR-0043, decision 8), read from core's history of
 * the conversation shown. The plan is the input of the newest call of the
 * tool whose result is done; a refused call changes nothing. Each such call
 * has what it changed against the plan before. Like the other view models it
 * holds no display text.
 */

import type { EventId } from "../../src/core/agent-event.ts";
import type { History } from "../../src/core/history.ts";
import { PLAN_STATES, PLAN_TOOL, type PlanItem, type PlanState } from "../../src/core/plan.ts";

/** An item one call changed: new to the plan, in a new state, or left out (`removed`). */
export type PlanChange = {
  readonly text: string;
  readonly state: PlanState | "removed";
  readonly added: boolean;
};

/** One call's plan, and what it changed; `first` when no plan came before it, so every item is new. */
export type PlanCall = {
  readonly items: readonly PlanItem[];
  readonly changes: readonly PlanChange[];
  readonly first: boolean;
};

export type Plans = {
  /**
   * The newest plan and its call, and whether the user sent a prompt after
   * it; nothing before the first call that was done.
   */
  readonly newest?: {
    readonly call: EventId;
    readonly items: readonly PlanItem[];
    readonly prompted: boolean;
  };
  /** Each call of the tool whose result is done, by its id. */
  readonly calls: ReadonlyMap<EventId, PlanCall>;
};

/** The plans of a conversation's line (core's `lineOf`), in the order its calls were made. */
export function plansOf(line: History): Plans {
  const done = new Set<EventId>();
  for (const message of line.messages) {
    for (const block of message.blocks) {
      if (block.type === "tool_result" && block.ended === "done") done.add(block.answers);
    }
  }
  const calls = new Map<EventId, PlanCall>();
  let newest: Plans["newest"];
  for (const message of line.messages) {
    // A prompt of the user's, not a message the harness added, after the newest plan.
    if (message.role === "user" && message.source !== "harness" && newest !== undefined) {
      newest = { ...newest, prompted: true };
    }
    if (message.role !== "assistant") continue;
    for (const block of message.blocks) {
      if (block.type !== "tool_call" || block.name !== PLAN_TOOL || !done.has(block.id)) continue;
      const items = planFrom(block.input);
      if (items === undefined) continue;
      const before = newest?.items;
      calls.set(block.id, { items, changes: changesOf(before ?? [], items), first: !before });
      newest = { call: block.id, items, prompted: false };
    }
  }
  return newest === undefined ? { calls } : { newest, calls };
}

/**
 * The plan the strip above the prompt box shows (ADR-0043): the newest,
 * unless it is empty, or finished with a prompt of the user's sent since,
 * which ends it until the model sends a plan again (the owner's choice).
 */
export function stripPlan(plans: Plans): readonly PlanItem[] | undefined {
  const { items, prompted } = plans.newest ?? { items: [], prompted: false };
  if (items.length === 0 || (prompted && finished(items))) return undefined;
  return items;
}

/** Whether nothing is left to do: every item done or dropped. */
export function finished(items: readonly PlanItem[]): boolean {
  return items.every(({ state }) => state === "done" || state === "dropped");
}

/** The items `after` has that `before` did not, or in another state, then the ones it left out. */
function changesOf(before: readonly PlanItem[], after: readonly PlanItem[]): PlanChange[] {
  const was = new Map(before.map(({ text, state }) => [text, state]));
  const now = new Set(after.map(({ text }) => text));
  return [
    ...after.flatMap(({ text, state }) =>
      was.get(text) === state ? [] : [{ text, state, added: !was.has(text) }],
    ),
    ...before.flatMap(({ text }) =>
      now.has(text) ? [] : [{ text, state: "removed" as const, added: false }],
    ),
  ];
}

/** A plan read from a call's input as it was recorded; nothing when the input holds none. */
function planFrom(input: string): readonly PlanItem[] | undefined {
  try {
    const value: unknown = JSON.parse(input);
    if (typeof value !== "object" || value === null || !("items" in value)) return undefined;
    const { items } = value;
    if (!Array.isArray(items) || !items.every(isItem)) return undefined;
    return items.map(({ text, state }) => ({ text, state }));
  } catch {
    return undefined;
  }
}

function isItem(value: unknown): value is PlanItem {
  if (typeof value !== "object" || value === null) return false;
  const { text, state } = value as Record<string, unknown>;
  return typeof text === "string" && PLAN_STATES.some((known) => known === state);
}
