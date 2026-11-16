/**
 * A project's saved sessions (ADR-0028): listed for the page, one loaded back
 * into a log, and a lock that keeps a second run off a session. Each session
 * is its file, `<session>.jsonl`, in the project's folder of sessions.
 */

import { Buffer } from "node:buffer";
import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentEvent } from "../core/agent-event.ts";
import type { Rule } from "../core/rules.ts";
import { type SessionSummary, summaryOf } from "../core/session.ts";
import { type TriedCall, tryRules } from "../core/try-rules.ts";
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

/** Proposed rules tried against this folder's saved sessions (ADR-0027, decision 4). */
export type TriedSessions = {
  /** Each session that holds a call, most recently used first, with its calls in order. */
  readonly sessions: ReadonlyArray<{
    readonly session: string;
    readonly title: string;
    readonly calls: readonly TriedCall[];
  }>;
  /** How many calls were tried, and how many would come out otherwise. */
  readonly calls: number;
  readonly differ: number;
  /** Sessions whose file cannot be read back, and so were not tried. */
  readonly unreadable: number;
};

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
