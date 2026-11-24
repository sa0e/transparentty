/**
 * What the window remembers between runs (ADR-0033): the port, kept so the
 * page's stored layout, which a browser keys by origin, survives. A small
 * JSON file in the user's own configuration folder, readable by them alone.
 * It held the folder too until each session had its own (ADR-0034); a file
 * that still names one is read without it.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isRegularFile, mustBeAFile } from "./files.ts";

export type DesktopSettings = { readonly port?: number };

/** The settings in `file`; none when it is missing, unreadable or not a regular file, and any field that is not right is left out. */
export function readSettings(file: string): DesktopSettings {
  if (!isRegularFile(file)) return {};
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

/**
 * Writes the settings whole, making the folder when it is missing.
 *
 * @throws {Error} when the file cannot be written, or something other than a regular file is there.
 */
export function writeSettings(file: string, settings: DesktopSettings): void {
  mustBeAFile(file);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
}
