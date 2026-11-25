/**
 * What the box a name is edited in does, in the place of what it names: an
 * agent in the Session panel, and a session's tab. Enter keeps the name
 * typed, as leaving the box does; Escape gives it up. The empty name takes
 * the name away. Pure, so the keys are tested without a page.
 */

import { nameOf } from "../../src/core/command.ts";

/** What a key pressed in the box does: keep the name typed, give it up, or nothing of the box's. */
export function nameKey(key: string, composing: boolean): "keep" | "cancel" | undefined {
  if (composing) return undefined;
  if (key === "Enter") return "keep";
  if (key === "Escape") return "cancel";
  return undefined;
}

/**
 * The name to send for what was typed, as the harness will keep it; nothing
 * when it would change nothing: the name it has, or, with none, the words
 * that name it now (`shown`), which the box begins with. One that is no name
 * goes as it was typed, so the harness refuses it and says why.
 */
export function renameTo(
  typed: string,
  current: string | undefined,
  shown: string,
): string | undefined {
  if (current === undefined && typed === shown) return undefined;
  const name = nameOf(typed) ?? typed;
  return name === (current ?? "") ? undefined : name;
}
