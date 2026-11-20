/**
 * The Usage panel's rows (ADR-0036): for each agent, what its calls were
 * counted for, what its newest request held against its model's limit, and
 * what rationing and summaries did for it; and the session's sums. Pure: the
 * counts come from core's folds, the drawing is the panel's.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import { listedModel, type ModelLists } from "../../src/core/models.ts";
import { contextOf, type TokenTotals, type TotalsState, totalsOf } from "../../src/core/totals.ts";
import type { ConversationRow } from "./conversations.ts";

/** How many tool results were rationed, and summaries accepted, in each conversation, by its id. */
export type SideWork = {
  readonly rationed: ReadonlyMap<EventId, number>;
  readonly summarized: ReadonlyMap<EventId, number>;
  /** Each conversation's summaries put in place by relief (ADR-0044). */
  readonly relieved: ReadonlyMap<EventId, number>;
  /** Each relief asked for, by its `relief_started` id: the conversation it is for. */
  readonly relieving: ReadonlyMap<EventId, EventId>;
};

export const NO_SIDE_WORK: SideWork = {
  rationed: new Map(),
  summarized: new Map(),
  relieved: new Map(),
  relieving: new Map(),
};

/** A rationed result is an edit a rationing call wrote; a summary counts once accepted. Both hang under their conversation. */
export function applySideWorkEvent(work: SideWork, event: AgentEvent): SideWork {
  const { parent } = event;
  if (parent === undefined) return work;
  // Relief hangs under a turn's prompt and names its conversation; its summary counts once in place.
  if (event.kind === "relief_started") {
    return { ...work, relieving: new Map(work.relieving).set(event.id, event.conversation) };
  }
  if (event.kind === "relief_applied") {
    const conversation = work.relieving.get(parent);
    return conversation === undefined
      ? work
      : { ...work, relieved: bumped(work.relieved, conversation) };
  }
  if (event.kind === "context_item_edited" && event.ration !== undefined) {
    return { ...work, rationed: bumped(work.rationed, parent) };
  }
  if (event.kind === "summary_accepted") {
    return { ...work, summarized: bumped(work.summarized, parent) };
  }
  return work;
}

/** The counts of an agent, or of the session. */
export type UsageCounts = {
  /** Every call made for it. */
  readonly totals: TokenTotals;
  /** The part of `totals` spent on rationing and summarizing calls. */
  readonly side: TokenTotals;
  readonly rationed: number;
  readonly summarized: number;
  readonly relieved: number;
};

export type UsageRow = UsageCounts & {
  readonly agent: ConversationRow;
  /** What its newest counted request held, in tokens; `undefined` before one. */
  readonly held: number | undefined;
  /** Its model's input limit, when its provider's newest list gives one. */
  readonly limit: number | undefined;
  /** The most its model itself takes, when a server loaded it with less (ADR-0044). */
  readonly native: number | undefined;
};

/** Past this share of its limit a context is drawn in the waiting colour. */
export const NEAR_FULL = 0.8;

/** A row for each agent, in the order given (the Session panel's). */
export function usageRowsOf(
  agents: readonly ConversationRow[],
  totals: TotalsState,
  lists: ModelLists,
  work: SideWork,
): readonly UsageRow[] {
  return agents.map((agent) => {
    const { answerer } = agent;
    const listed =
      answerer === undefined ? undefined : listedModel(lists, answerer.provider, answerer.model);
    return {
      agent,
      ...countsOf(totals, work, agent.id),
      held: contextOf(totals, agent.id),
      limit: listed?.inputLimit,
      native: listed?.nativeLimit,
    };
  });
}

/** The session's sums, for the last row. */
export function sessionUsageOf(totals: TotalsState, work: SideWork): UsageCounts {
  return countsOf(totals, work, undefined);
}

function countsOf(
  totals: TotalsState,
  work: SideWork,
  conversation: EventId | undefined,
): UsageCounts {
  const countIn = (counts: ReadonlyMap<EventId, number>): number =>
    conversation === undefined
      ? [...counts.values()].reduce((sum, count) => sum + count, 0)
      : (counts.get(conversation) ?? 0);
  return {
    totals: totalsOf(totals, conversation),
    side: totalsOf(totals, conversation, ["ration", "summary", "relief"]),
    rationed: countIn(work.rationed),
    summarized: countIn(work.summarized),
    relieved: countIn(work.relieved),
  };
}

function bumped(counts: ReadonlyMap<EventId, number>, key: EventId): ReadonlyMap<EventId, number> {
  return new Map(counts).set(key, (counts.get(key) ?? 0) + 1);
}
