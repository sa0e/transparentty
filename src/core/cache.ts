/**
 * The cache markers (ADR-0031): where the harness asks a provider to keep the
 * start of a request, and for how long. Pure: the adapter that takes markers
 * writes them in its provider's own form, and the turn records them.
 */

import type { EventId } from "./agent-event.ts";

/** How long a provider keeps what a marker asks for: its 5 minutes, or an hour. */
export type CacheLifetime = "5m" | "1h";

/** A conversation's lifetime until the user chooses another (ADR-0031, decision 2). */
export const DEFAULT_LIFETIME: CacheLifetime = "5m";

/** Where a marker stands: after the system prompt, or on an item of the history, by its id. */
export type CacheMarker = "system" | EventId;

/**
 * The two markers (ADR-0031, decision 1): after the system prompt, the start
 * every conversation and split with the same tools and prompt shares; and on
 * the last block sent, so the next request reads what this one wrote. A
 * request with no system prompt has only the second; one with nothing sent,
 * none.
 */
export function cacheMarkersOf(
  sent: readonly EventId[],
  hasSystem: boolean,
): readonly CacheMarker[] {
  const last = sent.at(-1);
  return [...(hasSystem ? ["system" as const] : []), ...(last === undefined ? [] : [last])];
}
