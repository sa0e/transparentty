/**
 * Token totals (ADR-0031, decision 3): what a conversation, or the whole
 * session, was counted for. They are summed from the counts each provider
 * reported as its reply arrived, so a reply that was stopped or failed after
 * its first count is counted too. Beside them, what those calls cost at list
 * prices (ADR-0056): each call is priced by its provider's table as it stood
 * when the call started, for the model that answered. Pure: a fold the
 * terminal and the page share.
 */

import type { AgentEvent, EventId } from "./agent-event.ts";
import { type CallCost, costOf, type PriceTable, priceOf } from "./cost.ts";
import { mergeUsage, type UsageUpdate } from "./usage.ts";

export type TokenTotals = {
  /** Model calls made. */
  readonly requests: number;
  /** Of them, those whose provider counted nothing. */
  readonly uncounted: number;
  /** Input sent at the full price: neither read from the cache nor written to it. */
  readonly sent: number;
  /** Input read from the cache. */
  readonly read: number;
  /** Input written to the cache, and of that, what was kept an hour. */
  readonly written: number;
  readonly writtenHour: number;
  /** Tokens the model generated, reasoning included. */
  readonly generated: number;
};

export const NO_TOTALS: TokenTotals = {
  requests: 0,
  uncounted: 0,
  sent: 0,
  read: 0,
  written: 0,
  writtenHour: 0,
  generated: 0,
};

/**
 * What a model call was: one of its conversation's own turns, or a rationing
 * or summarizing call made for it (ADR-0032), or relief's summary during a turn (ADR-0044).
 */
export type CallKind = "turn" | "ration" | "summary" | "relief";

/** Every kind of call: what the totals count unless told otherwise. */
const ALL_KINDS: readonly CallKind[] = ["turn", "ration", "summary", "relief"];

/** What a call is priced by: its provider's table when it started, if it had one, its model, and when it started. */
type CallPrice = {
  readonly table: PriceTable | undefined;
  readonly model: string;
  readonly at: number;
};

/**
 * What the fold keeps: each call's counts so far, its kind and its price, the
 * conversation each call and prompt belongs to, and each provider's newest table.
 */
export type TotalsState = {
  readonly counts: ReadonlyMap<EventId, UsageUpdate>;
  readonly kinds: ReadonlyMap<EventId, CallKind>;
  readonly callIn: ReadonlyMap<EventId, EventId | undefined>;
  readonly promptIn: ReadonlyMap<EventId, EventId | undefined>;
  readonly prices: ReadonlyMap<EventId, CallPrice>;
  readonly tables: ReadonlyMap<string, PriceTable>;
};

export const EMPTY_TOTALS_STATE: TotalsState = {
  counts: new Map(),
  kinds: new Map(),
  callIn: new Map(),
  promptIn: new Map(),
  prices: new Map(),
  tables: new Map(),
};

/** What a call cost: priced, free, no price known for its model, or nothing counted to price. */
export type CallPricing =
  | { readonly kind: "priced"; readonly cost: CallCost }
  | { readonly kind: "free" | "unpriced" | "uncounted" };

/** A set of calls' cost, in the parts of `CallCost`, and how many calls were of each kind of pricing. */
export type CostTotals = Omit<CallCost, never> & {
  readonly priced: number;
  readonly free: number;
  readonly unpriced: number;
  readonly uncounted: number;
};

export const NO_COSTS: CostTotals = {
  input: 0,
  cacheWrite: 0,
  cacheRead: 0,
  output: 0,
  total: 0,
  cacheSaved: 0,
  priced: 0,
  free: 0,
  unpriced: 0,
  uncounted: 0,
};

export function applyTotalsEvent(state: TotalsState, event: AgentEvent): TotalsState {
  const priced = (provider: string, model: string): TotalsState["prices"] =>
    new Map(state.prices).set(event.id, {
      table: state.tables.get(provider),
      model,
      at: event.time,
    });
  switch (event.kind) {
    case "providers_available":
      return {
        ...state,
        tables: new Map(
          event.providers.flatMap(({ name, prices }) =>
            prices === undefined ? [] : [[name, prices] as const],
          ),
        ),
      };
    case "prompt_submitted":
      return { ...state, promptIn: new Map(state.promptIn).set(event.id, event.parent) };
    case "model_call_started": {
      const conversation =
        event.parent === undefined ? undefined : state.promptIn.get(event.parent);
      return {
        ...state,
        callIn: new Map(state.callIn).set(event.id, conversation),
        counts: new Map(state.counts).set(event.id, {}),
        kinds: new Map(state.kinds).set(event.id, "turn"),
        prices: priced(event.provider, event.model),
      };
    }
    case "reply": {
      const call = event.parent;
      const { event: arrived } = event;
      if (
        call === undefined ||
        (arrived.type !== "message_start" && arrived.type !== "message_delta")
      )
        return state;
      const earlier = state.counts.get(call) ?? {};
      return {
        ...state,
        counts: new Map(state.counts).set(call, mergeUsage(earlier, arrived.usage)),
      };
    }
    case "summary_started":
      // A summarizing call counts with its conversation, its parent (ADR-0032).
      return {
        ...state,
        callIn: new Map(state.callIn).set(event.id, event.parent),
        counts: new Map(state.counts).set(event.id, {}),
        kinds: new Map(state.kinds).set(event.id, "summary"),
        prices: priced(event.provider, event.model),
      };
    case "summary_proposed": {
      const call = event.parent;
      if (call === undefined) return state;
      return { ...state, counts: new Map(state.counts).set(call, { ...event.usage }) };
    }
    case "ration_started": {
      // A rationing call counts with the conversation of the turn it rationed (ADR-0032).
      const conversation =
        event.parent === undefined ? undefined : state.promptIn.get(event.parent);
      return {
        ...state,
        callIn: new Map(state.callIn).set(event.id, conversation),
        counts: new Map(state.counts).set(event.id, {}),
        kinds: new Map(state.kinds).set(event.id, "ration"),
        prices: priced(event.provider, event.model),
      };
    }
    case "relief_started":
      // Relief's summary counts with the conversation it relieved, never as its context (ADR-0044).
      return {
        ...state,
        callIn: new Map(state.callIn).set(event.id, event.conversation),
        counts: new Map(state.counts).set(event.id, {}),
        kinds: new Map(state.kinds).set(event.id, "relief"),
        prices: priced(event.provider, event.model),
      };
    case "relief_applied":
    case "relief_failed": {
      const call = event.parent;
      if (call === undefined || event.usage === undefined) return state;
      return { ...state, counts: new Map(state.counts).set(call, { ...event.usage }) };
    }
    case "ration_finished": {
      const call = event.parent;
      if (call === undefined) return state;
      return { ...state, counts: new Map(state.counts).set(call, { ...event.usage }) };
    }
    case "reply_completed": {
      // A completed reply's own counts are its last word on them, and the model that answered is the one billed.
      const call = event.parent;
      if (call === undefined) return state;
      const earlier = state.counts.get(call) ?? {};
      const price = state.prices.get(call);
      return {
        ...state,
        counts: new Map(state.counts).set(call, mergeUsage(earlier, event.usage)),
        ...(price === undefined || event.model === ""
          ? {}
          : { prices: new Map(state.prices).set(call, { ...price, model: event.model }) }),
      };
    }
    default:
      return state;
  }
}

/**
 * The totals of one conversation's own calls, or of every call when none is
 * named; of every kind of call, or of the kinds named.
 */
export function totalsOf(
  state: TotalsState,
  conversation?: EventId,
  of: readonly CallKind[] = ALL_KINDS,
): TokenTotals {
  let totals = NO_TOTALS;
  for (const call of callsOf(state, conversation, of))
    totals = add(totals, state.counts.get(call) ?? {});
  return totals;
}

/** What the same calls as `totalsOf`'s cost, at list prices, as estimates. */
export function costsOf(
  state: TotalsState,
  conversation?: EventId,
  of: readonly CallKind[] = ALL_KINDS,
): CostTotals {
  let costs = NO_COSTS;
  for (const call of callsOf(state, conversation, of))
    costs = addCost(costs, pricingOf(state, call));
  return costs;
}

/**
 * What the named calls cost, at list prices, as estimates: a turn's rounds,
 * say. A call the fold has not seen is left out, as `costsOf` would.
 */
export function costsOfCalls(state: TotalsState, calls: readonly EventId[]): CostTotals {
  let costs = NO_COSTS;
  for (const call of calls)
    if (state.counts.has(call)) costs = addCost(costs, pricingOf(state, call));
  return costs;
}

/** What one call cost: by its provider's table when it started, for the model that answered. */
export function pricingOf(state: TotalsState, call: EventId): CallPricing {
  const known = state.prices.get(call);
  const price =
    known?.table === undefined ? undefined : priceOf(known.table, known.model, known.at);
  if (price === "free") return { kind: "free" };
  if (price === undefined) return { kind: "unpriced" };
  const cost = costOf(state.counts.get(call) ?? {}, price);
  return cost === undefined ? { kind: "uncounted" } : { kind: "priced", cost };
}

/** The pricing of a conversation's newest counted call of its own; `undefined` before one. */
export function lastCostOf(state: TotalsState, conversation: EventId): CallPricing | undefined {
  let last: CallPricing | undefined;
  for (const call of callsOf(state, conversation, ["turn"])) {
    const usage = state.counts.get(call) ?? {};
    if (usage.inputTokens !== undefined || usage.outputTokens !== undefined)
      last = pricingOf(state, call);
  }
  return last;
}

/** The calls of a conversation, or of all, of the kinds named, in the order they started. */
function* callsOf(
  state: TotalsState,
  conversation: EventId | undefined,
  of: readonly CallKind[],
): Iterable<EventId> {
  for (const call of state.counts.keys()) {
    if (conversation !== undefined && state.callIn.get(call) !== conversation) continue;
    const kind = state.kinds.get(call);
    if (kind !== undefined && !of.includes(kind)) continue;
    yield call;
  }
}

/**
 * What a conversation's newest counted request held, in tokens: sent at the
 * full price, read from the cache and written to it (ADR-0036). Only its own
 * turns count: a rationing or summarizing call holds a result or old turns,
 * not the conversation. `undefined` until a request of it is counted.
 */
export function contextOf(state: TotalsState, conversation: EventId): number | undefined {
  let held: number | undefined;
  // In the order the calls started: a later count of an earlier call does not move it.
  for (const [call, usage] of state.counts) {
    if (state.callIn.get(call) !== conversation || state.kinds.get(call) !== "turn") continue;
    if (usage.inputTokens === undefined) continue;
    held = usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
  }
  return held;
}

/** The conversation a model call was made in, as far as the log says. */
export function conversationOfCall(state: TotalsState, call: EventId): EventId | undefined {
  return state.callIn.get(call);
}

function addCost(costs: CostTotals, pricing: CallPricing): CostTotals {
  if (pricing.kind !== "priced") return { ...costs, [pricing.kind]: costs[pricing.kind] + 1 };
  const { cost } = pricing;
  return {
    ...costs,
    input: costs.input + cost.input,
    cacheWrite: costs.cacheWrite + cost.cacheWrite,
    cacheRead: costs.cacheRead + cost.cacheRead,
    output: costs.output + cost.output,
    total: costs.total + cost.total,
    cacheSaved: costs.cacheSaved + cost.cacheSaved,
    priced: costs.priced + 1,
  };
}

function add(totals: TokenTotals, usage: UsageUpdate): TokenTotals {
  const counted = usage.inputTokens !== undefined || usage.outputTokens !== undefined;
  return {
    requests: totals.requests + 1,
    uncounted: totals.uncounted + (counted ? 0 : 1),
    sent: totals.sent + (usage.inputTokens ?? 0),
    read: totals.read + (usage.cacheReadTokens ?? 0),
    written: totals.written + (usage.cacheWriteTokens ?? 0),
    writtenHour: totals.writtenHour + (usage.cacheWrite1hTokens ?? 0),
    generated: totals.generated + (usage.outputTokens ?? 0),
  };
}
