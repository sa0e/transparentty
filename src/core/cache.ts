/**
 * The cache markers (ADR-0031): where the harness asks a provider to keep the
 * start of a request, and for how long. Pure: the adapter that takes markers
 * writes them in its provider's own form, and the turn records them.
 */

import type { AgentEvent, EventId } from "./agent-event.ts";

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

/** A lifetime in milliseconds. */
export function lifetimeMs(lifetime: CacheLifetime): number {
  return lifetime === "1h" ? 3_600_000 : 300_000;
}

/** One answered request that asked for the cache, as the preview needs it (ADR-0031, decision 4). */
export type CachedRequest = {
  readonly call: EventId;
  readonly model: string;
  /** What it sent, in order: each item's id, or `id@version` for one sent edited. */
  readonly sent: readonly string[];
  readonly lifetime: CacheLifetime;
  /** When its reply was counted, in milliseconds. */
  readonly at: number;
  /** The input it was counted for: sent at the full price, read and written. */
  readonly total: number;
  /** Of that, what followed its last marker, which no entry holds. */
  readonly tail: number;
};

/** What the fold keeps: each call's model and what it asked to cache, and the requests answered. */
export type CacheRequests = {
  readonly models: ReadonlyMap<EventId, string>;
  readonly asked: ReadonlyMap<
    EventId,
    {
      readonly sent: readonly string[];
      readonly lifetime: CacheLifetime;
      readonly after: readonly CacheMarker[];
    }
  >;
  readonly answered: readonly CachedRequest[];
};

export const NO_CACHE_REQUESTS: CacheRequests = {
  models: new Map(),
  asked: new Map(),
  answered: [],
};

/** Folds the requests that asked for the cache and were counted. */
export function applyCacheEvent(state: CacheRequests, event: AgentEvent): CacheRequests {
  if (event.kind === "model_call_started") {
    return { ...state, models: new Map(state.models).set(event.id, event.model) };
  }
  if (
    event.kind === "context_selected" &&
    event.cache !== undefined &&
    event.parent !== undefined
  ) {
    const versions = new Map((event.edited ?? []).map(({ item, version }) => [item, version]));
    const sent = event.sent.map((id) => itemKey(id, versions.get(id)));
    const { lifetime, after } = event.cache;
    const asked = new Map(state.asked).set(event.parent, { sent, lifetime, after });
    return { ...state, asked };
  }
  if (event.kind === "reply_completed" && event.parent !== undefined) {
    const asked = state.asked.get(event.parent);
    const model = state.models.get(event.parent);
    const { inputTokens, cacheReadTokens = 0, cacheWriteTokens = 0 } = event.usage;
    if (asked === undefined || model === undefined || inputTokens === undefined) return state;
    const { sent, lifetime } = asked;
    const request: CachedRequest = {
      call: event.parent,
      model,
      sent,
      lifetime,
      at: event.time,
      total: inputTokens + cacheReadTokens + cacheWriteTokens,
      tail: inputTokens,
    };
    return { ...state, answered: [...state.answered, request] };
  }
  return state;
}

/** An item as a request sent it: its id, and the version of an edited one. */
export function itemKey(id: EventId, version?: EventId): string {
  return version === undefined ? String(id) : `${id}@${version}`;
}

/** The next request, as the preview compares it with those answered. */
export type NextRequest = {
  readonly model: string;
  /** Its start, the system prompt and tools together, as one text that is the same exactly when they are. */
  readonly start: string;
  readonly sent: readonly string[];
  /** The characters of its start and of each item, in the order sent. */
  readonly startCharacters: number;
  readonly itemCharacters: readonly number[];
};

/** What the next request will likely read from the cache and write to it, in tokens. An estimate. */
export type CachePreview = {
  readonly read: number;
  readonly written: number;
  /** Nothing of its start is likely still kept: every entry's lifetime has run out since it was last used. */
  readonly expired: boolean;
  /** The answered request whose entry it would read, when one matches. */
  readonly from?: EventId;
};

/**
 * Estimates what the next request will read and write (ADR-0031, decision
 * 4), with nothing sent. An earlier request whose items begin the next
 * request's, with the same model and start, and whose entry is still kept,
 * gives what is read exactly: its counted input less what followed its last
 * marker. Without one, the start alone is read while it is kept. The rest is
 * written, in tokens worked out from characters at the ratio of the last
 * such request. `undefined` before any such request was answered.
 */
export function previewCache(
  answered: readonly CachedRequest[],
  startOf: (call: EventId) => string | undefined,
  characters: (key: string) => number,
  next: NextRequest,
  now: number,
): CachePreview | undefined {
  const same = answered.filter(
    ({ call, model }) => model === next.model && startOf(call) === next.start,
  );
  const latest = same.at(-1);
  if (latest === undefined) return undefined;
  const measured = latest.sent.reduce((sum, key) => sum + characters(key), next.startCharacters);
  const ratio = measured === 0 ? 0 : latest.total / measured;
  // An entry is kept while its lifetime has not run out since a request last used it.
  const lastUse = (request: CachedRequest) =>
    Math.max(...same.filter((other) => begins(request.sent, other.sent)).map(({ at }) => at));
  const kept = (request: CachedRequest) => now - lastUse(request) < lifetimeMs(request.lifetime);
  const startKept = same.some((request) => now - request.at < lifetimeMs(request.lifetime));
  const best = same
    .filter((request) => kept(request) && begins(request.sent, next.sent))
    .reduce<CachedRequest | undefined>(
      (longest, request) =>
        longest === undefined || request.sent.length > longest.sent.length ? request : longest,
      undefined,
    );
  const after = (from: number) =>
    next.itemCharacters.slice(from).reduce((sum, count) => sum + count, 0);
  if (best !== undefined) {
    const read = best.total - best.tail;
    return {
      read,
      written: Math.round(ratio * after(best.sent.length)),
      expired: false,
      from: best.call,
    };
  }
  const start = startKept ? Math.round(ratio * next.startCharacters) : 0;
  const all = Math.round(ratio * (next.startCharacters + after(0)));
  return { read: start, written: Math.max(0, all - start), expired: !startKept };
}

/** Whether one list of items begins another. */
function begins(prefix: readonly string[], list: readonly string[]): boolean {
  return prefix.length <= list.length && prefix.every((key, index) => list[index] === key);
}
