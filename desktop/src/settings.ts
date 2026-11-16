/**
 * What the window remembers between runs (ADR-0033): the folder the agent
 * works in, the owner's choice, and the port, kept so the page's stored
 * layout, which a browser keys by origin, survives. A small JSON file in the
 * user's own configuration folder, readable by them alone.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";

export type DesktopSettings = { readonly folder?: string; readonly port?: number };

/** The settings in `file`; none when it is missing or unreadable, and any field that is not right is left out. */
export function readSettings(file: string): DesktopSettings {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return {};
  }
  if (typeof value !== "object" || value === null) return {};
  const { folder, port } = value as { folder?: unknown; port?: unknown };
  return {
    ...(typeof folder === "string" && isAbsolute(folder) ? { folder } : {}),
    ...(typeof port === "number" && Number.isInteger(port) && port >= 1024 && port <= 65_535
      ? { port }
      : {}),
  };
}

/** Writes the settings whole, making the folder when it is missing. */
export function writeSettings(file: string, settings: DesktopSettings): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
}
