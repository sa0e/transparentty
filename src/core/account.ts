/**
 * What a provider's own account says has been spent (ADR-0056): read by an
 * adapter with a key of its own, apart from any model call, and recorded as
 * the account gave it. The port and its types; pure.
 */

import type { CallOptions } from "./provider.ts";

/** A model's share of the month; `model` is `null` for cost no model made. */
export type ModelSpend = { readonly model: string | null; readonly spent: number };

/** The month so far, in US dollars, as the account gives it: after discounts, before credits. */
export type MonthSpend = {
  /** The month read, in UTC: `2026-11`. */
  readonly month: string;
  readonly spent: number;
  /** The largest first. */
  readonly byModel: readonly ModelSpend[];
  /** Where the account's complete data ends (RFC 3339); absent when it gave none. */
  readonly refreshedAt?: string;
};

export interface AccountReader {
  /** The provider whose account it reads, as its `Provider` is named: `anthropic`. */
  readonly provider: string;
  /**
   * Reads the month `now` falls in, from its first day at 00:00 UTC.
   *
   * @throws as a provider's call throws: `ApiError`, `NetworkError`, a malformed response, or the call's abort.
   */
  readMonth(now: Date, options?: CallOptions): Promise<MonthSpend>;
}

/** The month `now` falls in, in UTC: `2026-11`. */
export function monthOf(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}
