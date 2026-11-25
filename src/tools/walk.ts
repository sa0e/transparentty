/**
 * What `list_files` and `search` share: a walk over a folder that never
 * leaves it. The globs that pick paths from it are core's (`core/glob.ts`),
 * since permission rules match paths with them too.
 *
 * The walk sorts each folder's entries by name, so a listing is the same
 * from run to run. It skips `.git` and `node_modules`, and it lists a link
 * without entering it, so it can neither loop nor lead outside the folder.
 */

import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

export type Entry = {
  /** Relative to the folder the walk began in. */
  readonly path: string;
  readonly kind: "file" | "folder" | "link";
};

/**
 * Where a path a walk found leads: `start` is the path every link on the
 * walk's start leads to, and the walk enters no link below it.
 */
export function leadsTo(start: string, below: string): string {
  if (start === ".") return below;
  return below === "" ? start : `${start}/${below}`;
}

/**
 * A path the walk found, relative to the walk's start: the walk joins names
 * with `/` on every system, so this needs no `node:path`, whose `relative`
 * would answer with `\` on Windows.
 */
export function belowStart(start: string, path: string): string {
  return start === "." ? path : path.slice(start.length + 1);
}

/** A line for each deny rule that left something out of a walk, as the model reads it. */
export function leftOutLines(
  left: ReadonlyMap<string, number>,
  what: (count: number) => string,
): string[] {
  return [...left].map(([rule, count]) => `${what(count)} left out by rule ${rule}.`);
}

/** Folders that are never walked: the repository's own store, and installed packages. */
export const SKIPPED = new Set([".git", "node_modules"]);

/**
 * Every entry under `start`, depth first, each folder before what it holds.
 * A folder that cannot be read is passed over.
 *
 * @param root the folder the paths are relative to.
 * @param start where the walk begins, relative to `root`.
 */
export async function* walk(
  root: string,
  start: string,
  signal?: AbortSignal,
): AsyncGenerator<Entry> {
  signal?.throwIfAborted();
  let entries: Dirent[];
  try {
    entries = await readdir(join(root, start), { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const path = start === "." ? entry.name : `${start}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      yield { path, kind: "link" };
    } else if (entry.isDirectory()) {
      if (SKIPPED.has(entry.name)) continue;
      yield { path, kind: "folder" };
      yield* walk(root, path, signal);
    } else if (entry.isFile()) {
      yield { path, kind: "file" };
    }
  }
}
