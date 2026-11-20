/**
 * The Monitor panel's turn counts (ADR-0048): each agent's newest turn, the
 * prompt that began it and the model calls made for it, and what those calls
 * were counted for, with a reply that is arriving reckoned from its
 * characters (ADR-0047). Pure: the panel draws them.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import type { TotalsState } from "../../src/core/totals.ts";
import { type Arriving, heldOf } from "./fill.ts";

/** A turn: from a prompt to the reply that asks for no more tools. */
export type Turn = {
  readonly prompt: EventId;
  readonly started: number;
  /** When its newest call started or its newest reply ended: its end, once it has ended. */
  readonly last: number;
  readonly calls: readonly EventId[];
};

export type Turns = {
  /** Each conversation's newest turn, by the conversation's id. */
  readonly newest: ReadonlyMap<EventId, Turn>;
  /** The conversation of each prompt and each call, so a later event finds its turn. */
  readonly conversationOf: ReadonlyMap<EventId, EventId>;
};

export const NO_TURNS: Turns = { newest: new Map(), conversationOf: new Map() };

/** A prompt begins a turn, a call is made for one, a reply ends; anything else leaves the turns as they were. */
export function applyTurnEvent(turns: Turns, event: AgentEvent): Turns {
  const { parent } = event;
  if (parent === undefined) return turns;
  if (event.kind === "prompt_submitted") {
    const turn: Turn = { prompt: event.id, started: event.time, last: event.time, calls: [] };
    return {
      newest: new Map(turns.newest).set(parent, turn),
      conversationOf: new Map(turns.conversationOf).set(event.id, parent),
    };
  }
  const conversation = turns.conversationOf.get(parent);
  const turn = conversation === undefined ? undefined : turns.newest.get(conversation);
  if (conversation === undefined || turn === undefined) return turns;
  if (event.kind === "model_call_started" && turn.prompt === parent) {
    const calls = [...turn.calls, event.id];
    return {
      newest: new Map(turns.newest).set(conversation, { ...turn, last: event.time, calls }),
      conversationOf: new Map(turns.conversationOf).set(event.id, conversation),
    };
  }
  const ended =
    event.kind === "reply_completed" ||
    event.kind === "reply_failed" ||
    event.kind === "reply_cancelled";
  if (!ended || !turn.calls.includes(parent)) return turns;
  return {
    ...turns,
    newest: new Map(turns.newest).set(conversation, { ...turn, last: event.time }),
  };
}

/** What a turn was counted for, so far. */
export type TurnCounts = {
  /** Every token its requests sent: each round sends the whole context again. */
  readonly input: number;
  /** Whether a request of it is not counted yet: an OpenAI-compatible server counts at the reply's end. */
  readonly uncounted: boolean;
  /** Every token its replies wrote; the one arriving is reckoned until it is counted. */
  readonly output: number;
  /** Tokens a second of the reply arriving, while one is. */
  readonly speed: number | undefined;
  readonly rounds: number;
  /** How long it has taken: until now while the agent works, else until its newest reply ended. */
  readonly took: number;
};

/** Less than this since a reply's first piece, a speed would be a guess. */
const LEAST_FOR_SPEED = 500;

export function turnCountsOf(
  turn: Turn,
  totals: TotalsState,
  arriving: Arriving | undefined,
  working: boolean,
  now: number,
): TurnCounts {
  let input = 0;
  let output = 0;
  let uncounted = false;
  for (const call of turn.calls) {
    const usage = totals.counts.get(call);
    const held = usage === undefined ? undefined : heldOf(usage);
    if (held === undefined) uncounted = true;
    input += held ?? 0;
    output += arriving?.call === call ? arriving.tokens : (usage?.outputTokens ?? 0);
  }
  const since = arriving?.since;
  const elapsed = since === undefined ? 0 : now - since;
  return {
    input,
    uncounted,
    output,
    speed:
      arriving === undefined || elapsed < LEAST_FOR_SPEED
        ? undefined
        : arriving.tokens / (elapsed / 1000),
    rounds: turn.calls.length,
    took: Math.max(0, (working ? now : turn.last) - turn.started),
  };
}
