/**
 * The folder the file tools work in, and the checks every path from the
 * model passes before a tool opens it (ADR-0025, decision 7).
 *
 * A path is resolved inside the folder, any link on it is followed and the
 * result checked again, and both the path given and the path a link leads to
 * are checked against the deny list. What fails says why, in words the model
 * reads. `/proc` and the program's own environment are outside the folder, so
 * no read tool reaches them.
 */

import { lstat, readlink, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Target } from "../core/rules.ts";

export type Folder = {
  /** The folder's absolute path, with any link on it followed. */
  readonly root: string;
  /** Where a path from the model leads, if a tool may open it. */
  resolve(path: string): Promise<Resolved>;
  /**
   * Where a write to a path from the model would land, whether a file is
   * there yet or not, if a tool may write it: not on the deny list and not
   * under `.git` (ADR-0025, decision 7).
   */
  resolveForWrite(path: string): Promise<WriteTarget>;
};

export type Resolved =
  | {
      readonly ok: true;
      /** The absolute path, every link followed: what the tool opens. */
      readonly real: string;
      /** The path as the model should see it, relative to the folder. */
      readonly shown: string;
      /** The path every link leads to, relative to the folder: one name for one file, to record what was seen. */
      readonly canonical: string;
    }
  | { readonly ok: false; readonly problem: string };

export type WriteTarget =
  | (Extract<Resolved, { ok: true }> & { readonly exists: boolean })
  | { readonly ok: false; readonly problem: string };

/** @throws the system's error if `root` does not exist. */
export async function openFolder(root: string): Promise<Folder> {
  const real = await realpath(root);
  const within = (path: string): string | undefined => {
    if (path !== real && !path.startsWith(real + sep)) return undefined;
    return relative(real, path) || ".";
  };

  return {
    root: real,
    async resolve(path) {
      const given = JSON.stringify(path);
      const shown = within(isAbsolute(path) ? resolve(path) : resolve(real, path));
      if (shown === undefined)
        return refused(`${given} is outside the folder this agent works in.`);
      if (isDenied(shown))
        return refused(`${given} is on the deny list: no tool reads or writes it.`);
      let followed: string;
      try {
        followed = await realpath(resolve(real, shown));
      } catch (error) {
        return refused(
          missing(error)
            ? `There is nothing at ${given}.`
            : `${given} cannot be opened (${codeOf(error)}).`,
        );
      }
      const leadsTo = within(followed);
      if (leadsTo === undefined)
        return refused(`${given} is a link that leads outside the folder.`);
      if (isDenied(leadsTo)) {
        return refused(
          `${given} leads to ${leadsTo}, which is on the deny list: no tool reads or writes it.`,
        );
      }
      return { ok: true, real: followed, shown, canonical: leadsTo };
    },
    async resolveForWrite(path) {
      const given = JSON.stringify(path);
      const absolute = isAbsolute(path) ? resolve(path) : resolve(real, path);
      const shown = within(absolute);
      if (shown === undefined)
        return refused(`${given} is outside the folder this agent works in.`);
      if (shown === ".") return refused(`${given} is the folder itself, not a file.`);
      if (isDeniedForWrite(shown))
        return refused(`${given} may not be written: ${denyReason(shown)}`);
      // The nearest part of the path that exists, its links followed, and the names below it still to be made.
      // A link whose target does not exist yet is followed too, since a write through it lands at that target.
      let existing = absolute;
      const toMake: string[] = [];
      let followed: string;
      let hops = 0;
      for (;;) {
        try {
          followed = join(await realpath(existing), ...toMake);
          break;
        } catch (error) {
          if (codeOf(error) !== "ENOENT")
            return refused(`${given} cannot be written (${codeOf(error)}).`);
          let leads: string | undefined;
          try {
            leads = await linkTarget(existing);
          } catch (linkError) {
            return refused(`${given} cannot be written (${codeOf(linkError)}).`);
          }
          if (leads !== undefined) {
            hops += 1;
            if (hops > MAX_HOPS) return refused(`${given} cannot be written (ELOOP).`);
            existing = leads;
            continue;
          }
          toMake.unshift(basename(existing));
          existing = dirname(existing);
        }
      }
      const leadsTo = within(followed);
      if (leadsTo === undefined)
        return refused(`${given} is a link, or lies in one, that leads outside the folder.`);
      if (isDeniedForWrite(leadsTo)) {
        return refused(
          `${given} leads to ${leadsTo}, which may not be written: ${denyReason(leadsTo)}`,
        );
      }
      return { ok: true, real: followed, shown, canonical: leadsTo, exists: toMake.length === 0 };
    },
  };
}

/** How many links a path to write may pass through before it is refused, as the system refuses a loop. */
const MAX_HOPS = 40;

/**
 * Where a link at `path` leads, as an absolute path, when `path` is a link;
 * nothing when it is not one or is not there.
 *
 * @throws the system's error when `path` cannot be looked at.
 */
async function linkTarget(path: string): Promise<string | undefined> {
  try {
    if (!(await lstat(path)).isSymbolicLink()) return undefined;
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
  return resolve(dirname(path), await readlink(path));
}

/** A path the folder resolved, as the rules match it: where every link leads; nothing when it cannot be opened. */
export function targetOf(resolved: Resolved | WriteTarget): Target | undefined {
  return resolved.ok ? { path: resolved.canonical } : undefined;
}

/**
 * Folders no tool writes into, wherever they are: the repository's own store,
 * and the rules (ADR-0026, decision 7), so the model cannot write a rule for
 * the next run.
 */
const UNWRITTEN = [".git", ".transparentty"] as const;

/** Whether no tool may write the path: what no tool reads, and anything under `UNWRITTEN`. */
export function isDeniedForWrite(path: string): boolean {
  return isDenied(path) || unwrittenIn(path) !== undefined;
}

function denyReason(path: string): string {
  if (isDenied(path)) return "it is on the deny list.";
  return unwrittenIn(path) === ".git"
    ? "nothing under .git is written."
    : "nothing under .transparentty is written: it holds the rules.";
}

function unwrittenIn(path: string): (typeof UNWRITTEN)[number] | undefined {
  const parts = path.split(/[\\/]/).map((part) => part.toLowerCase());
  return UNWRITTEN.find((folder) => parts.includes(folder));
}

/**
 * Whether no tool may read or write the path: `.env` and `.env.*`, wherever
 * they are and in any case, except `.env.example`, which holds no secret.
 */
export function isDenied(path: string): boolean {
  return path.split(/[\\/]/).some((part) => {
    const name = part.toLowerCase();
    return name !== ".env.example" && (name === ".env" || name.startsWith(".env."));
  });
}

function refused(problem: string): { readonly ok: false; readonly problem: string } {
  return { ok: false, problem };
}

function missing(error: unknown): boolean {
  const code = codeOf(error);
  return code === "ENOENT" || code === "ENOTDIR";
}

/** The system's code for a failure, such as `EACCES`, without the message, which names absolute paths. */
export function codeOf(error: unknown): string {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : "an unknown error";
}
