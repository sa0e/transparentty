/**
 * The rail at the window's left edge (ADR-0035): the panels that are the same
 * for every session of a folder, outside the session's frame, one open at a
 * time in a sheet beside it. Which one is open and how wide its sheet is
 * belong to the reader's window, like the dock's arrangement, so they outlast
 * a change of session and a restart; they are not events.
 */

import type { Preferences } from "./layout.ts";

export type SharedId = "profiles" | "prompts" | "rules" | "tools";

/** A sheet the rail opens: a panel the folder's sessions share, or Settings, yours on this machine (ADR-0049). */
export type SheetId = SharedId | "settings";

/** Settings: at the rail's foot, behind a gear, a level above the folder. */
export const SETTINGS_SHEET = { id: "settings", title: "Settings" } as const;

/** In the order the rail lists them. */
export const SHARED: readonly { readonly id: SharedId; readonly title: string }[] = [
  { id: "profiles", title: "Profiles" },
  { id: "prompts", title: "Prompts" },
  { id: "rules", title: "Rules" },
  { id: "tools", title: "Tools" },
];

/** The shared panels on one side of the bar's switch (ADR-0053): a chat has no rules and no tools. */
export function sharedOn(chat: boolean): typeof SHARED {
  return chat ? SHARED.filter(({ id }) => id !== "rules" && id !== "tools") : SHARED;
}

export type RailState = {
  /** The panel whose sheet is open; none when the rail stands alone. */
  readonly open?: SheetId;
  /** The sheet's width in pixels, kept while it is closed. */
  readonly width: number;
};

/** The sheet's width in pixels: the least and most it can be dragged to, and where it starts. */
export const SHEET_WIDTH = { least: 260, most: 760, first: 400 } as const;

export const CLOSED_RAIL: RailState = { width: SHEET_WIDTH.first };

/** The number changes when a saved rail can no longer be read by a newer page. */
const KEY = "transparentty.rail.1";

/** A width the sheet can have: a whole number of pixels, within its limits. */
export function widthWithin(width: number): number {
  if (!Number.isFinite(width)) return SHEET_WIDTH.first;
  return Math.round(Math.min(SHEET_WIDTH.most, Math.max(SHEET_WIDTH.least, width)));
}

/** The rail with this panel's sheet opened, or closed when it was the one open. */
export function toggled(rail: RailState, id: SheetId): RailState {
  return rail.open === id ? { width: rail.width } : { ...rail, open: id };
}

/** The rail saved earlier; a closed one when there is none, or what is kept cannot be read. */
export function savedRail(preferences: Preferences): RailState {
  try {
    const saved: unknown = JSON.parse(preferences.getItem(KEY) ?? "null");
    if (typeof saved !== "object" || saved === null) return CLOSED_RAIL;
    const { open, width } = saved as { open?: unknown; width?: unknown };
    const shown = [...SHARED, SETTINGS_SHEET].find(({ id }) => id === open);
    const kept = { width: widthWithin(typeof width === "number" ? width : SHEET_WIDTH.first) };
    return shown === undefined ? kept : { ...kept, open: shown.id };
  } catch {
    return CLOSED_RAIL; // storage is switched off, or what it holds is damaged
  }
}

/** Storage can be full or switched off. The page works without it, so a failure is let go. */
export function saveRail(preferences: Preferences, rail: RailState): void {
  try {
    preferences.setItem(KEY, JSON.stringify(rail));
  } catch {}
}
