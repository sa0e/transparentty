/**
 * The Usage panel's session half (ADR-0056): what the session and each of
 * its agents cost at list prices, as estimates. Pure: the counts and the
 * prices come from core's totals fold, the drawing is the panel's.
 */

import {
  LIMIT_KINDS,
  type Limit,
  type LimitKind,
  type RateLimitState,
  type RateLimits,
  rateLimitsOf,
} from "../../src/core/rate-limits.ts";
import {
  type CallKind,
  type CallPricing,
  type CostTotals,
  costsOf,
  lastCostOf,
  type TotalsState,
} from "../../src/core/totals.ts";
import type { ConversationRow } from "./conversations.ts";

/** The calls the harness makes of its own accord: rationing, summaries and relief. */
const OWN_WORK: readonly CallKind[] = ["ration", "summary", "relief"];

/** The parts a cost is drawn in, in the bar's order. */
export const PARTS = ["input", "cacheWrite", "cacheRead", "output"] as const;
export type Part = (typeof PARTS)[number];

export type SessionSpend = {
  /** Every call of the session. */
  readonly spent: CostTotals;
  /** Of them, the harness's own work. */
  readonly ownWork: CostTotals;
  /** The days the prices in use were read, each once, oldest first. */
  readonly asOf: readonly string[];
};

export type AgentSpend = {
  readonly agent: ConversationRow;
  /** Every call made for it, its side work included. */
  readonly costs: CostTotals;
  /** Its newest counted call of its own; `undefined` before one. */
  readonly last: CallPricing | undefined;
};

export function sessionSpendOf(totals: TotalsState): SessionSpend {
  const days = new Set([...totals.tables.values()].map(({ asOf }) => asOf));
  return {
    spent: costsOf(totals),
    ownWork: costsOf(totals, undefined, OWN_WORK),
    asOf: [...days].sort(),
  };
}

/** A row for each agent, in the order given (the Session panel's). */
export function agentSpendsOf(
  agents: readonly ConversationRow[],
  totals: TotalsState,
): readonly AgentSpend[] {
  return agents.map((agent) => ({
    agent,
    costs: costsOf(totals, agent.id),
    last: lastCostOf(totals, agent.id),
  }));
}

/** Each part's share of what was priced, for the bar; none when nothing was. */
export function sharesOf(costs: CostTotals): ReadonlyArray<readonly [Part, number]> {
  if (costs.priced === 0 || costs.total <= 0) return [];
  return PARTS.map((part) => [part, costs[part] / costs.total] as const);
}

/** Whether any call of these was made: priced, free, or not. */
export function anyCalls({ priced, free, unpriced, uncounted }: CostTotals): boolean {
  return priced + free + unpriced + uncounted > 0;
}

/**
 * The Console's Billing page, where the credit balance is, which no API
 * gives (ADR-0056). A guess: Anthropic's documentation links the Console's
 * other pages at this host but not this one; the live check confirms it.
 */
export const BILLING_ADDRESS = "https://platform.claude.com/settings/billing";

/**
 * When the tier's monthly spend cap resets after `now`: 00:00 UTC on the
 * first of the next month, as Anthropic's rate-limit page gives the rule.
 */
export function capResetOf(now: number): number {
  const at = new Date(now);
  return Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1);
}

/** The providers set up besides Anthropic, whose account the panel cannot read, in the run's order. */
export function otherProvidersOf(providers: readonly { readonly name: string }[]): string[] {
  return providers.map(({ name }) => name).filter((name) => name !== "anthropic");
}

/** A model's rate-limit card: its newest limits, the tightest of them, and the share of that one left. */
export type LimitCard = {
  readonly limits: RateLimits;
  readonly tightest: { readonly kind: LimitKind; readonly limit: Limit } | undefined;
  /** Of the tightest limit, the share left, from 0 to 1. */
  readonly free: number;
};

/** A card for each model the responses gave limits for, the newest first. */
export function limitCardsOf(state: RateLimitState): readonly LimitCard[] {
  return rateLimitsOf(state).map((limits) => {
    let tightest: LimitCard["tightest"];
    let free = 1;
    for (const kind of LIMIT_KINDS) {
      const limit = limits.limits[kind];
      if (limit === undefined || limit.limit <= 0) continue;
      const share = Math.max(0, Math.min(1, limit.remaining / limit.limit));
      if (tightest === undefined || share < free) {
        tightest = { kind, limit };
        free = share;
      }
    }
    return { limits, tightest, free };
  });
}
