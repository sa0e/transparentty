/**
 * What a model call cost, in dollars, from its token counts and its
 * provider's dated price table (ADR-0056). The tables are the adapters'; the
 * log records each with `providers_available`, so a session read later is
 * priced as it was priced then. Every figure worked out here is an estimate
 * at list prices: the provider's own figure is the one it bills.
 */

import type { UsageUpdate } from "./usage.ts";

/** Dollars per million tokens, as the providers' pages print them. */
export type Rates = {
  /** Input sent at the full price: neither read from a cache nor written to one. */
  readonly input: number;
  /** Output, thinking inside it. */
  readonly output: number;
  readonly cacheRead: number;
  /** A cache write kept 5 minutes, and one kept an hour; the input price where a provider charges none above it. */
  readonly cacheWrite5m?: number;
  readonly cacheWrite1h?: number;
};

/** One model's prices, from a moment on when they change on a date. */
export type ModelPrice = {
  readonly model: string;
  /** When these prices start, ISO 8601; absent for prices in force when the table was read. */
  readonly from?: string;
  readonly rates: Rates;
  /** Other rates for a request whose whole input, read and written included, is over `above` tokens. */
  readonly longPrompt?: { readonly above: number; readonly rates: Rates };
};

/** A provider's prices, as read from its page on a day. */
export type PriceTable = {
  /** The day the prices were read, `2026-11-24`. */
  readonly asOf: string;
  /** Where they were read. */
  readonly source: string;
  /** What a model the table does not list costs: nothing, as on the owner's own server, or not known. */
  readonly unlisted: "free" | "unknown";
  readonly models: readonly ModelPrice[];
};

/** A model's price at a moment: its rates, nothing at all, or none known. */
export type PriceAt = ModelPrice | "free" | undefined;

/** A call's cost in dollars, in the four parts its counts have. */
export type CallCost = {
  readonly input: number;
  readonly cacheWrite: number;
  readonly cacheRead: number;
  readonly output: number;
  readonly total: number;
  /**
   * What the cache saved: its reads at the full input price, less what they
   * cost, less what its writes cost above the full price. Below nought when
   * writes cost more than reads saved.
   */
  readonly cacheSaved: number;
};

/** A dated id's suffix, as Anthropic's list names some models: `claude-haiku-4-5-20251001`. */
const DATED = /-\d{8}$/;
const MILLION = 1_000_000;

/**
 * The price `model` had at `at` (milliseconds since the epoch): its entry by
 * exact id, else by the id without a date suffix; of its entries, the one
 * that started last, not after `at`.
 */
export function priceOf(table: PriceTable, model: string, at: number): PriceAt {
  const of = (id: string) => table.models.filter((price) => price.model === id);
  const entries = of(model).length > 0 ? of(model) : of(model.replace(DATED, ""));
  const started = entries.filter(({ from }) => from === undefined || Date.parse(from) <= at);
  const price = started.reduce<ModelPrice | undefined>(
    (latest, entry) => (latest === undefined || startOf(entry) >= startOf(latest) ? entry : latest),
    undefined,
  );
  if (price !== undefined) return price;
  return table.unlisted === "free" && entries.length === 0 ? "free" : undefined;
}

/**
 * What a call with these counts cost at this price; `undefined` when the
 * provider counted nothing. A count left out is none. A request whose whole
 * input is over a long-prompt threshold pays the long prompt's rates for all of it.
 */
export function costOf(usage: UsageUpdate, price: ModelPrice): CallCost | undefined {
  const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens } =
    usage;
  if (inputTokens === undefined && outputTokens === undefined) return undefined;
  const sent = inputTokens ?? 0;
  const read = cacheReadTokens ?? 0;
  const written = cacheWriteTokens ?? 0;
  const hour = Math.min(cacheWrite1hTokens ?? 0, written);
  const { longPrompt } = price;
  const rates =
    longPrompt !== undefined && sent + read + written > longPrompt.above
      ? longPrompt.rates
      : price.rates;
  const dollars = (tokens: number, rate: number): number => (tokens * rate) / MILLION;
  const input = dollars(sent, rates.input);
  const cacheWrite =
    dollars(written - hour, rates.cacheWrite5m ?? rates.input) +
    dollars(hour, rates.cacheWrite1h ?? rates.input);
  const cacheRead = dollars(read, rates.cacheRead);
  const output = dollars(outputTokens ?? 0, rates.output);
  const cacheSaved =
    dollars(read, rates.input) - cacheRead - (cacheWrite - dollars(written, rates.input));
  const total = input + cacheWrite + cacheRead + output;
  return { input, cacheWrite, cacheRead, output, total, cacheSaved };
}

/** When an entry starts; one with no date started before any dated one. */
function startOf({ from }: ModelPrice): number {
  return from === undefined ? Number.NEGATIVE_INFINITY : Date.parse(from);
}
