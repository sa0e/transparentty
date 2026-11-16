/**
 * What the file tools share: a file's hash, its text, and the edit check,
 * which refuses to change a file the model has not seen as it now is
 * (ADR-0025, decision 4).
 */

import { createHash } from "node:crypto";
import type { RunContext } from "../core/tool.ts";

/** A SHA-256 of a file's bytes, as hex (ADR-0025, decision 14). */
export function sha256Of(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * A file's text, or nothing when it is not UTF-8 text or holds NUL characters.
 * A byte order mark at its start is kept as the text's first character, so an
 * edit writes it back and a write that drops it shows in the diff.
 */
export function textOf(bytes: Uint8Array): string | undefined {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return text.includes("\u0000") ? undefined : text;
  } catch {
    return undefined;
  }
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
  if (seen === undefined) return notSeen(shown, canonical, context);
  return seen === sha256
    ? undefined
    : `${shown} changed since you last read it. Read it again before changing it.`;
}

/**
 * Why a file that is there may not be changed before it is even read, or
 * `undefined` when this conversation has read or written it. Asked first, so
 * a file never seen is refused without reading it whole.
 */
export function notSeen(shown: string, canonical: string, context: RunContext): string | undefined {
  return context.seen(canonical) === undefined
    ? `${shown} has not been read in this conversation. Read it with read_file before changing it.`
    : undefined;
}
