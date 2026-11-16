import { describe, expect, test } from "bun:test";
import { cacheMarkersOf } from "./cache.ts";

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
