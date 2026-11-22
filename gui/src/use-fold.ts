import { useContext, useMemo, useRef, useSyncExternalStore } from "react";
import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import { type EventStore, incrementalFold } from "./event-store.ts";
import { PanelShownContext } from "./panel-shown.ts";

export type FoldOptions = {
  /** False while the panel's recording is switched off; it then takes in nothing. True by default. */
  readonly live?: boolean;
  /** Only events after this id are folded; a new value starts the fold over. 0 by default. */
  readonly after?: EventId;
};

/**
 * The fold of every event in the store, kept up to date as events arrive.
 * The component that calls it is drawn again only when the result changes.
 *
 * While the panel is out of view, or its recording is off, the fold stands
 * still and the component is not drawn again for an event; once it is live
 * again the fold takes in everything it missed, in one go.
 *
 * `step` and `initial` are read when the component first appears, and again
 * when `after` changes.
 */
export function useFold<State>(
  store: EventStore,
  step: (state: State, event: AgentEvent) => State,
  initial: State,
  options: FoldOptions = {},
): State {
  const shown = useContext(PanelShownContext);
  const live = shown && (options.live ?? true);
  const after = options.after ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new fold only when `after` changes, as documented.
  const fold = useMemo(() => incrementalFold(step, initial, after), [after]);
  // What the fold gave last, which is what a fold standing still keeps showing.
  const held = useRef<{ fold: typeof fold; state: State }>(undefined);
  const subscribe = useMemo(
    () => (listener: () => void) => (live ? store.subscribe(listener) : () => {}),
    [store, live],
  );
  return useSyncExternalStore(subscribe, () => {
    const kept = held.current;
    if (!live && kept?.fold === fold) return kept.state;
    // A fold that has never been live has taken in nothing yet.
    const state = live ? fold(store.events()) : initial;
    held.current = { fold, state };
    return state;
  });
}
