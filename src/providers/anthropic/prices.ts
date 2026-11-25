/**
 * Anthropic's list prices (ADR-0056), read from its pricing page on
 * 2026-11-24, for the Claude API's models that are not retired. The page
 * names models, not ids; a dated id (`claude-opus-4-5-20251101`) is priced by
 * its alias. Left out, and so "no price": Claude Mythos, for verified
 * organizations only and named on the page without ids. Not priced: fast
 * mode, data residency's 1.1 times, and web search and code execution, none
 * of which the harness asks for.
 */

import type { ModelPrice, PriceTable } from "../../core/cost.ts";

/** One row of the page's table, in its columns' order: base input, 5-minute write, 1-hour write, cache read, output. */
const row = (
  model: string,
  input: number,
  cacheWrite5m: number,
  cacheWrite1h: number,
  cacheRead: number,
  output: number,
): ModelPrice => ({ model, rates: { input, output, cacheRead, cacheWrite5m, cacheWrite1h } });

const opus4 = (model: string) => row(model, 5, 6.25, 10, 0.5, 25);

export const ANTHROPIC_PRICES: PriceTable = {
  asOf: "2026-11-24",
  source: "https://platform.claude.com/docs/en/about-claude/pricing",
  unlisted: "unknown",
  models: [
    row("claude-fable-5-2", 8, 10, 16, 0.2, 40),
    row("claude-fable-5-1", 10, 12.5, 20, 0.25, 50),
    row("claude-fable-5", 10, 12.5, 20, 1, 50),
    row("claude-opus-5-5", 4, 5, 8, 0.2, 20),
    row("claude-opus-5", 5, 6.25, 10, 0.5, 25),
    opus4("claude-opus-4-8"),
    opus4("claude-opus-4-7"),
    opus4("claude-opus-4-6"),
    opus4("claude-opus-4-5"),
    row("claude-sonnet-5-5", 2, 2.5, 4, 0.1, 10),
    row("claude-sonnet-5", 2, 2.5, 4, 0.2, 10),
    row("claude-sonnet-4-6", 3, 3.75, 6, 0.3, 15),
    row("claude-sonnet-4-5", 3, 3.75, 6, 0.3, 15),
    {
      // "A request's prompt length counts all of its input tokens, including cache reads and cache writes."
      ...row("claude-haiku-5-5", 0.1, 0.125, 0.2, 0.01, 0.5),
      longPrompt: {
        above: 100_000,
        rates: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite5m: 0.625, cacheWrite1h: 1 },
      },
    },
    row("claude-haiku-4-5", 1, 1.25, 2, 0.1, 5),
  ],
};
