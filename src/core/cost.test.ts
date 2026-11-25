import { describe, expect, test } from "bun:test";
import { costOf, type ModelPrice, type PriceTable, priceOf } from "./cost.ts";

const OPUS: ModelPrice = {
  model: "claude-opus-5-5",
  rates: { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 },
};
const HAIKU: ModelPrice = {
  model: "claude-haiku-5-5",
  rates: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite5m: 0.125, cacheWrite1h: 0.2 },
  longPrompt: {
    above: 100_000,
    rates: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite5m: 0.625, cacheWrite1h: 1 },
  },
};
const CARBON = { input: 2, output: 10, cacheRead: 0.1 };
const TABLE: PriceTable = {
  asOf: "2026-11-24",
  source: "https://example.com/pricing",
  unlisted: "unknown",
  models: [
    OPUS,
    HAIKU,
    { model: "claude-haiku-4-5", rates: { input: 1, output: 5, cacheRead: 0.1 } },
    { model: "gemini-4-carbon", rates: CARBON },
    {
      model: "gemini-4-carbon",
      from: "2026-12-01T00:00:00Z",
      rates: { input: 4, output: 20, cacheRead: 0.2 },
    },
  ],
};
const NOW = Date.parse("2026-11-24T14:00:00Z");

describe("priceOf", () => {
  test("finds a model by its id, or by its id without a date", () => {
    expect(priceOf(TABLE, "claude-opus-5-5", NOW)).toBe(OPUS);
    expect(priceOf(TABLE, "claude-haiku-4-5-20251001", NOW)).toEqual({
      model: "claude-haiku-4-5",
      rates: { input: 1, output: 5, cacheRead: 0.1 },
    });
  });

  test("takes the price in force at the call's time", () => {
    expect(priceOf(TABLE, "gemini-4-carbon", NOW)).toEqual({
      model: "gemini-4-carbon",
      rates: CARBON,
    });
    const december = priceOf(TABLE, "gemini-4-carbon", Date.parse("2026-12-01T00:00:00Z"));
    expect(december === "free" ? undefined : december?.rates.input).toBe(4);
  });

  test("knows no price for a model its table lacks, unless the table says it is free", () => {
    expect(priceOf(TABLE, "claude-mythos-5-2", NOW)).toBeUndefined();
    expect(priceOf({ ...TABLE, unlisted: "free", models: [] }, "qwen3-coder", NOW)).toBe("free");
  });
});

describe("costOf", () => {
  test("prices each kind of token at its own rate, thinking inside the output", () => {
    const cost = costOf(
      {
        inputTokens: 1_000,
        cacheReadTokens: 100_000,
        cacheWriteTokens: 30_000,
        cacheWrite1hTokens: 10_000,
        outputTokens: 2_000,
        thinkingTokens: 1_500,
      },
      OPUS,
    );
    expect(cost?.input).toBeCloseTo(0.004, 9);
    expect(cost?.cacheRead).toBeCloseTo(0.02, 9);
    expect(cost?.cacheWrite).toBeCloseTo(20_000 * 5e-6 + 10_000 * 8e-6, 9);
    expect(cost?.output).toBeCloseTo(0.04, 9);
    expect(cost?.total).toBeCloseTo(0.004 + 0.02 + 0.18 + 0.04, 9);
    // Reads would have cost $0.40 at the full price and cost $0.02; the writes cost $0.06 above it.
    expect(cost?.cacheSaved).toBeCloseTo(0.4 - 0.02 - (0.18 - 0.12), 9);
  });

  test("charges a long prompt's rates for the whole call once its whole input is over the line", () => {
    const at = (sent: number) => costOf({ inputTokens: sent, cacheReadTokens: 50_000 }, HAIKU);
    expect(at(50_000)?.input).toBeCloseTo(50_000 * 0.1e-6, 12);
    expect(at(50_001)?.input).toBeCloseTo(50_001 * 0.5e-6, 12);
    expect(at(50_001)?.cacheRead).toBeCloseTo(50_000 * 0.05e-6, 12);
  });

  test("charges the input price for a cache write the table gives no rate for", () => {
    const cost = costOf(
      { inputTokens: 0, cacheWriteTokens: 1_000_000 },
      TABLE.models[2] as ModelPrice,
    );
    expect(cost?.cacheWrite).toBeCloseTo(1, 9);
  });

  test("has no cost for a call the provider counted nothing of", () => {
    expect(costOf({}, OPUS)).toBeUndefined();
    expect(costOf({ outputTokens: 0 }, OPUS)?.total).toBe(0);
  });
});
