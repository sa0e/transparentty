import { useState, useSyncExternalStore } from "react";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import { type EventStore, incrementalFold } from "./event-store.ts";

/**
 * The fold of every event in the store, kept up to date as events arrive.
 * The component that calls it is drawn again only when the result changes.
 *
 * `step` and `initial` are read once, when the component first appears.
 */
export function useFold<State>(
  store: EventStore,
  step: (state: State, event: AgentEvent) => State,
  initial: State,
): State {
  const [fold] = useState(() => incrementalFold(step, initial));
  return useSyncExternalStore(store.subscribe, () => fold(store.events()));
}
