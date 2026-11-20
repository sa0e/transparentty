/**
 * Token totals (ADR-0031, decision 3): what a conversation, or the whole
 * session, was counted for, in tokens only. They are summed from the counts
 * each provider reported as its reply arrived, so a reply that was stopped
 * or failed after its first count is counted too. Pure: a fold the terminal
 * and the page share.
 */

import type { AgentEvent, EventId } from "./agent-event.ts";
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

/** What the fold keeps: each call's counts so far and its kind, and the conversation each call and prompt belongs to. */
export type TotalsState = {
  readonly counts: ReadonlyMap<EventId, UsageUpdate>;
  readonly kinds: ReadonlyMap<EventId, CallKind>;
  readonly callIn: ReadonlyMap<EventId, EventId | undefined>;
  readonly promptIn: ReadonlyMap<EventId, EventId | undefined>;
};

export const EMPTY_TOTALS_STATE: TotalsState = {
  counts: new Map(),
  kinds: new Map(),
  callIn: new Map(),
  promptIn: new Map(),
};

export function applyTotalsEvent(state: TotalsState, event: AgentEvent): TotalsState {
  switch (event.kind) {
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
      };
    }
    case "relief_started":
      // Relief's summary counts with the conversation it relieved, never as its context (ADR-0044).
      return {
        ...state,
        callIn: new Map(state.callIn).set(event.id, event.conversation),
        counts: new Map(state.counts).set(event.id, {}),
        kinds: new Map(state.kinds).set(event.id, "relief"),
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
      // A completed reply's own counts are its last word on them.
      const call = event.parent;
      if (call === undefined) return state;
      const earlier = state.counts.get(call) ?? {};
      return {
        ...state,
        counts: new Map(state.counts).set(call, mergeUsage(earlier, event.usage)),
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
  for (const [call, usage] of state.counts) {
    if (conversation !== undefined && state.callIn.get(call) !== conversation) continue;
    const kind = state.kinds.get(call);
    if (kind !== undefined && !of.includes(kind)) continue;
    totals = add(totals, usage);
  }
  return totals;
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
