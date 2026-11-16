/**
 * A project's saved sessions (ADR-0028): listed for the page, one loaded back
 * into a log, and a lock that keeps a second run off a session. Each session
 * is its file, `<session>.jsonl`, in the project's folder of sessions.
 */

import { Buffer } from "node:buffer";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { AgentEvent } from "../core/agent-event.ts";
import type { Rule } from "../core/rules.ts";
import { type SessionSummary, summaryOf } from "../core/session.ts";
import { type TriedSessions, tryRules } from "../core/try-rules.ts";
import { sessionsFolderOf } from "./session-file.ts";

const SUFFIX = ".jsonl";

/**
 * The folder, inside the project's folder of sessions, that closed sessions
 * are kept in (the owner's choice, 2026-11-16): off the strip, and back on it
 * when reopened. Listing and trying rules read the folder above it only.
 */
export const ARCHIVED = "archived";

/** A saved session read back: its events, and how many bytes of its file are whole lines. */
export type Loaded = {
  readonly events: readonly AgentEvent[];
  readonly keep: number;
  /** Whether a half-written last line was left out. */
  readonly lostLine: boolean;
};

/** Why a session could not be loaded. */
export type LoadFailure = "unknown_session" | "unreadable_session";

/** Every saved session of the project, most recently used first; none when it has no folder yet. */
export function listSessions(
  sessionsRoot: string,
  projectRoot: string,
  open: string | undefined,
): SessionSummary[] {
  return listIn(sessionsFolderOf(sessionsRoot, projectRoot), open);
}

/** Every closed session of the project, most recently used first. */
export function listClosedSessions(sessionsRoot: string, projectRoot: string): SessionSummary[] {
  return listIn(join(sessionsFolderOf(sessionsRoot, projectRoot), ARCHIVED), undefined);
}

/**
 * Closes a session: its file moves into the archived folder (made, the
 * user's alone, when missing) and leaves the strip. Returns where it now is;
 * `undefined` when there is no such session.
 */
export function archiveSession(
  sessionsRoot: string,
  projectRoot: string,
  session: string,
): string | undefined {
  const folder = sessionsFolderOf(sessionsRoot, projectRoot);
  mkdirSync(join(folder, ARCHIVED), { recursive: true, mode: 0o700 });
  return moved(join(folder, `${session}${SUFFIX}`), join(folder, ARCHIVED, `${session}${SUFFIX}`));
}

/** Reopens a closed session: its file moves back. Returns where it now is; `undefined` when none is closed by that name. */
export function unarchiveSession(
  sessionsRoot: string,
  projectRoot: string,
  session: string,
): string | undefined {
  const folder = sessionsFolderOf(sessionsRoot, projectRoot);
  return moved(join(folder, ARCHIVED, `${session}${SUFFIX}`), join(folder, `${session}${SUFFIX}`));
}

/** Deletes a closed session's file for good. Returns the file it was; `undefined` when none is closed by that name. */
export function deleteClosedSession(
  sessionsRoot: string,
  projectRoot: string,
  session: string,
): string | undefined {
  const file = join(sessionsFolderOf(sessionsRoot, projectRoot), ARCHIVED, `${session}${SUFFIX}`);
  try {
    unlinkSync(file);
    return file;
  } catch {
    return undefined;
  }
}

/** A session's file, on the strip or closed; `undefined` when the project has no session by that name. */
export function sessionFileOf(
  sessionsRoot: string,
  projectRoot: string,
  session: string,
): string | undefined {
  const folder = sessionsFolderOf(sessionsRoot, projectRoot);
  const name = `${session}${SUFFIX}`;
  return [join(folder, name), join(folder, ARCHIVED, name)].find((file) => existsSync(file));
}

/** Whether a process other than this one, still running, holds a session's lock. */
export function lockedElsewhere(
  sessionsRoot: string,
  projectRoot: string,
  session: string,
  pid: number,
  alive: (pid: number) => boolean,
): boolean {
  const lock = join(sessionsFolderOf(sessionsRoot, projectRoot), `${session}.lock`);
  const holder = Number(readFileQuietly(lock).trim());
  return Number.isInteger(holder) && holder > 0 && holder !== pid && alive(holder);
}

/** Moves a file, without writing over one at the place it goes; `undefined` when there is nothing to move. */
function moved(from: string, to: string): string | undefined {
  try {
    statSync(from);
  } catch {
    return undefined;
  }
  try {
    statSync(to);
    return undefined;
  } catch {
    renameSync(from, to);
    return to;
  }
}

function listIn(folder: string, open: string | undefined): SessionSummary[] {
  let names: string[];
  try {
    names = readdirSync(folder).filter((name) => name.endsWith(SUFFIX));
  } catch {
    return [];
  }
  return names
    .flatMap((name): SessionSummary[] => {
      const session = name.slice(0, -SUFFIX.length);
      const loaded = loadFile(join(folder, name));
      const stat = statSync(join(folder, name));
      const common = { session, bytes: stat.size, open: session === open };
      // A file that cannot be read back is listed as such, not hidden.
      if (typeof loaded === "string") {
        const at = stat.mtimeMs;
        const blank = { title: "", conversations: 0, prompts: 0, started: at, lastUsed: at };
        return [{ ...common, ...blank, unreadable: true }];
      }
      return [{ ...common, ...summaryOf(loaded.events) }];
    })
    .sort((a, b) => b.lastUsed - a.lastUsed);
}

/**
 * Reads a saved session back. A half-written last line, left by a run that
 * stopped while writing, is left out; any other line that is not an event,
 * or ids out of order, make the file unreadable.
 */
export function loadSession(
  sessionsRoot: string,
  projectRoot: string,
  session: string,
): Loaded | LoadFailure {
  return loadFile(join(sessionsFolderOf(sessionsRoot, projectRoot), `${session}${SUFFIX}`));
}

function loadFile(file: string): Loaded | LoadFailure {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return "unknown_session";
  }
  const lines = text.split("\n");
  // Everything up to the last line break is whole lines; what follows it was being written.
  const tail = lines.pop() ?? "";
  const events: AgentEvent[] = [];
  for (const line of lines) {
    const event = parsed(line);
    if (event === undefined || event.id !== events.length + 1) return "unreadable_session";
    events.push(event);
  }
  return {
    events,
    keep: Buffer.byteLength(text) - Buffer.byteLength(tail),
    lostLine: tail !== "",
  };
}

/**
 * Takes the lock on a session for this process: a file beside it that holds
 * the process's id. A lock whose process is gone, left by a run that
 * stopped, is taken over. Returns a function that gives the lock back, or
 * `undefined` when another process that is still running holds it.
 *
 * @param alive whether a process of that id is running; the composition root asks the system.
 */
export function lockSession(
  sessionsRoot: string,
  projectRoot: string,
  session: string,
  pid: number,
  alive: (pid: number) => boolean,
): (() => void) | undefined {
  const file = join(sessionsFolderOf(sessionsRoot, projectRoot), `${session}.lock`);
  try {
    writeFileSync(file, `${pid}\n`, { flag: "wx", mode: 0o600 });
  } catch {
    const holder = Number(readFileQuietly(file).trim());
    if (Number.isInteger(holder) && holder !== pid && alive(holder)) return undefined;
    writeFileSync(file, `${pid}\n`, { mode: 0o600 });
  }
  return () => {
    try {
      unlinkSync(file);
    } catch {
      // Already gone: nothing to give back.
    }
  };
}

function parsed(line: string): AgentEvent | undefined {
  try {
    const value: unknown = JSON.parse(line);
    if (typeof value !== "object" || value === null || !("id" in value) || !("kind" in value)) {
      return undefined;
    }
    return value as AgentEvent;
  } catch {
    return undefined;
  }
}

function readFileQuietly(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** Decides every saved call of this folder again under `rules`. Reads the files; writes nothing. */
export function trySessions(root: string, project: string, rules: readonly Rule[]): TriedSessions {
  const listed = listSessions(root, project, undefined);
  const sessions = listed.flatMap(({ session, title, unreadable }) => {
    if (unreadable === true) return [];
    const loaded = loadSession(root, project, session);
    if (typeof loaded === "string") return [];
    const calls = tryRules(loaded.events, rules);
    return calls.length === 0 ? [] : [{ session, title, calls }];
  });
  const all = sessions.flatMap(({ calls }) => calls);
  return {
    sessions,
    calls: all.length,
    differ: all.filter(({ differs }) => differs).length,
    unreadable: listed.filter(({ unreadable }) => unreadable === true).length,
  };
}
