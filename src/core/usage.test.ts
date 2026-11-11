import { describe, expect, test } from "bun:test";
import { mergeUsage } from "./usage.ts";

describe("mergeUsage", () => {
  test("a count the later update reports replaces the earlier one", () => {
    const merged = mergeUsage({ inputTokens: 15, outputTokens: 6 }, { outputTokens: 24 });

    expect(merged.outputTokens).toBe(24);
  });

  test("a count the later update does not report keeps its earlier value", () => {
    const merged = mergeUsage(
      { inputTokens: 15, cacheReadTokens: 100 },
      { outputTokens: 24, cacheReadTokens: undefined },
    );

    expect(merged.inputTokens).toBe(15);
    expect(merged.cacheReadTokens).toBe(100);
  });

  test("a reported zero replaces an earlier count", () => {
    expect(mergeUsage({ thinkingTokens: 13 }, { thinkingTokens: 0 }).thinkingTokens).toBe(0);
  });

  test("a count neither update reports stays unreported", () => {
    const merged = mergeUsage({ inputTokens: 15 }, { outputTokens: 24 });

    expect(merged.thinkingTokens).toBeUndefined();
    expect(merged.cacheWriteTokens).toBeUndefined();
  });
});
