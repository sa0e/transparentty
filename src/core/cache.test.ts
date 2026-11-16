import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "./agent-event.ts";
import {
  applyCacheEvent,
  type CachedRequest,
  cacheMarkersOf,
  NO_CACHE_REQUESTS,
  previewCache,
} from "./cache.ts";

describe("cacheMarkersOf", () => {
  test("marks the end of the system prompt and the last block sent", () => {
    expect(cacheMarkersOf([3, 7, 12], true)).toEqual(["system", 12]);
  });

  test("marks only the last block when there is no system prompt, and nothing when nothing is sent", () => {
    expect(cacheMarkersOf([3, 7], false)).toEqual([7]);
    expect(cacheMarkersOf([], true)).toEqual(["system"]);
    expect(cacheMarkersOf([], false)).toEqual([]);
  });
});

describe("applyCacheEvent", () => {
  test("keeps each request that asked for the cache once it is counted, its edited items by version", () => {
    const at = (id: number, time: number, parent?: number) => ({
      id,
      time,
      ...(parent === undefined ? {} : { parent }),
    });
    const events: AgentEvent[] = [
      {
        ...at(1, 0),
        kind: "model_call_started",
        provider: "p",
        model: "m",
        maxTokens: 1,
        settings: {},
        reasoning: "while_unchanged",
      },
      {
        ...at(2, 0, 1),
        kind: "context_selected",
        sent: [5, 6],
        edited: [{ item: 6, version: 9 }],
        omitted: [],
        cache: { lifetime: "5m", after: ["system", 6] },
      },
      {
        ...at(3, 1000, 1),
        kind: "reply_completed",
        stop: "end",
        stopReason: "end_turn",
        model: "m",
        usage: { inputTokens: 4, cacheReadTokens: 2000, cacheWriteTokens: 300 },
      },
      // A call that asked for no cache is not kept.
      {
        ...at(4, 0),
        kind: "model_call_started",
        provider: "q",
        model: "n",
        maxTokens: 1,
        settings: {},
        reasoning: "never",
      },
      { ...at(5, 0, 4), kind: "context_selected", sent: [5], omitted: [] },
      {
        ...at(6, 2000, 4),
        kind: "reply_completed",
        stop: "end",
        stopReason: "stop",
        model: "n",
        usage: { inputTokens: 40 },
      },
    ];
    expect(events.reduce(applyCacheEvent, NO_CACHE_REQUESTS).answered).toEqual([
      { call: 1, model: "m", sent: ["5", "6@9"], lifetime: "5m", at: 1000, total: 2304, tail: 4 },
    ]);
  });
});

describe("previewCache", () => {
  // One answered request: tools and system of 1,000 characters, two items of 100 each, counted at 1,200 tokens.
  const first: CachedRequest = {
    call: 10,
    model: "m",
    sent: ["1", "2"],
    lifetime: "5m",
    at: 0,
    total: 1200,
    tail: 4,
  };
  const start = () => "start";
  const sizes = (key: string) =>
    key.startsWith("1") || key.startsWith("2") || key.startsWith("3") ? 100 : 0;
  const next = (sent: string[], itemCharacters: number[]) => ({
    model: "m",
    start: "start",
    sent,
    startCharacters: 1000,
    itemCharacters,
  });

  test("reads what an earlier request wrote when its items begin the next one's, and writes the rest", () => {
    const preview = previewCache(
      [first],
      start,
      sizes,
      next(["1", "2", "3"], [100, 100, 100]),
      60_000,
    );
    // 1,200 tokens for 1,200 characters: one token a character.
    expect(preview).toEqual({ read: 1196, written: 100, expired: false, from: 10 });
  });

  test("reads only the start once an earlier item is edited, and writes everything after it", () => {
    const preview = previewCache(
      [first],
      start,
      sizes,
      next(["1@7", "2", "3"], [100, 100, 100]),
      60_000,
    );
    expect(preview).toEqual({ read: 1000, written: 300, expired: false });
  });

  test("says the start has likely gone once its lifetime ran out since it was last used, unless it was kept an hour", () => {
    const later = next(["1", "2", "3"], [100, 100, 100]);
    expect(previewCache([first], start, sizes, later, 6 * 60_000)).toEqual({
      read: 0,
      written: 1300,
      expired: true,
    });
    expect(
      previewCache([{ ...first, lifetime: "1h" }], start, sizes, later, 6 * 60_000),
    ).toMatchObject({ read: 1196, expired: false });
    // A request that read the entry since kept it alive.
    const again: CachedRequest = { ...first, call: 11, sent: ["1", "2"], at: 4 * 60_000 };
    expect(previewCache([first, again], start, sizes, later, 6 * 60_000)).toMatchObject({
      read: 1196,
      expired: false,
    });
  });

  test("has nothing to go by for another model or another start", () => {
    expect(
      previewCache([first], start, sizes, { ...next(["1"], [100]), model: "other" }, 0),
    ).toBeUndefined();
    expect(previewCache([first], () => "other", sizes, next(["1"], [100]), 0)).toBeUndefined();
  });
});
