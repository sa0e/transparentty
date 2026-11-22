/**
 * What the reader chose for a panel that lists the log, kept by the window
 * like the arrangement (ADR-0051): how many of its newest rows it draws, and
 * whether it records.
 */

import type { Preferences } from "./layout.ts";

/** The panels with a row limit. */
export type ListPanelId = "events" | "inspector" | "calls";

/** The panels with a recording switch: the lists, and the Monitor. */
export type RecordingPanelId = ListPanelId | "monitor";

/** How many of a panel's newest rows are drawn; `"all"` draws every one. */
export type Limit = number | "all";

/** The limits each list offers, smallest first. */
export const LIMIT_CHOICES: Readonly<Record<ListPanelId, readonly Limit[]>> = {
  events: [200, 1000, 5000, "all"],
  inspector: [20, 50, 200, "all"],
  calls: [100, 500, 2000, "all"],
};

/** The limit a list starts with. */
export const DEFAULT_LIMITS: Readonly<Record<ListPanelId, Limit>> = {
  events: 1000,
  inspector: 50,
  calls: 500,
};

/** The number changes when what is kept can no longer be read by a newer page. */
const KEY = "transparentty.panels.1";

type Kept = Partial<Record<RecordingPanelId, { limit?: unknown; recording?: unknown }>>;

function kept(preferences: Preferences): Kept {
  try {
    const saved: unknown = JSON.parse(preferences.getItem(KEY) ?? "null");
    return typeof saved === "object" && saved !== null ? (saved as Kept) : {};
  } catch {
    return {}; // storage is switched off, or what it holds is damaged
  }
}

function keep(preferences: Preferences, change: (all: Kept) => Kept): void {
  try {
    preferences.setItem(KEY, JSON.stringify(change(kept(preferences))));
  } catch {} // storage can be full or switched off; the page works without it
}

/** The limit chosen for a list, or its default when none was kept or the kept one is not offered. */
export function savedLimit(preferences: Preferences, panel: ListPanelId): Limit {
  const limit = kept(preferences)[panel]?.limit;
  return LIMIT_CHOICES[panel].find((choice) => choice === limit) ?? DEFAULT_LIMITS[panel];
}

export function saveLimit(preferences: Preferences, panel: ListPanelId, limit: Limit): void {
  keep(preferences, (all) => ({ ...all, [panel]: { ...all[panel], limit } }));
}

/** Whether a panel records: yes unless it was switched off and that was kept. */
export function savedRecording(preferences: Preferences, panel: RecordingPanelId): boolean {
  return kept(preferences)[panel]?.recording !== false;
}

export function saveRecording(
  preferences: Preferences,
  panel: RecordingPanelId,
  recording: boolean,
): void {
  keep(preferences, (all) => ({ ...all, [panel]: { ...all[panel], recording } }));
}

/** The newest `limit` of a list kept oldest first, and how many older ones are left out. */
export function newestOf<Row>(
  rows: readonly Row[],
  limit: Limit,
): { rows: readonly Row[]; older: number } {
  if (limit === "all" || rows.length <= limit) return { rows, older: 0 };
  return { rows: rows.slice(rows.length - limit), older: rows.length - limit };
}

/** The first `limit` of a list kept newest first, and how many older ones are left out. */
export function firstOf<Row>(
  rows: readonly Row[],
  limit: Limit,
): { rows: readonly Row[]; older: number } {
  if (limit === "all" || rows.length <= limit) return { rows, older: 0 };
  return { rows: rows.slice(0, limit), older: rows.length - limit };
}
