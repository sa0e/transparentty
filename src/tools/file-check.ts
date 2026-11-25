/**
 * What the file tools share: a file's hash, its text, the check that a path
 * is a regular file, and the edit check, which refuses to change a file the
 * model has not seen as it now is (ADR-0025, decision 4).
 */

import { createHash } from "node:crypto";
import type { RunContext } from "../core/tool.ts";

/** A SHA-256 of a file's bytes, as hex (ADR-0025, decision 14). */
export function sha256Of(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** A file's text, or nothing when it is not UTF-8 text or holds NUL characters. */
export function textOf(bytes: Uint8Array): string | undefined {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return text.includes("\u0000") ? undefined : text;
  } catch {
    return undefined;
  }
}

/**
 * Why what is at a path cannot be read or written as a file, or `undefined`
 * when it can. Only a regular file can: a named pipe would hold the read
 * until some other program wrote to it and closed it, and a stop cannot end
 * that wait.
 */
export function notAFile(
  facts: { isDirectory(): boolean; isFile(): boolean },
  shown: string,
): string | undefined {
  if (facts.isDirectory()) return `${shown} is a folder, not a file.`;
  if (!facts.isFile()) return `${shown} is not a regular file.`;
  return undefined;
}

/**
 * Why a file that is there may not be changed, or `undefined` when it may:
 * this conversation must have read or written it, and it must not have
 * changed since, by anyone: the user's editor, another conversation, a command.
 */
export function notAsSeen(
  shown: string,
  canonical: string,
  sha256: string,
  context: RunContext,
): string | undefined {
  const seen = context.seen(canonical);
  if (seen === undefined) {
    return `${shown} has not been read in this conversation. Read it with read_file before changing it.`;
  }
  return seen === sha256
    ? undefined
    : `${shown} changed since you last read it. Read it again before changing it.`;
}

/**
 * What the model wrote, in a file's own line endings: where the file ends
 * its lines with `\r\n` and the model wrote `\n` alone, as models do, each
 * `\n` becomes `\r\n`, so an edit or a write keeps the file's endings.
 * Git for Windows checks files out so by default (ADR-0058).
 */
export function inEndingsOf(file: string, given: string): string {
  return file.includes("\r\n") && !given.includes("\r") ? given.replaceAll("\n", "\r\n") : given;
}
