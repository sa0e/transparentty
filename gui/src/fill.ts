/**
 * The Context panel's numbers (ADR-0047): how full the chosen agent's window
 * will be with its next request, part by part, and what a reply that is
 * arriving adds to it. Pure: the panel draws them.
 *
 * No tokenizer runs. A provider counts a request only whole, so the newest
 * count, set against the characters of the request it counted, gives the
 * model's rate, and each part is its characters at that rate (the owner's
 * choice). Before any count a token is three characters, relief's rule, which
 * errs high (ADR-0044). The parts are the desk's (`deskOf`), so they cannot
 * disagree with what the next request sends.
 */

import type { AgentEvent, EventId, SystemPart } from "../../src/core/agent-event.ts";
import { listedModel, type ModelLists } from "../../src/core/models.ts";
import { CHARS_PER_TOKEN, ceilingOf } from "../../src/core/relief.ts";
import type { TotalsState } from "../../src/core/totals.ts";
import type { UsageUpdate } from "../../src/core/usage.ts";
import type { Contexts } from "./context.ts";
import { inConversation } from "./conversations.ts";
import { answererOf, type Desk, type DeskView, deskOf, type ItemKind } from "./desk.ts";

/** A row: what it stands for, how many things are in it, and their size. */
export type Part<Kind extends string> = {
  readonly kind: Kind;
  readonly count: number;
  readonly characters: number;
  readonly tokens: number;
};

/** The system prompt's parts, the tools, and the conversation, in the order a request sends them. */
export type PartKind = SystemPart["kind"] | "tools" | "messages";

/** What the messages' row opens into: the piles, the summaries sent in place of turns, and the reply arriving. */
export type MessagesKind = ItemKind | "summary" | "arriving";

/** Tokens per character, and the count that set it, when one did. */
export type Rate = {
  readonly perCharacter: number;
  readonly from?: { readonly tokens: number; readonly characters: number };
};

/** Relief's rule, where nothing was counted. */
export const RECKONED: Rate = { perCharacter: 1 / CHARS_PER_TOKEN };

/** A reply that is arriving: the provider's count of what was sent, and what has come back so far. */
export type Arriving = {
  /** Its model call. */
  readonly call: EventId;
  /** When its first piece arrived; `undefined` before one has. */
  readonly since: number | undefined;
  /** `undefined` until the provider counts it: Anthropic does as the reply begins, others at its end. */
  readonly input: number | undefined;
  readonly characters: number;
  /** The characters at the rate of the conversation's last counted reply. */
  readonly tokens: number;
  readonly rate: Rate;
};

export type Fill = {
  /** A part with nothing in it has no row, unless it is a part of the system prompt the fence refused. */
  readonly parts: readonly Part<PartKind>[];
  /** The messages' row opened: a row for each pile, then the summaries, then the reply arriving. */
  readonly messages: readonly Part<MessagesKind>[];
  /** What the desk holds that will not be sent. */
  readonly off: Part<"off">;
  /** The parts together. */
  readonly used: number;
  /** The model's window, when its list gives one; relief's room below it (ADR-0044); what is left. */
  readonly window: number | undefined;
  readonly kept: number | undefined;
  readonly free: number | undefined;
};

const SYSTEM_KINDS: readonly SystemPart["kind"][] = ["prompt", "agents_md", "memory"];

export function fillOf(
  desk: Desk,
  rate: Rate,
  window: number | undefined,
  arriving?: Arriving,
): Fill {
  const part = <Kind extends string>(kind: Kind, count: number, characters: number) => ({
    kind,
    count,
    characters,
    tokens: Math.round(characters * rate.perCharacter),
  });
  const told = SYSTEM_KINDS.map((kind) => {
    const parts = desk.told.filter((told) => told.kind === kind);
    return part(kind, parts.length, sum(parts.map(({ text }) => text.length)));
  });
  const tools = part("tools", desk.offered.length, sum(desk.offered.map((t) => t.characters)));
  const messages: Part<MessagesKind>[] = desk.piles.map((pile) =>
    part(pile.kind, pile.items.length, pile.characters),
  );
  if (desk.summaries.length > 0) {
    messages.push(part("summary", desk.summaries.length, sum(desk.summaries.map(size))));
  }
  if (arriving !== undefined) {
    const { characters, tokens } = arriving;
    messages.push({ kind: "arriving", count: 1, characters, tokens });
  }
  // The messages' row is its rows together, so what is drawn adds up.
  const conversation: Part<"messages"> = {
    kind: "messages",
    count: sum(messages.map(({ count }) => count)),
    characters: sum(messages.map(({ characters }) => characters)),
    tokens: sum(messages.map(({ tokens }) => tokens)),
  };
  // A part of the system prompt the fence refused keeps its row, empty, so why it is empty can be read.
  const refused: ReadonlySet<string> = new Set(desk.refused.map(({ part }) => part));
  const parts = [...told, tools, conversation].filter(
    ({ kind, count }) => count > 0 || refused.has(kind),
  );
  const used = sum(parts.map(({ tokens }) => tokens));
  const kept = window === undefined ? undefined : window - ceilingOf(window);
  // A reply still arriving is off the desk until it ends; it has a row of its own.
  const off = desk.off.filter(({ reason }) => reason !== "arriving");
  return {
    parts,
    messages,
    off: part("off", off.length, sum(off.map(({ characters }) => characters))),
    used,
    window,
    kept,
    free:
      window === undefined || kept === undefined ? undefined : Math.max(0, window - used - kept),
  };
}

/** The folds an agent's context is worked out from. */
export type ContextFolds = {
  readonly view: DeskView;
  readonly contexts: Contexts;
  readonly totals: TotalsState;
  readonly lists: ModelLists;
  readonly arrivals: Arrivals;
};

/** An agent's next request: who answers it, its desk, how full it leaves the window, and the rates it was reckoned at. */
export type AgentContext = {
  readonly model: string | undefined;
  /** `undefined` while there is no rule for reasoning to apply. */
  readonly desk: Desk | undefined;
  readonly fill: Fill | undefined;
  readonly rate: Rate;
  readonly arriving: Arriving | undefined;
};

/**
 * One agent's context, worked out the same way wherever it is drawn: the
 * Monitor's bar and the Context panel cannot disagree.
 */
export function agentContextOf(folds: ContextFolds, conversation: EventId): AgentContext {
  const { view, contexts, totals, lists, arrivals } = folds;
  const inIt = inConversation(view.history, conversation);
  const offer = answererOf(view, conversation);
  const window =
    offer === undefined ? undefined : listedModel(lists, offer.name, offer.model)?.inputLimit;
  const desk = deskOf(view, conversation);
  const rate = rateOf(totals, contexts, inIt);
  const arriving = arrivingOf(arrivals, totals, inIt);
  return {
    model: offer?.model,
    desk,
    fill: desk === undefined ? undefined : fillOf(desk, rate, window, arriving),
    rate,
    arriving,
  };
}

/**
 * The rate the conversation's newest counted request sets: what its provider
 * counted, over the characters of what was sent. Relief's rule before one.
 */
export function rateOf(
  totals: TotalsState,
  contexts: Contexts,
  inIt: (call: EventId) => boolean,
): Rate {
  for (const [call, usage] of [...totals.counts].reverse()) {
    const tokens = heldOf(usage);
    if (!inIt(call) || totals.kinds.get(call) !== "turn" || tokens === undefined) continue;
    const characters = contexts.list.findLast((context) => context.call === call)?.characters;
    if (characters !== undefined && characters > 0) {
      return { perCharacter: tokens / characters, from: { tokens, characters } };
    }
  }
  return RECKONED;
}

/** What a request held, as its provider counted it: the input, whether read from the cache, written to it, or neither. */
export function heldOf(usage: UsageUpdate): number | undefined {
  const { inputTokens, cacheReadTokens = 0, cacheWriteTokens = 0 } = usage;
  return inputTokens === undefined ? undefined : inputTokens + cacheReadTokens + cacheWriteTokens;
}

/** A reply still arriving: its characters so far, and when its first piece came. */
export type Arrival = { readonly characters: number; readonly since?: number };

/** The characters each reply brought: of those still arriving, and of those that ended. */
export type Arrivals = {
  readonly open: ReadonlyMap<EventId, Arrival>;
  readonly ended: ReadonlyMap<EventId, number>;
};

export const NO_ARRIVALS: Arrivals = { open: new Map(), ended: new Map() };

/**
 * Adds up a reply's characters as they arrive: its reasoning, its text, and
 * its calls' input. One addition a piece; the map of replies still arriving
 * is small, so copying it costs little.
 */
export function applyArrivalEvent(arrivals: Arrivals, event: AgentEvent): Arrivals {
  if (event.kind === "model_call_started") {
    return { ...arrivals, open: new Map(arrivals.open).set(event.id, { characters: 0 }) };
  }
  const call = event.parent;
  const so = call === undefined ? undefined : arrivals.open.get(call);
  if (call === undefined || so === undefined) return arrivals;
  switch (event.kind) {
    case "reply": {
      const { event: arrived } = event;
      if (!("text" in arrived)) return arrivals;
      const characters = so.characters + arrived.text.length;
      const since = so.since ?? event.time;
      return { ...arrivals, open: new Map(arrivals.open).set(call, { characters, since }) };
    }
    case "reply_completed":
    case "reply_failed":
    case "reply_cancelled": {
      const open = new Map(arrivals.open);
      open.delete(call);
      return { open, ended: new Map(arrivals.ended).set(call, so.characters) };
    }
    default:
      return arrivals;
  }
}

/** The conversation's reply that is arriving, if one is: the newest of its calls still open. */
export function arrivingOf(
  arrivals: Arrivals,
  totals: TotalsState,
  inIt: (call: EventId) => boolean,
): Arriving | undefined {
  const call = [...arrivals.open.keys()].findLast(inIt);
  const open = call === undefined ? undefined : arrivals.open.get(call);
  if (call === undefined || open === undefined) return undefined;
  const { characters, since } = open;
  const usage = totals.counts.get(call);
  const rate = outRateOf(arrivals, totals, inIt);
  return {
    call,
    since,
    input: usage === undefined ? undefined : heldOf(usage),
    characters,
    tokens: Math.round(characters * rate.perCharacter),
    rate,
  };
}

/** The rate of the conversation's newest reply that ended with a count of what it generated. */
function outRateOf(
  arrivals: Arrivals,
  totals: TotalsState,
  inIt: (call: EventId) => boolean,
): Rate {
  for (const [call, characters] of [...arrivals.ended].reverse()) {
    const tokens = totals.counts.get(call)?.outputTokens;
    if (inIt(call) && characters > 0 && tokens !== undefined) {
      return { perCharacter: tokens / characters, from: { tokens, characters } };
    }
  }
  return RECKONED;
}

function size({ characters }: { readonly characters: number }): number {
  return characters;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
