/**
 * The Events panel's rows (ADR-0051): an event a row, except the pieces of a
 * reply arriving, which come in thousands, two events a piece. A run of two or
 * more standing together is one row that says how many it holds and of what kind,
 * and opens to its first and last piece. Nothing is dropped: a run's row
 * counts every event in it.
 *
 * A view model, holding no display text.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import { labelOf } from "./text.ts";

/** A run of pieces standing together in the log. */
export type PiecesRow = {
  readonly kind: "pieces";
  readonly first: EventId;
  readonly last: EventId;
  readonly firstTime: number;
  readonly lastTime: number;
  /** How many events the run holds. */
  readonly count: number;
  /** How many of each kind, by the label the panel gives a row: `reply · thinking_delta`, `wire_response_chunk`. */
  readonly kinds: Readonly<Record<string, number>>;
};

export type EventRow = { readonly kind: "event"; readonly id: EventId } | PiecesRow;

export type EventRows = {
  /** Every row ended so far, oldest first, in chunks of at most `CHUNK` rows; `rowsOf` gives them as one list. */
  readonly closed: readonly (readonly EventRow[])[];
  /** The run still open, while the newest event is a piece. */
  readonly open: PiecesRow | undefined;
  /** The id of the last event taken in, or 0. */
  readonly lastId: EventId;
};

export const NO_ROWS: EventRows = { closed: [], open: undefined, lastId: 0 };

/**
 * How many ended rows a chunk holds at most. A row ended copies only the
 * last chunk and the list of chunks, not every row before it: a few hundred
 * entries, where a log of tens of thousands of rows would copy them all.
 */
const CHUNK = 512;

/** The kinds of event that are pieces of something arriving. */
const PIECE_TYPES: ReadonlySet<string> = new Set([
  "text_delta",
  "thinking_delta",
  "tool_input_delta",
]);

/** Whether an event is a piece: a bit of a reply's text, reasoning or call input, of a response's body, or of a command's output. */
export function isPiece(event: AgentEvent): boolean {
  switch (event.kind) {
    case "reply":
      return PIECE_TYPES.has(event.event.type);
    case "wire_response_chunk":
    case "tool_run_output":
      return true;
    default:
      return false;
  }
}

export function applyRowEvent(rows: EventRows, event: AgentEvent): EventRows {
  const lastId = event.id;
  if (!isPiece(event)) {
    const ended = rows.open === undefined ? rows.closed : withRow(rows.closed, settled(rows.open));
    return { closed: withRow(ended, { kind: "event", id: event.id }), open: undefined, lastId };
  }
  const label = labelOf(event);
  const { open } = rows;
  if (open === undefined) {
    const run: PiecesRow = {
      kind: "pieces",
      first: event.id,
      last: event.id,
      firstTime: event.time,
      lastTime: event.time,
      count: 1,
      kinds: { [label]: 1 },
    };
    return { ...rows, open: run, lastId };
  }
  const kinds = { ...open.kinds, [label]: (open.kinds[label] ?? 0) + 1 };
  const run = { ...open, last: event.id, lastTime: event.time, count: open.count + 1, kinds };
  return { ...rows, open: run, lastId };
}

/** Every row, the open run last: a list of its own, which the fold going on does not change. */
export function rowsOf(rows: EventRows): readonly EventRow[] {
  const all = rows.closed.flat();
  if (rows.open !== undefined) all.push(settled(rows.open));
  return all;
}

/** The chunks with a row added at the end; the chunks given are left as they were. */
function withRow(
  closed: readonly (readonly EventRow[])[],
  row: EventRow,
): readonly (readonly EventRow[])[] {
  const last = closed.at(-1);
  if (last === undefined || last.length >= CHUNK) return [...closed, [row]];
  return [...closed.slice(0, -1), [...last, row]];
}

/** A run of one piece is that piece's own row: there is nothing to fold. */
function settled(run: PiecesRow): EventRow {
  return run.count === 1 ? { kind: "event", id: run.first } : run;
}

/** The id a row is known by: its event's, or its run's first. */
export function rowId(row: EventRow): EventId {
  return row.kind === "event" ? row.id : row.first;
}

/**
 * An event by its id. Ids are handed out in order from 1, so an event is
 * nearly always at the place its id names; it is looked for only when not.
 */
export function eventById(
  events: readonly AgentEvent[],
  id: EventId | undefined,
): AgentEvent | undefined {
  if (id === undefined) return undefined;
  const at = events[id - 1];
  return at?.id === id ? at : events.find((event) => event.id === id);
}
