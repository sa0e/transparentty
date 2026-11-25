/**
 * Google's list prices for the Gemini API (ADR-0056), read on 2026-11-24
 * from its pricing page, the paid Standard tier, for text, for the models the
 * adapter offers (`models.ts`). A key on the free tier pays nothing for the
 * models that have one, which the harness cannot tell. Implicit caching has
 * no write price, so none is given; explicit caching's storage by the hour is
 * not used. Thinking is priced as output. Two rises the
 * page announces are entries of their own, from 00:00 UTC on their day, my
 * guess, since the page gives the day only. Left out, and so "no price":
 * `gemini-3-pro-preview`, whose price could not be read from the page.
 */

import type { ModelPrice, PriceTable } from "../../core/cost.ts";

const row = (model: string, input: number, output: number, cacheRead: number): ModelPrice => ({
  model,
  rates: { input, output, cacheRead },
});

/** A price from a day on, as the page announces a rise. */
const from = (day: string, price: ModelPrice): ModelPrice => ({
  ...price,
  from: `${day}T00:00:00Z`,
});

export const GEMINI_PRICES: PriceTable = {
  asOf: "2026-11-24",
  source: "https://aistudio.google.com/docs/pricing",
  unlisted: "unknown",
  models: [
    row("gemini-3.8-flash", 0.75, 3.75, 0.075),
    from("2027-01-01", row("gemini-3.8-flash", 1.5, 7.5, 0.15)),
    row("gemini-4-neon", 3, 15, 0.15),
    row("gemini-4-hydrogen", 1.5, 7.5, 0.075),
    row("gemini-4-carbon", 2, 10, 0.1),
    from("2026-12-01", row("gemini-4-carbon", 4, 20, 0.2)),
    row("gemini-4-argon", 2, 10, 0.1),
    from("2026-12-01", row("gemini-4-argon", 4, 20, 0.2)),
    row("gemini-3.6-flash", 0.75, 3.75, 0.075),
    from("2027-01-01", row("gemini-3.6-flash", 1.5, 7.5, 0.15)),
    row("gemini-3.5-flash-lite", 0.3, 2.5, 0.03),
    {
      // "prompts <= 200k tokens", and above.
      ...row("gemini-3.1-pro-preview", 2, 12, 0.2),
      longPrompt: { above: 200_000, rates: { input: 4, output: 18, cacheRead: 0.4 } },
    },
    row("gemini-3.1-flash-lite", 0.25, 1.5, 0.025),
    row("gemini-3-flash-preview", 0.5, 3, 0.05),
  ],
};
