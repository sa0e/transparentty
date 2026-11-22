/**
 * What a panel recorded (ADR-0051). A panel that is switched off takes in
 * nothing: an entry that begins while it is off never appears in it, and the
 * entries it held are kept as they stood when it stopped, an entry still
 * arriving cut there. Switched on again, it records what begins after that.
 *
 * Everything is told by event ids, which the log hands out in order from 1.
 * An entry is whatever the panel lists, an event, a request or a call, and
 * the panel says which event began it.
 */

import type { EventId } from "../../src/core/agent-event.ts";

/** A stretch the panel recorded and then stopped, with its entries as they stood. */
export type Span<Entry> = {
  /** It took the entries begun after this id… */
  readonly after: EventId;
  /** …up to this one, where recording stopped. */
  readonly until: EventId;
  readonly entries: readonly Entry[];
};

export type Recording<Entry> = {
  readonly on: boolean;
  /** On: entries begun after this id are recorded. Off: recording stopped after it. */
  readonly since: EventId;
  /** Every earlier stretch, oldest first. */
  readonly kept: readonly Span<Entry>[];
};

/** What a panel draws, in order: what it recorded, and the stretches it did not. */
export type Part<Entry> =
  /** `stopped` when recording stopped at its end, so an entry still arriving there is cut. */
  | { readonly kind: "entries"; readonly entries: readonly Entry[]; readonly stopped: boolean }
  /** The events from `from` to `to` were not recorded; `to` is absent while the panel is off. */
  | { readonly kind: "gap"; readonly from: EventId; readonly to: EventId | undefined };

/** A panel as it opens: recording from the first event, or off from it. */
export function recordingFrom<Entry>(on: boolean): Recording<Entry> {
  return { on, since: 0, kept: [] };
}

/**
 * Stops recording after `upTo`, the last event the panel drew, keeping
 * `entries`, what it holds of the stretch now ending, as they stand.
 */
export function stopRecording<Entry>(
  recording: Recording<Entry>,
  upTo: EventId,
  entries: readonly Entry[],
): Recording<Entry> {
  if (!recording.on) return recording;
  const span = { after: recording.since, until: upTo, entries };
  return { on: false, since: upTo, kept: [...recording.kept, span] };
}

/** Records again what begins after `lastId`, the last event the log holds now. */
export function startRecording<Entry>(
  recording: Recording<Entry>,
  lastId: EventId,
): Recording<Entry> {
  return recording.on ? recording : { on: true, since: lastId, kept: recording.kept };
}

/** The entries of a list read from the whole log that the stretch recording now began. */
export function recordedNow<Entry>(
  recording: Recording<Entry>,
  entries: readonly Entry[],
  beganAt: (entry: Entry) => EventId,
): readonly Entry[] {
  if (!recording.on) return [];
  return recording.since === 0
    ? entries
    : entries.filter((entry) => beganAt(entry) > recording.since);
}

/** The parts to draw: each stretch kept, the one now recording with `current`, and the gaps. */
export function partsOf<Entry>(
  recording: Recording<Entry>,
  current: readonly Entry[],
): readonly Part<Entry>[] {
  const parts: Part<Entry>[] = [];
  let recordedTo = 0;
  const gapUntil = (after: EventId): void => {
    if (after > recordedTo) parts.push({ kind: "gap", from: recordedTo + 1, to: after });
  };
  for (const span of recording.kept) {
    gapUntil(span.after);
    parts.push({ kind: "entries", entries: span.entries, stopped: true });
    recordedTo = span.until;
  }
  if (recording.on) {
    gapUntil(recording.since);
    parts.push({ kind: "entries", entries: current, stopped: false });
  } else {
    parts.push({ kind: "gap", from: recordedTo + 1, to: undefined });
  }
  return parts;
}

/** How many entries of a list read from the whole log began inside a gap. */
export function begunIn<Entry>(
  gap: { readonly from: EventId; readonly to: EventId | undefined },
  entries: readonly Entry[],
  beganAt: (entry: Entry) => EventId,
): number {
  return entries.filter((entry) => {
    const id = beganAt(entry);
    return id >= gap.from && (gap.to === undefined || id <= gap.to);
  }).length;
}

/** How many events a gap holds, `lastId` being the last the log holds now. */
export function eventsIn(
  gap: { readonly from: EventId; readonly to: EventId | undefined },
  lastId: EventId,
): number {
  return Math.max(0, (gap.to ?? lastId) - gap.from + 1);
}
