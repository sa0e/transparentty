/**
 * A project's saved sessions (ADR-0028): listed for the page, one loaded back
 * into a log, and a lock that keeps a second run off a session. Each session
 * is its file, `<session>.jsonl`, in the project's folder of sessions; the
 * name the user gave it, if any, is a small file beside it, `<session>.name`
 * (ADR-0057), which goes where the session goes.
 */

import { Buffer } from "node:buffer";
import {
  existsSync,
  lstatSync,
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
import { nameOf } from "../core/command.ts";
import type { Rule } from "../core/rules.ts";
import { type SessionSummary, summaryOf } from "../core/session.ts";
import { type TriedSessions, tryRules } from "../core/try-rules.ts";
import { codeOf } from "./session-file.ts";

const SUFFIX = ".jsonl";
const NAMED = ".name";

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

/**
 * Every function here takes a session's place: the folder of the sessions
 * folder that holds one project's sessions, `sessionsFolderOf(root, folder)`
 * for a session that works in `folder`, or `placeOfSession` for one known by
 * its name alone (ADR-0034: each session has its own folder).
 */

/** The place that holds a session, open or closed, among every project's; `undefined` when none has it. */
export function placeOfSession(sessionsRoot: string, session: string): string | undefined {
  return placesIn(sessionsRoot).find((place) => sessionFileOf(place, session) !== undefined);
}

/** Every saved session of every folder, most recently used first, each naming the folder it works in. */
export function listEverySession(sessionsRoot: string, open: string | undefined): SessionSummary[] {
  return placesIn(sessionsRoot)
    .flatMap((place) => listIn(place, open))
    .sort((a, b) => b.lastUsed - a.lastUsed);
}

/** Every closed session of every folder, most recently used first. */
export function listEveryClosedSession(sessionsRoot: string): SessionSummary[] {
  return placesIn(sessionsRoot)
    .flatMap((place) => listClosedSessions(place))
    .sort((a, b) => b.lastUsed - a.lastUsed);
}

/** The places in the sessions folder: one folder a project. */
function placesIn(sessionsRoot: string): string[] {
  try {
    return readdirSync(sessionsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(sessionsRoot, entry.name));
  } catch {
    return [];
  }
}

/** Every saved session of the project, most recently used first; none when it has no folder yet. */
export function listSessions(place: string, open: string | undefined): SessionSummary[] {
  return listIn(place, open);
}

/** Every closed session of the project, most recently used first. */
export function listClosedSessions(place: string): SessionSummary[] {
  return listIn(join(place, ARCHIVED), undefined);
}

/**
 * Closes a session: its file moves into the archived folder (made, the
 * user's alone, when missing) and leaves the strip. Returns where it now is;
 * `undefined` when there is no such session.
 */
export function archiveSession(place: string, session: string): string | undefined {
  mkdirSync(join(place, ARCHIVED), { recursive: true, mode: 0o700 });
  return movedWithName(place, join(place, ARCHIVED), session);
}

/** Reopens a closed session: its file moves back. Returns where it now is; `undefined` when none is closed by that name. */
export function unarchiveSession(place: string, session: string): string | undefined {
  return movedWithName(join(place, ARCHIVED), place, session);
}

/** Deletes a closed session's file for good, and its name. Returns the file it was; `undefined` when none is closed by that name. */
export function deleteClosedSession(place: string, session: string): string | undefined {
  const file = join(place, ARCHIVED, `${session}${SUFFIX}`);
  try {
    unlinkSync(file);
  } catch {
    return undefined;
  }
  quietly(() => unlinkSync(join(place, ARCHIVED, `${session}${NAMED}`)));
  return file;
}

/** A session's file moved from one folder to another, and its name with it; `undefined` when it did not move. */
function movedWithName(from: string, to: string, session: string): string | undefined {
  const file = moved(join(from, `${session}${SUFFIX}`), join(to, `${session}${SUFFIX}`));
  if (file !== undefined) {
    quietly(() => renameSync(join(from, `${session}${NAMED}`), join(to, `${session}${NAMED}`)));
  }
  return file;
}

/** What naming a session came to: the file its name is kept in, or why it was not named. */
export type Naming =
  | { readonly file: string }
  | "unknown_session"
  | "no_change"
  | { readonly unwritable: string };

/**
 * Gives a session the name, as `nameOf` gives it, or takes its name away with
 * the empty one: written whole to a file beside it, then put in place, so a
 * run that stops halfway leaves the old name or the new.
 */
export function nameSession(place: string, session: string, name: string): Naming {
  const file = sessionFileOf(place, session);
  if (file === undefined) return "unknown_session";
  const named = `${file.slice(0, -SUFFIX.length)}${NAMED}`;
  if ((nameIn(named) ?? "") === name) return "no_change";
  const written = `${named}.new`;
  try {
    if (name === "") unlinkSync(named);
    else {
      // One left by a run that stopped is cleared first, whatever it is, as a write to a named pipe would wait for good.
      quietly(() => unlinkSync(written));
      writeFileSync(written, `${name}\n`, { flag: "wx", mode: 0o600 });
      renameSync(written, named);
    }
  } catch (error) {
    return { unwritable: `${named} cannot be written (${codeOf(error)})` };
  }
  return { file: named };
}

/** The name the user gave a session, wherever it is; `undefined` when it has none. */
export function sessionNameOf(place: string, session: string): string | undefined {
  const file = sessionFileOf(place, session);
  return file === undefined ? undefined : nameIn(`${file.slice(0, -SUFFIX.length)}${NAMED}`);
}

/** The name kept in a file, read as a name sent in a command is; nothing when it is missing, large or no name. */
function nameIn(file: string): string | undefined {
  try {
    const found = statSync(file);
    if (!found.isFile() || found.size > 1024) return undefined;
    const name = nameOf(readFileSync(file, "utf8"));
    return name === "" ? undefined : name;
  } catch {
    return undefined;
  }
}

/** Does something to a file that may not be there; nothing is lost when it fails. */
function quietly(change: () => void): void {
  try {
    change();
  } catch {
    // Nothing there to change.
  }
}

/** A session's file, on the strip or closed; `undefined` when the project has no session by that name. */
export function sessionFileOf(place: string, session: string): string | undefined {
  const name = `${session}${SUFFIX}`;
  return [join(place, name), join(place, ARCHIVED, name)].find((file) => existsSync(file));
}

/** Whether a process other than this one, still running, holds a session's lock. */
export function lockedElsewhere(
  place: string,
  session: string,
  pid: number,
  alive: (pid: number) => boolean,
): boolean {
  const lock = join(place, `${session}.lock`);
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
      const found = sizeAndTime(join(folder, name));
      // A name gone since the folder was read, moved or deleted by another run, is no session.
      if (found === undefined) return [];
      const given = nameIn(join(folder, `${session}${NAMED}`));
      const common = {
        session,
        bytes: found.bytes,
        open: session === open,
        ...(given === undefined ? {} : { name: given }),
      };
      // A file that cannot be read back is listed as such, not hidden.
      if (typeof loaded === "string") {
        const { at } = found;
        const blank = { title: "", conversations: 0, prompts: 0, started: at, lastUsed: at };
        return [{ ...common, ...blank, unreadable: true }];
      }
      return [{ ...common, ...summaryOf(loaded.events) }];
    })
    .sort((a, b) => b.lastUsed - a.lastUsed);
}

/**
 * A listed name's size and when it last changed. A link whose file is gone
 * has no size, only the link's own time; a name that is gone too has neither.
 */
function sizeAndTime(file: string): { readonly bytes: number; readonly at: number } | undefined {
  try {
    const { size, mtimeMs } = statSync(file);
    return { bytes: size, at: mtimeMs };
  } catch {
    try {
      return { bytes: 0, at: lstatSync(file).mtimeMs };
    } catch {
      return undefined;
    }
  }
}

/**
 * Reads a saved session back. A half-written last line, left by a run that
 * stopped while writing, is left out; any other line that is not an event,
 * or ids out of order, make the file unreadable.
 */
export function loadSession(place: string, session: string): Loaded | LoadFailure {
  return loadFile(join(place, `${session}${SUFFIX}`));
}

function loadFile(file: string): Loaded | LoadFailure {
  if (!isRegularFile(file)) return "unknown_session";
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

/** What taking a session's lock came to. */
export type Lock =
  /** The lock is this process's; `release` gives it back. */
  | { readonly kind: "taken"; readonly release: () => void }
  /** Another process that is still running holds it. */
  | { readonly kind: "held" }
  /** No lock can be made there, and `why` names the file and the cause. */
  | { readonly kind: "none"; readonly why: string };

/**
 * Takes the lock on a session for this process: a file beside it that holds
 * the process's id. The place is made first (the user's alone), since a
 * folder's first session takes its lock before its own file makes the folder.
 * A lock whose process is gone, left by a run that stopped, is taken over, and
 * so is one that holds no process's id. Gives the lock with the function
 * that gives it back; says when another process that is still running holds
 * it; and says why when no lock can be made there.
 *
 * @param alive whether a process of that id is running; the composition root asks the system.
 */
export function lockSession(
  place: string,
  session: string,
  pid: number,
  alive: (pid: number) => boolean,
): Lock {
  const file = join(place, `${session}.lock`);
  try {
    mkdirSync(place, { recursive: true, mode: 0o700 });
  } catch {
    // Left to the session's file, whose failure names the folder that cannot be made.
  }
  try {
    writeFileSync(file, `${pid}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    // Only a lock that is there already may be held; any other failure leaves no lock to take.
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) {
      return { kind: "none", why: `${file} cannot be written (${codeOf(error)})` };
    }
    // Something other than a regular file is not taken over: a write to a named pipe would wait for good.
    if (otherThanAFileAt(file)) {
      return { kind: "none", why: `${file} is not a regular file` };
    }
    const holder = Number(readFileQuietly(file).trim());
    if (Number.isInteger(holder) && holder > 0 && holder !== pid && alive(holder)) {
      return { kind: "held" };
    }
    try {
      writeFileSync(file, `${pid}\n`, { mode: 0o600 });
    } catch (thrown) {
      return { kind: "none", why: `${file} cannot be written (${codeOf(thrown)})` };
    }
  }
  const release = () => {
    try {
      unlinkSync(file);
    } catch {
      // Already gone: nothing to give back.
    }
  };
  return { kind: "taken", release };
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
  if (!isRegularFile(file)) return "";
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** Decides every saved call of this folder again under `rules`. Reads the files; writes nothing. */
export function trySessions(place: string, rules: readonly Rule[]): TriedSessions {
  const listed = listSessions(place, undefined);
  const sessions = listed.flatMap(({ session, title, unreadable }) => {
    if (unreadable === true) return [];
    const loaded = loadSession(place, session);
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

/** Whether a regular file is at `file`: a named pipe in its place would hold a read or a write for good. */
function isRegularFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Whether something other than a regular file is at `file`, in one look, so a
 * lock given back meanwhile reads as gone, not as something else.
 */
function otherThanAFileAt(file: string): boolean {
  try {
    return !statSync(file).isFile();
  } catch {
    return false;
  }
}
