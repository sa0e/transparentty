/**
 * What the window remembers between runs (ADR-0033): the port, kept so the
 * page's stored layout, which a browser keys by origin, survives. A small
 * JSON file in the user's own configuration folder, readable by them alone.
 * It held the folder too until each session had its own (ADR-0034); a file
 * that still names one is read without it.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type DesktopSettings = { readonly port?: number };

/** The settings in `file`; none when it is missing or unreadable, and any field that is not right is left out. */
export function readSettings(file: string): DesktopSettings {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return {};
  }
  if (typeof value !== "object" || value === null) return {};
  const { port } = value as { port?: unknown };
  return typeof port === "number" && Number.isInteger(port) && port >= 1024 && port <= 65_535
    ? { port }
    : {};
}

/** Writes the settings whole, making the folder when it is missing. */
export function writeSettings(file: string, settings: DesktopSettings): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
}
