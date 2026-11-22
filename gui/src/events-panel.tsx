import { memo, useState } from "react";
import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import {
  applyRowEvent,
  type EventRow,
  eventById,
  NO_ROWS,
  type PiecesRow,
  rowId,
  rowsOf,
} from "./event-rows.ts";
import { useFollow } from "./follow.ts";
import { LimitPicker, RecordingSwitch, useLimit, useRecording } from "./panel-head.tsx";
import { newestOf } from "./panel-prefs.ts";
import { eventsIn, partsOf } from "./recording.ts";
import { useSession } from "./session.ts";
import {
  clock,
  eventsHeadText,
  gapText,
  labelOf,
  olderRowsText,
  piecesDetailText,
  piecesText,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/** A line of the list: a row the panel recorded, or a stretch it did not. */
type Line =
  | { readonly kind: "row"; readonly row: EventRow }
  | { readonly kind: "gap"; readonly from: EventId; readonly to: EventId | undefined };

/**
 * The event log itself: every event of every kind in the order it was
 * recorded, the pieces of a reply arriving folded into one row a run, and the
 * chosen one whole, as the JSON the agent sent. Every other panel is a
 * reading of this list. It draws its newest rows only, and records while its
 * switch is on (ADR-0051).
 */
export function EventsPanel() {
  const { store } = useSession();
  const { recording, toggle } = useRecording<EventRow>("events");
  const [limit, setLimit] = useLimit("events");
  // The rows of the stretch being recorded, read from the event after it began.
  const rows = useFold(store, applyRowEvent, NO_ROWS, {
    live: recording.on,
    after: recording.since,
  });
  const current = rowsOf(rows);
  const lines = partsOf(recording, current).flatMap((part): Line[] =>
    part.kind === "gap" ? [part] : part.entries.map((row) => ({ kind: "row", row })),
  );
  const { rows: drawn, older } = newestOf(lines, limit);
  const recorded = lines.filter((line) => line.kind === "row").length;
  const events = store.events();
  const [chosen, setChosen] = useState<EventId>();
  const { ref, onScroll } = useFollow<HTMLUListElement>(drawn);
  const upTo = Math.max(rows.lastId, recording.since);

  return (
    <section className="panel" aria-label="Events">
      <header className="head">
        <span className="row">
          <RecordingSwitch on={recording.on} onToggle={() => toggle(upTo, current)} />
          <span className="note">
            {eventsHeadText(recorded, recording.on ? store.lastId() : undefined)}
          </span>
        </span>
        <LimitPicker panel="events" limit={limit} choose={setLimit} />
      </header>
      {older > 0 && <p className="note pad-x">{olderRowsText(older, "row")}</p>}
      <ul className="rows events" ref={ref} onScroll={onScroll}>
        {drawn.map((line) =>
          line.kind === "gap" ? (
            <li key={`gap ${line.from}`} className="gap">
              {gapText(line, eventsIn(line, store.lastId()))}
            </li>
          ) : (
            <Row
              key={rowId(line.row)}
              row={line.row}
              event={line.row.kind === "event" ? eventById(events, line.row.id) : undefined}
              chosen={rowId(line.row) === chosen}
              choose={setChosen}
            />
          ),
        )}
      </ul>
      <div className="detail">
        <Detail events={events} lines={lines} chosen={chosen} />
      </div>
    </section>
  );
}

function Detail(props: {
  events: readonly AgentEvent[];
  lines: readonly Line[];
  chosen: EventId | undefined;
}) {
  const { events, lines, chosen } = props;
  if (chosen === undefined) return <p className="note">Choose an event to see it whole.</p>;
  const line = lines.find((each) => each.kind === "row" && rowId(each.row) === chosen);
  const run = line?.kind === "row" && line.row.kind === "pieces" ? line.row : undefined;
  if (run === undefined) {
    return <pre className="wire">{JSON.stringify(eventById(events, chosen), null, 2)}</pre>;
  }
  return (
    <>
      <p className="note">{piecesDetailText(run)}</p>
      <h2>First piece</h2>
      <pre className="wire">{JSON.stringify(eventById(events, run.first), null, 2)}</pre>
      <h2>Last piece</h2>
      <pre className="wire">{JSON.stringify(eventById(events, run.last), null, 2)}</pre>
    </>
  );
}

type RowProps = {
  row: EventRow;
  event: AgentEvent | undefined;
  chosen: boolean;
  choose: (id: EventId) => void;
};

/** An event never changes once recorded, so its row is drawn again only when it is chosen or left; a run, as it grows. */
const Row = memo(function Row({ row, event, chosen, choose }: RowProps) {
  return (
    <li>
      <button
        type="button"
        className={row.kind === "pieces" ? "rowbutton pieces" : "rowbutton"}
        aria-pressed={chosen}
        onClick={() => choose(rowId(row))}
      >
        {row.kind === "pieces" ? <PiecesCells run={row} /> : <EventCells event={event} />}
      </button>
    </li>
  );
});

function EventCells({ event }: { event: AgentEvent | undefined }) {
  if (event === undefined) return null;
  return (
    <>
      <span>{event.id}</span>
      <span>{clock(event.time)}</span>
      <span className="clip">{labelOf(event)}</span>
      <span>{event.parent === undefined ? "" : `of ${event.parent}`}</span>
    </>
  );
}

function PiecesCells({ run }: { run: PiecesRow }) {
  return (
    <>
      <span>{run.first}</span>
      <span>{clock(run.firstTime)}</span>
      <span className="clip">{piecesText(run)}</span>
      <span>{`to ${run.last}`}</span>
    </>
  );
}
