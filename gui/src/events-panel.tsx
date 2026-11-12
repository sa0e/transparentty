import { memo, useState } from "react";
import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import { count, EMPTY_TALLY } from "./conversation.ts";
import { useFollow } from "./follow.ts";
import { useSession } from "./session.ts";
import { clock, labelOf } from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * The event log itself: every event of every kind in the order it was
 * recorded, and the chosen one whole, as the JSON the agent sent. Every other
 * panel is a reading of this list.
 */
export function EventsPanel() {
  const { store } = useSession();
  // The count is what changes when an event arrives; the rows are read from the store.
  const total = useFold(store, count, EMPTY_TALLY).events;
  const events = store.events();
  const [chosen, setChosen] = useState<EventId>();
  const shown = chosen === undefined ? undefined : events.find((event) => event.id === chosen);
  const { ref, onScroll } = useFollow<HTMLUListElement>(total);

  return (
    <section className="panel" aria-label="Events">
      <ul className="rows events" ref={ref} onScroll={onScroll}>
        {events.map((event) => (
          <EventRow key={event.id} event={event} chosen={event.id === chosen} choose={setChosen} />
        ))}
      </ul>
      <div className="detail">
        {shown === undefined ? (
          <p className="note">Choose an event to see it whole.</p>
        ) : (
          <pre className="wire">{JSON.stringify(shown, null, 2)}</pre>
        )}
      </div>
    </section>
  );
}

type RowProps = { event: AgentEvent; chosen: boolean; choose: (id: EventId) => void };

/** An event never changes once recorded, so a row is drawn again only when it is chosen or left. */
const EventRow = memo(function EventRow({ event, chosen, choose }: RowProps) {
  return (
    <li>
      <button
        type="button"
        className="rowbutton"
        aria-pressed={chosen}
        onClick={() => choose(event.id)}
      >
        <span>{event.id}</span>
        <span>{clock(event.time)}</span>
        <span className="clip">{labelOf(event)}</span>
        <span>{event.parent === undefined ? "" : `of ${event.parent}`}</span>
      </button>
    </li>
  );
});
