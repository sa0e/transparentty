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
  /** The model call the request was sent for: the parent its event names, if it names one. */
  readonly call: EventId | undefined;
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

export type Contexts = {
  readonly list: readonly SentContext[];
  /** For each request that names one, the model call it was sent for. */
  readonly calls: ReadonlyMap<EventId, EventId>;
};

export const EMPTY_CONTEXTS: Contexts = { list: [], calls: new Map() };

/** The contexts after one more event. Kinds this panel does not show return them unchanged. */
export function applyContextEvent(contexts: Contexts, event: AgentEvent): Contexts {
  switch (event.kind) {
    case "wire_request_sent":
      if (event.parent === undefined) return contexts;
      return { ...contexts, calls: new Map(contexts.calls).set(event.id, event.parent) };
    case "context_sent": {
      const { settings, items, unread } = event;
      const characters = items.reduce((sum, item) => sum + item.text.length, 0);
      // An outline always names its request; one that does not stands for itself.
      const request = event.parent ?? event.id;
      const sent: SentContext = {
        request,
        call: contexts.calls.get(request),
        sentAt: event.time,
        settings,
        items,
        unread,
        characters,
        usage: undefined,
      };
      return { ...contexts, list: [...contexts.list, sent] };
    }
    case "reply_completed": {
      // A reply names its model call, and so does a request. The count goes to
      // the newest request sent for the reply's call: the one that was answered.
      // The count of a request that already has one is kept.
      const at = contexts.list.findLastIndex((context) => context.call === event.parent);
      const answered = contexts.list[at];
      if (answered === undefined || answered.usage !== undefined) return contexts;
      return { ...contexts, list: contexts.list.with(at, { ...answered, usage: event.usage }) };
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
