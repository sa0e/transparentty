/**
 * A project's saved sessions (ADR-0028): listed for the page, one loaded back
 * into a log, and a lock that keeps a second run off a session. Each session
 * is its file, `<session>.jsonl`, in the project's folder of sessions.
 */

import { Buffer } from "node:buffer";
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentEvent } from "../core/agent-event.ts";
import type { Rule } from "../core/rules.ts";
import { type SessionSummary, summaryOf } from "../core/session.ts";
import { type TriedSessions, tryRules } from "../core/try-rules.ts";
import { sessionsFolderOf } from "./session-file.ts";

const SUFFIX = ".jsonl";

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
  const folder = sessionsFolderOf(sessionsRoot, projectRoot);
  let names: string[];
  try {
    names = readdirSync(folder).filter((name) => name.endsWith(SUFFIX));
  } catch {
    return [];
  }
  return names
    .flatMap((name): SessionSummary[] => {
      const session = name.slice(0, -SUFFIX.length);
      const loaded = loadSession(sessionsRoot, projectRoot, session);
      // A link that leads nowhere, or a file removed since the folder was read, has no size or time.
      const stat = statQuietly(join(folder, name));
      const common = { session, bytes: stat.size, open: session === open };
      // A file that cannot be read back is listed as such, not hidden.
      const unreadable = (): SessionSummary[] => {
        const at = stat.mtimeMs;
        const blank = { title: "", conversations: 0, prompts: 0, started: at, lastUsed: at };
        return [{ ...common, ...blank, unreadable: true }];
      };
      if (typeof loaded === "string") return unreadable();
      try {
        return [{ ...common, ...summaryOf(loaded.events) }];
      } catch {
        // Lines that look like events but lack what a summary reads, as a hand-edited file may.
        return unreadable();
      }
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
  let text: string;
  try {
    text = readFileSync(
      join(sessionsFolderOf(sessionsRoot, projectRoot), `${session}${SUFFIX}`),
      "utf8",
    );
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
  const folder = sessionsFolderOf(sessionsRoot, projectRoot);
  const file = join(folder, `${session}.lock`);
  // A project's first session is locked before its file makes the folder.
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
  } catch {
    // Left for the session's own file to report.
  }
  try {
    writeFileSync(file, `${pid}\n`, { flag: "wx", mode: 0o600 });
  } catch {
    // An empty lock, or one that names no process, is stale: a process id is never 0, and `kill(0)` signals our own group.
    const holder = Number(readFileQuietly(file).trim());
    if (Number.isInteger(holder) && holder > 0 && holder !== pid && alive(holder)) return undefined;
    try {
      writeFileSync(file, `${pid}\n`, { mode: 0o600 });
    } catch {
      // A folder that cannot be written holds no lock of ours.
      return undefined;
    }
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

function statQuietly(file: string): { readonly size: number; readonly mtimeMs: number } {
  try {
    return statSync(file);
  } catch {
    return { size: 0, mtimeMs: 0 };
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
