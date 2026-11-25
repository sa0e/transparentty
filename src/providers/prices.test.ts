import { describe, expect, test } from "bun:test";
import { recording } from "../../test/fixtures/wire.ts";
import { costOf, type PriceTable, priceOf } from "../core/cost.ts";
import { ANTHROPIC_PRICES } from "./anthropic/prices.ts";
import { GEMINI_MODELS } from "./gemini/models.ts";
import { GEMINI_PRICES } from "./gemini/prices.ts";
import { ENDPOINT_PRICES } from "./openai-compatible/prices.ts";

const NOW = Date.parse("2026-11-24T14:00:00Z");
const listed = (JSON.parse(recording("anthropic/models.json")) as { data: { id: string }[] }).data;

/** Each model once, or once more from a later day. */
function entriesAreDistinct(table: PriceTable): boolean {
  const keys = table.models.map(({ model, from }) => `${model} ${from ?? ""}`);
  return new Set(keys).size === keys.length;
}

describe("Anthropic's prices", () => {
  test("price every model of the recorded list, a dated id by its alias", () => {
    expect(listed.filter(({ id }) => priceOf(ANTHROPIC_PRICES, id, NOW) === undefined)).toEqual([]);
    expect(entriesAreDistinct(ANTHROPIC_PRICES)).toBe(true);
  });

  test("keep the page's multiples: a 5-minute write 1.25 times the input, an hour's 2 times", () => {
    for (const { model, rates } of ANTHROPIC_PRICES.models) {
      expect([model, rates.cacheWrite5m, rates.cacheWrite1h]).toEqual([
        model,
        rates.input * 1.25,
        rates.input * 2,
      ]);
    }
  });

  test("charge Claude Haiku 5.5's higher rates over 100,000 tokens of prompt, cache reads included", () => {
    const haiku = priceOf(ANTHROPIC_PRICES, "claude-haiku-5-5", NOW);
    if (haiku === undefined || haiku === "free") throw new Error("Claude Haiku 5.5 has no price");
    expect(
      costOf({ inputTokens: 10, cacheReadTokens: 100_000, outputTokens: 0 }, haiku)?.input,
    ).toBeCloseTo(10 * 0.5e-6, 12);
  });

  test("know no price for Claude Mythos", () => {
    expect(priceOf(ANTHROPIC_PRICES, "claude-mythos-5-2", NOW)).toBeUndefined();
  });
});

describe("Gemini's prices", () => {
  test("price every model the adapter offers but the one whose price could not be read", () => {
    const unpriced = GEMINI_MODELS.map(([id]) => id).filter(
      (id) => priceOf(GEMINI_PRICES, id, NOW) === undefined,
    );
    expect(unpriced).toEqual(["gemini-3-pro-preview"]);
    expect(entriesAreDistinct(GEMINI_PRICES)).toBe(true);
  });

  test("rise on the days the page announces", () => {
    const input = (model: string, day: string) => {
      const price = priceOf(GEMINI_PRICES, model, Date.parse(day));
      return price === undefined || price === "free" ? undefined : price.rates.input;
    };
    expect(input("gemini-4-carbon", "2026-11-30T23:59:59Z")).toBe(2);
    expect(input("gemini-4-carbon", "2026-12-01T00:00:00Z")).toBe(4);
    expect(input("gemini-3.8-flash", "2026-12-31T12:00:00Z")).toBe(0.75);
    expect(input("gemini-3.8-flash", "2027-01-01T00:00:00Z")).toBe(1.5);
  });
});

describe("the endpoint's prices", () => {
  test("make every model free", () => {
    expect(priceOf(ENDPOINT_PRICES, "qwen3-coder-30b", NOW)).toBe("free");
  });
});
