/**
 * A session on disk (ADR-0027): one run's event log, one event a line, in a
 * file of its own under the user's sessions folder. The log stays in memory;
 * this keeps a copy of every event, written as it is appended, so a crash
 * loses at most the line being written.
 *
 * Writes are synchronous on purpose: a line is on disk before the next event
 * is recorded. The folder is the user's alone (mode 700) and so is the file
 * (600): the log never holds a key or the token, but it holds what the tools
 * read and what commands printed.
 */

import { createHash, randomBytes } from "node:crypto";
import { closeSync, ftruncateSync, mkdirSync, openSync, writeSync } from "node:fs";
import { basename, join } from "node:path";
import type { AgentEvent, EventId } from "../core/agent-event.ts";
import type { EventLog } from "../core/event-log.ts";

/** A session's id: the time it began in UTC, so ids sort, and four random characters. */
export function newSessionId(now: Date = new Date(), random = randomBytes(3)): string {
  const time = now.toISOString().slice(0, 19).replaceAll(":", "-");
  const tail = random.readUIntBE(0, 3).toString(36).padStart(4, "0").slice(-4);
  return `${time}Z-${tail}`;
}

/**
 * The name of a project's folder of sessions: the project folder's own name,
 * and six characters of a hash of its whole path, so that two projects of the
 * same name stay apart (the owner's choice).
 */
export function projectFolderName(projectRoot: string): string {
  const name = basename(projectRoot).replaceAll(/[^A-Za-z0-9._-]/g, "_") || "root";
  const hash = createHash("sha256").update(projectRoot).digest("hex").slice(0, 6);
  return `${name}-${hash}`;
}

export type SessionFile = {
  readonly session: string;
  /** The file's absolute path. */
  readonly file: string;
  /**
   * Writes the events already in the log after `after`, then every event as
   * it is appended, until `close`. A file opened again follows from its last
   * event, so nothing is written twice.
   */
  follow(log: EventLog, after?: EventId): void;
  /** Stops following and closes the file. */
  close(): void;
};

/** The place in the sessions folder that holds the chats (ADR-0054); a project's place is always `name-<hash>`. */
export const CHATS = "chats";

/** The folder that holds one project's sessions, or, with no project, the chats. */
export function sessionsFolderOf(sessionsRoot: string, projectRoot: string | undefined): string {
  return join(sessionsRoot, projectRoot === undefined ? CHATS : projectFolderName(projectRoot));
}

/** Why writing stopped: the system's code, and the last event that reached the file. */
export type WriteFailure = { readonly code: string; readonly after: EventId };

/**
 * Makes the project's folder if need be and creates the session's file, which
 * must not exist yet: two runs never share a file by accident. With `keep`,
 * opens a saved session's file instead, to be added to after its first
 * `keep` bytes, its whole lines: a half-written last line is cut off, so the
 * next event does not join it.
 *
 * @throws the system's error when the folder cannot be made or the file
 *   created, or, with `keep`, when the file is not there.
 * @param failed told once, outside the log's own call, when a write fails;
 *   nothing is written after it.
 */
export function createSessionFile(
  sessionsRoot: string,
  projectRoot: string | undefined,
  session: string,
  failed: (failure: WriteFailure) => void,
  keep?: number,
): SessionFile {
  const folder = sessionsFolderOf(sessionsRoot, projectRoot);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, `${session}.jsonl`);
  // "r+" never makes a file, so a session that is not there fails here.
  const fd = keep === undefined ? openSync(file, "wx", 0o600) : openSync(file, "r+");
  if (keep !== undefined) ftruncateSync(fd, keep);
  let offset = keep ?? 0;
  let unsubscribe = (): void => {};
  let closed = false;
  // Closed once only: once closed, the system hands its number to the next file or socket opened.
  const closeOnce = (): void => {
    if (closed) return;
    closed = true;
    closeQuietly(fd);
  };
  const write = lineWriter(
    (line) => {
      offset += writeSync(fd, line, offset);
    },
    (failure) => {
      closeOnce();
      failed(failure);
    },
  );
  return {
    session,
    file,
    follow(log, after = 0) {
      for (const event of log.since(after)) write(event);
      unsubscribe = log.subscribe(write);
    },
    close() {
      unsubscribe();
      closeOnce();
    },
  };
}

/**
 * Writes each event it is given as one line, until a write fails. Then it
 * writes nothing more, and tells `failed` once, outside the log's own call,
 * since a listener may not append to the log.
 */
export function lineWriter(
  write: (line: string) => void,
  failed: (failure: WriteFailure) => void,
): (event: AgentEvent) => void {
  let written: EventId = 0;
  let broken = false;
  return (event) => {
    if (broken) return;
    try {
      // JSON never holds a raw line break, so one line is one event.
      write(`${JSON.stringify(event)}\n`);
      written = event.id;
    } catch (error) {
      broken = true;
      const failure = { code: codeOf(error), after: written };
      queueMicrotask(() => failed(failure));
    }
  };
}

function closeQuietly(fd: number): void {
  try {
    closeSync(fd);
  } catch {
    // Already closed, or the disk is gone: nothing more to do.
  }
}

/** The system's code for a failure, such as `ENOSPC`, without the message, which names paths. */
export function codeOf(error: unknown): string {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : "an unknown error";
}
