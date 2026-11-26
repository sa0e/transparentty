/**
 * The one ordered record of what the harness did, held in memory.
 *
 * Events are only ever added. Every interface reads from here: one that
 * starts late calls `since()` for what already happened and `subscribe()` for
 * what comes next. Both are synchronous, so doing one right after the other
 * misses nothing and repeats nothing.
 */

import type { AgentEvent, EventBody, EventId } from "./agent-event.ts";

/** The current time in milliseconds since 1970. Passed in because core may not read the clock. */
export type Clock = () => number;

export type EventListener = (event: AgentEvent) => void;

export interface EventLog {
  /**
   * Adds an event and tells every listener, in the order they subscribed.
   *
   * @param parent the earlier event this one belongs under.
   * @throws RangeError if `parent` is not the id of an event already in the log.
   */
  append(body: EventBody, parent?: EventId): AgentEvent;
  /**
   * The events after the one with id `after`, in order; all of them when it
   * is omitted. With `limit`, at most that many, so a reader far behind can
   * take the log a piece at a time.
   */
  since(after?: EventId, limit?: number): readonly AgentEvent[];
  /** The id of the last event in the log, or 0 when it is empty. */
  lastId(): EventId;
  /**
   * Calls `listener` for every event appended from now on, and returns a
   * function that stops it. A listener must not throw and must not append:
   * an error it throws reaches whoever appended, after the event is recorded.
   */
  subscribe(listener: EventListener): () => void;
}

/**
 * @param past a session's events loaded from its file, ids 1 to n in order,
 *   which the log holds as if they had been appended; the next id is n + 1.
 * @throws RangeError if the ids of `past` are not 1 to n in order.
 */
export function createEventLog(clock: Clock, past: readonly AgentEvent[] = []): EventLog {
  past.forEach((event, at) => {
    if (event.id !== at + 1) {
      throw new RangeError(`Event ${at + 1} of the past has the id ${event.id}`);
    }
  });
  const events: AgentEvent[] = [...past];
  /** One entry per `subscribe` call, so the same function can subscribe twice. */
  const subscriptions = new Set<{ readonly listener: EventListener }>();
  let telling = false;

  return {
    append(body, parent) {
      // A listener that appended would hand later listeners the events out of order.
      if (telling)
        throw new Error("A listener appended to the event log while being told of an event");
      if (parent !== undefined && events[parent - 1] === undefined) {
        throw new RangeError(`Event ${parent} is not in the log, so it cannot be a parent`);
      }
      const event: AgentEvent = {
        id: events.length + 1,
        time: clock(),
        ...(parent === undefined ? {} : { parent }),
        ...body,
      };
      events.push(event);
      telling = true;
      try {
        for (const { listener } of [...subscriptions]) listener(event);
      } finally {
        telling = false;
      }
      return event;
    },
    since: (after = 0, limit) =>
      events.slice(after, limit === undefined ? undefined : after + limit),
    lastId: () => events.length,
    subscribe(listener) {
      const subscription = { listener };
      subscriptions.add(subscription);
      return () => {
        subscriptions.delete(subscription);
      };
    },
  };
}
