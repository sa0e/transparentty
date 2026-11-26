/**
 * The conversations of the log, for the panel that lists them and for every
 * panel that shows one of them (ADR-0021).
 *
 * Which conversation the page shows is the reader's choice, like the chosen
 * request: it is how the log is looked at, so it is not an event. Everything
 * here is worked out from core's history.
 *
 * Like the other view models these are pure functions and hold no display text.
 */

import type {
  AgentEvent,
  Answerer,
  ConversationOrigin,
  EventId,
  ProviderOffer,
} from "../../src/core/agent-event.ts";
import { firstConversation, type History } from "../../src/core/history.ts";

/** One conversation as the list shows it. */
export type ConversationRow = {
  readonly id: EventId;
  /** Where it was split from. `undefined` for one that began from nothing. */
  readonly from: ConversationOrigin | undefined;
  /** How many splits deep it is: 0 for one that began from nothing. */
  readonly depth: number;
  /** How many prompts were said in it, not counting those it took over. */
  readonly prompts: number;
  /** Who answers it, when its `conversation_started` event says. */
  readonly answerer: Answerer | undefined;
  /** The agent it is answered as, when it was started as one (ADR-0030). */
  readonly agent?: string;
  /** The text of the first prompt said in it, not one it took over: what names it when no profile does. */
  readonly prompt?: string;
  /** The agent that started it, for a subagent (ADR-0039). */
  readonly boss?: EventId;
  /** The name the user gave it, which names it before anything else. */
  readonly title?: string;
  /** Set once the user closed it for good. */
  readonly closed?: true;
};

/**
 * What names an agent, for `agentNameText`: the name the user gave it, its
 * profile, its first prompt. The user's is its `title`, as a call's row has
 * a `name` of its own, its tool's.
 */
export type Naming = {
  readonly title?: string;
  readonly agent?: string;
  readonly prompt?: string;
};

/** What names a conversation, given each one's first prompt as `firstPromptsOf` gives them. */
export function namingOf(
  history: History,
  firstPrompts: ReadonlyMap<EventId, string>,
  conversation: EventId,
): Naming {
  const title = history.names.get(conversation);
  return {
    ...(title === undefined ? {} : { title }),
    ...agentOf(history.agents.get(conversation)),
    ...promptOf(firstPrompts.get(conversation)),
  };
}

/** Each conversation's first prompt said in it, by the conversation's id: one pass over the history. */
export function firstPromptsOf(history: History): ReadonlyMap<EventId, string> {
  const first = new Map<EventId, string>();
  for (const message of history.messages) {
    if (message.role !== "user" || message.conversation === undefined) continue;
    const [block] = message.blocks;
    if (!first.has(message.conversation) && block?.type === "text")
      first.set(message.conversation, block.text);
  }
  return first;
}

function promptOf(prompt: string | undefined): { readonly prompt?: string } {
  return prompt === undefined ? {} : { prompt };
}

/** The agent a row names, when its conversation has one. */
function agentOf(agent: { readonly name: string } | undefined): { readonly agent?: string } {
  return agent === undefined ? {} : { agent: agent.name };
}

/**
 * The conversations as a tree laid out in rows: each one, then the splits of
 * it and the subagents it started under it (ADR-0039), oldest first. Closed
 * ones are there, marked; `openRowsOf` leaves them out.
 */
export function rowsOf(history: History): readonly ConversationRow[] {
  return layOut(history, () => true);
}

/**
 * The rows of the conversations not closed: a split of a closed one stands
 * at the top, as it does when its origin is not in the log.
 */
export function openRowsOf(history: History): readonly ConversationRow[] {
  return listedRowsOf(history, () => true);
}

/**
 * The rows of the conversations not closed that `keep` takes, as the Session
 * panel and the Monitor draw them (ADR-0059): a split or a subagent whose
 * own row is left out stands at the top.
 */
export function listedRowsOf(
  history: History,
  keep: (id: EventId) => boolean,
): readonly ConversationRow[] {
  return layOut(history, (id) => !history.closed.has(id) && keep(id));
}

/**
 * How many subagents of `boss` are open, listed or not: the ones closing it
 * closes with it (ADR-0057, decision 2).
 */
export function openSubagentsOf(history: History, boss: EventId): number {
  let open = 0;
  for (const [subagent, of] of history.bosses) {
    if (of === boss && !history.closed.has(subagent)) open += 1;
  }
  return open;
}

function layOut(history: History, listed: (id: EventId) => boolean): readonly ConversationRow[] {
  const { conversations, messages, answeredBy, bosses, closed } = history;
  const firstPrompts = firstPromptsOf(history);
  const rows: ConversationRow[] = [];
  const add = (id: EventId, from: ConversationOrigin | undefined, depth: number): void => {
    if (!listed(id)) return;
    const prompts = messages.filter(
      (message) => message.role === "user" && message.conversation === id,
    );
    const boss = bosses.get(id);
    rows.push({
      id,
      from,
      depth,
      prompts: prompts.length,
      answerer: answeredBy.get(id),
      ...namingOf(history, firstPrompts, id),
      ...(boss === undefined ? {} : { boss }),
      ...(closed.has(id) ? { closed: true } : {}),
    });
    for (const [under, origin] of conversations) {
      const of = origin?.conversation ?? bosses.get(under);
      if (of === id && under > id) add(under, origin, depth + 1);
    }
  };
  // An origin or a boss the log does not hold, or a later or unlisted one, leaves a conversation at the top.
  for (const [id, from] of conversations) {
    const of = from?.conversation ?? bosses.get(id);
    const held = of !== undefined && conversations.has(of) && of < id && listed(of);
    if (!held) add(id, from, 0);
  }
  return rows;
}

/**
 * The conversation the page shows: the one chosen, while the log holds it
 * and it is not closed, or else the first open, which is where a prompt that
 * names none goes.
 */
export function shownConversation(
  history: History,
  chosen: EventId | undefined,
): EventId | undefined {
  return chosen !== undefined && history.conversations.has(chosen) && !history.closed.has(chosen)
    ? chosen
    : firstConversation(history);
}

/**
 * Whether a model call belongs to the conversation shown. With none shown, as
 * in a log made before conversations existed, every call does.
 */
export function inConversation(
  history: History,
  conversation: EventId | undefined,
): (call: EventId | undefined) => boolean {
  if (conversation === undefined) return () => true;
  return (call) => call !== undefined && history.callsIn.get(call) === conversation;
}

/** No provider is known: a log that does not say what the run can ask. */
export const NO_PROVIDERS: readonly ProviderOffer[] = [];

/** The providers the run can ask, as the log put them on record; a conversation can be started with any of them. */
export function applyProvidersEvent(
  providers: readonly ProviderOffer[],
  event: AgentEvent,
): readonly ProviderOffer[] {
  return event.kind === "providers_available" ? event.providers : providers;
}

/**
 * Whether the log says the run has no provider set up at all (ADR-0049,
 * decision 10). Before it says what the run can ask, that is not known, so
 * nothing is said about it.
 */
export function applyNoProviderEvent(none: boolean, event: AgentEvent): boolean {
  return event.kind === "providers_available" ? event.providers.length === 0 : none;
}

/**
 * Who answers a conversation, when that is a provider this run has not set
 * up: a session saved by a run that had it. A prompt there is refused, and a
 * split that names a provider goes on (ADR-0027). `undefined` otherwise.
 */
export function answererNotSetUp(
  history: History,
  providers: readonly ProviderOffer[],
  conversation: EventId | undefined,
): Answerer | undefined {
  const named = conversation === undefined ? undefined : history.answeredBy.get(conversation);
  if (named === undefined || providers.length === 0) return undefined;
  return providers.some(({ name }) => name === named.provider) ? undefined : named;
}
