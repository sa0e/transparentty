/**
 * The app-menu entry (ADR-0033, increment 4): a desktop entry, the plain text
 * file a Linux desktop's launcher reads, and the icon it names. Both go in the
 * user's own data folder. The entry starts the window from the checkout it
 * was written for, building the page and the shell first. Windows has no
 * entry yet, so there the window is given its icon itself (ADR-0058).
 */

import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mustBeAFile } from "./files.ts";

/**
 * The app's identity on Linux, the owner's choice: the entry's file name, the
 * icon's, and the window's application ID on Wayland, which the desktop
 * matches to the entry to show its icon and group its windows.
 */
export const APP_ID = "io.github.sa0e.transparentty";

/**
 * The window's own icon on Windows, `desktop/icon.ico`, made from `icon.svg`
 * (ADR-0058): without it the taskbar shows Electron's. Elsewhere none, since
 * Linux shows the entry's icon, and Electron reads no `.ico` there.
 */
export function windowIconOf(platform: string, repo: string): string | undefined {
  return platform === "win32" ? join(repo, "desktop", "icon.ico") : undefined;
}

/** Where the entry and its icon go under a data folder, `$XDG_DATA_HOME` or `~/.local/share`. */
export function entryFiles(dataHome: string): { readonly entry: string; readonly icon: string } {
  return {
    entry: join(dataHome, "applications", `${APP_ID}.desktop`),
    icon: join(dataHome, "icons", "hicolor", "scalable", "apps", `${APP_ID}.svg`),
  };
}

/** The data folder the desktop reads: `$XDG_DATA_HOME`, else `~/.local/share`. */
export function dataHomeOf(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const { XDG_DATA_HOME, HOME } = env;
  if (XDG_DATA_HOME !== undefined && XDG_DATA_HOME !== "") return XDG_DATA_HOME;
  return HOME === undefined ? undefined : join(HOME, ".local", "share");
}

/** The entry's text: Bun by its whole path, since a launcher's `PATH` may not hold it, run in the checkout. */
export function entryText(where: { readonly repo: string; readonly bun: string }): string {
  return [
    "[Desktop Entry]",
    "Type=Application",
    "Name=transparentty",
    "Comment=A coding agent that shows you everything it does",
    `Exec=${execArgument(where.bun)} run desktop`,
    `Path=${entryValue(where.repo)}`,
    `Icon=${APP_ID}`,
    `StartupWMClass=${APP_ID}`,
    "Categories=Development;",
    "Terminal=false",
    "",
  ].join("\n");
}

/**
 * Copies the icon, then writes the entry, making their folders when missing.
 * The icon goes first: the desktop reads a new entry the moment it appears,
 * and one that named an icon not there yet was seen to keep showing none.
 *
 * @throws {Error} when something other than a regular file is at the icon, its source or the entry, before anything is written.
 */
export function installEntry(
  dataHome: string,
  where: { readonly repo: string; readonly bun: string; readonly iconSource: string },
): { readonly entry: string; readonly icon: string } {
  const files = entryFiles(dataHome);
  // All three are looked at first, so a pipe at any of them leaves nothing written.
  for (const file of [where.iconSource, files.icon, files.entry]) mustBeAFile(file);
  mkdirSync(join(files.icon, ".."), { recursive: true });
  copyFileSync(where.iconSource, files.icon);
  mkdirSync(join(files.entry, ".."), { recursive: true });
  writeFileSync(files.entry, entryText(where));
  return files;
}

/** A string value of a desktop entry, its backslashes and line breaks escaped as the specification asks. */
function entryValue(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t")
    .replace(/\r/g, "\\r");
}

/** One argument of `Exec`: quoted when it holds a character the specification reserves, then escaped as a value. */
function execArgument(text: string): string {
  if (!/[\s"'\\><~|&;$*?#()`%]/.test(text)) return entryValue(text);
  const quoted = `"${text.replace(/["`$\\]/g, (character) => `\\${character}`).replace(/%/g, "%%")}"`;
  return entryValue(quoted);
}
