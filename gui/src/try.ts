/**
 * What Try in the Rules panel shows (ADR-0027, decision 4): the calls that
 * proposed rules would decide otherwise, by session, newest first, as the
 * agent's `POST /rules/try` answered. Like the other view models these are
 * pure functions and hold no display text.
 */

import type { TriedCall, TriedSessions } from "../../src/core/try-rules.ts";

/** One session's calls as Try lists them. */
export type TryGroup = {
  readonly session: string;
  readonly title: string;
  readonly calls: readonly TriedCall[];
};

/**
 * The sessions with the calls to show, in the agent's order: those that
 * would come out otherwise, or with `all` every call. A session with none to
 * show is left out.
 */
export function groupsOf(tried: TriedSessions, all: boolean): readonly TryGroup[] {
  return tried.sessions.flatMap(({ session, title, calls }) => {
    const shown = all ? calls : calls.filter(({ differs }) => differs);
    return shown.length === 0 ? [] : [{ session, title, calls: shown }];
  });
}

/**
 * Whether the proposed rules would let through a call that was stopped: one
 * you denied, that was denied with nobody to ask, or that a rule denied, and
 * that would now run or be allowed. The change that loosens, shown first in
 * colour.
 */
export function loosens({ happened, now }: TriedCall): boolean {
  const wasDenied =
    (happened.kind === "you" && happened.answer === "deny") ||
    happened.kind === "nobody" ||
    (happened.kind === "rule" && happened.effect === "deny");
  const goesThrough = now.kind === "runs" || (now.kind === "rule" && now.effect === "allow");
  return wasDenied && goesThrough;
}
