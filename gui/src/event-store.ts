/**
 * The page's copy of the agent's event log.
 *
 * Every panel is a fold over this list: a pure function applied to each event
 * in turn (ADR-0008). `incrementalFold` lets a panel keep its result up to
 * date without starting over on every event.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";

export type EventStore = {
  /** Adds an event. One that is not later than the last held is ignored, so a replay does no harm. */
  add(event: AgentEvent): void;
  /** Every event received so far, in order. The same array each time; it is only added to. */
  events(): readonly AgentEvent[];
  /** The id of the last event held, or 0 when there is none. */
  lastId(): EventId;
  /** Calls `listener` after every event that is added, and returns a function that stops it. */
  subscribe(listener: () => void): () => void;
};

export function createEventStore(): EventStore {
  const events: AgentEvent[] = [];
  const listeners = new Set<() => void>();
  const lastId = (): EventId => events.at(-1)?.id ?? 0;

  return {
    add(event) {
      if (event.id <= lastId()) return;
      events.push(event);
      for (const listener of [...listeners]) listener();
    },
    events: () => events,
    lastId,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * A fold that remembers how far it got. Each call applies `step` to the events
 * added since the last call and returns the result; with no new event it
 * returns the very same value, which is how a view knows nothing changed.
 * Events up to `after` are passed over, for a fold that starts later in the log.
 */
export function incrementalFold<State>(
  step: (state: State, event: AgentEvent) => State,
  initial: State,
  after: EventId = 0,
): (events: readonly AgentEvent[]) => State {
  let state = initial;
  let applied = 0;
  return (events) => {
    for (; applied < events.length; applied += 1) {
      const event = events[applied] as AgentEvent;
      if (event.id > after) state = step(state, event);
    }
    return state;
  };
}
