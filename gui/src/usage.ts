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
};

export const NO_SIDE_WORK: SideWork = { rationed: new Map(), summarized: new Map() };

/** A rationed result is an edit a rationing call wrote; a summary counts once accepted. Both hang under their conversation. */
export function applySideWorkEvent(work: SideWork, event: AgentEvent): SideWork {
  const { parent } = event;
  if (parent === undefined) return work;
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
    side: totalsOf(totals, conversation, ["ration", "summary"]),
    rationed: countIn(work.rationed),
    summarized: countIn(work.summarized),
  };
}

function bumped(counts: ReadonlyMap<EventId, number>, key: EventId): ReadonlyMap<EventId, number> {
  return new Map(counts).set(key, (counts.get(key) ?? 0) + 1);
}
