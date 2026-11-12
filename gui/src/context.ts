/**
 * What the context panel shows, computed from the event log: for every request
 * sent to a provider, the settings it carried and the items the model was
 * given to read.
 *
 * The agent records each request's outline as a `context_sent` event, made by
 * the adapter that knows the provider's format, so nothing here knows one.
 * Like the other view models this is a fold and holds no display text.
 */

import type { AgentEvent, EventId, UsageReport } from "../../src/core/agent-event.ts";
import type { ContextItem, ContextSetting } from "../../src/core/context.ts";

/** What one request held. */
export type SentContext = {
  /** The id of the request's `wire_request_sent` event, which the inspector knows it by too. */
  readonly request: EventId;
  readonly sentAt: number;
  readonly settings: readonly ContextSetting[];
  readonly items: readonly ContextItem[];
  /** Why the agent could not read the request, when it could not. */
  readonly unread: string | undefined;
  /** The characters of all items together. */
  readonly characters: number;
  /**
   * The provider's own token counts, which arrive with a completed reply.
   * `undefined` until then, and for a request whose reply never completed.
   */
  readonly usage: UsageReport | undefined;
};

export type Contexts = { readonly list: readonly SentContext[] };

export const EMPTY_CONTEXTS: Contexts = { list: [] };

/** The contexts after one more event. Kinds this panel does not show return them unchanged. */
export function applyContextEvent(contexts: Contexts, event: AgentEvent): Contexts {
  switch (event.kind) {
    case "context_sent": {
      const { settings, items, unread } = event;
      const characters = items.reduce((sum, item) => sum + item.text.length, 0);
      const sent: SentContext = {
        // An outline always names its request; one that does not stands for itself.
        request: event.parent ?? event.id,
        sentAt: event.time,
        settings,
        items,
        unread,
        characters,
        usage: undefined,
      };
      return { list: [...contexts.list, sent] };
    }
    case "reply_completed": {
      // A reply does not name the request it answers, so it is taken to answer
      // the newest one. The count of a request that already has one is kept.
      const newest = contexts.list.at(-1);
      if (newest === undefined || newest.usage !== undefined) return contexts;
      return { list: [...contexts.list.slice(0, -1), { ...newest, usage: event.usage }] };
    }
    default:
      return contexts;
  }
}

/** The context to show: the chosen request's, or the newest when none is chosen. */
export function contextOf(
  contexts: Contexts,
  chosen: EventId | undefined,
): SentContext | undefined {
  if (chosen === undefined) return contexts.list.at(-1);
  return contexts.list.find((context) => context.request === chosen);
}

/** Where a context stands among the others, and which requests are on either side of it. */
export type Place = {
  /** Counted from 1. */
  readonly position: number;
  readonly total: number;
  readonly previous: EventId | undefined;
  readonly next: EventId | undefined;
};

export function placeOf(contexts: Contexts, shown: SentContext): Place {
  const index = contexts.list.indexOf(shown);
  return {
    position: index + 1,
    total: contexts.list.length,
    previous: index > 0 ? contexts.list[index - 1]?.request : undefined,
    next: contexts.list[index + 1]?.request,
  };
}
