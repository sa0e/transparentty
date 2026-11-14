/**
 * What `list_files` and `search` share: a walk over a folder that never
 * leaves it, and the globs that pick paths from it.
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

/**
 * A glob as a regular expression over a whole path: `*` is any run of
 * characters but `/`, `?` one such character, `**` any run at all (and `**`
 * followed by a slash any number of folders, none included), and `{a,b}`
 * either word.
 * Everything else stands for itself.
 *
 * @throws {SyntaxError} when a `{` is not closed.
 */
export function globToRegExp(glob: string): RegExp {
  let source = "";
  let braces = false;
  for (let at = 0; at < glob.length; at += 1) {
    const character = glob.charAt(at);
    if (character === "*" && glob.charAt(at + 1) === "*") {
      const folders = glob.charAt(at + 2) === "/";
      source += folders ? "(?:[^/]*/)*" : ".*";
      at += folders ? 2 : 1;
    } else if (character === "*") {
      source += "[^/]*";
    } else if (character === "?") {
      source += "[^/]";
    } else if (character === "{" && !braces) {
      source += "(?:";
      braces = true;
    } else if (character === "}" && braces) {
      source += ")";
      braces = false;
    } else if (character === "," && braces) {
      source += "|";
    } else {
      source += character.replace(/[.+^$()|[\]\\{}]/, "\\$&");
    }
  }
  if (braces)
    throw new SyntaxError(`The glob ${JSON.stringify(glob)} opens a { it does not close.`);
  return new RegExp(`^${source}$`);
}
