/**
 * Anthropic's account, read with an Admin key (ADR-0056): the month's cost
 * by model, from the Admin API's cost report, whose beta the SDK sends. The
 * client is the provider's (`clientOf`), so nothing is done that the log
 * would not show, and this file does not import the SDK itself.
 */

import {
  type AccountReader,
  type ModelSpend,
  type MonthSpend,
  monthOf,
} from "../../core/account.ts";
import type { CallOptions } from "../../core/provider.ts";
import { type AnthropicSdkOptions, clientOf, toReadError } from "./provider.ts";
import { MalformedResponseError } from "./wire.ts";

const API = "Admin API";

/** Rows asked for a page: a month's models are a handful. */
const PAGE_ROWS = 100;
/** Pages read at most; a report longer than this is refused, not cut. */
const MAX_PAGES = 10;

/** An amount as the report gives it: US cents, as a decimal string with six places. */
const CENTS = /^-?\d+(\.\d+)?$/;

export class AnthropicAccountReader implements AccountReader {
  readonly provider = "anthropic";
  readonly #options: AnthropicSdkOptions;

  /** `apiKey` is the Admin key. */
  constructor(options: AnthropicSdkOptions) {
    this.#options = options;
  }

  async readMonth(now: Date, options: CallOptions = {}): Promise<MonthSpend> {
    const { signal } = options;
    const month = monthOf(now);
    const rows: unknown[] = [];
    let refreshedAt: string | null = null;
    let more = false;
    try {
      const cost = clientOf(this.#options, options.observer).beta.organization.analytics.cost;
      let page = await cost.list(
        { starting_at: `${month}-01T00:00:00Z`, group_by: ["model"], limit: PAGE_ROWS },
        { signal: signal ?? null },
      );
      refreshedAt = page.data_refreshed_at;
      rows.push(...page.data);
      for (let read = 1; page.hasNextPage() && read < MAX_PAGES; read++) {
        page = await page.getNextPage();
        rows.push(...page.data);
      }
      more = page.hasNextPage();
    } catch (error) {
      throw toReadError(error, signal, 'A cost report has no "data" array', API);
    }
    if (more)
      throw new MalformedResponseError(
        `A cost report runs past ${MAX_PAGES} pages`,
        undefined,
        API,
      );
    return readCost(month, rows, refreshedAt);
  }
}

/**
 * The month's spend from a cost report's rows by model: each row's amount
 * in dollars, and the month's the sum of them, added in cents. A row that is
 * not a model's cost in US cents is refused, not skipped: the sum would be wrong.
 *
 * @throws {MalformedResponseError} for such a row.
 */
export function readCost(
  month: string,
  rows: readonly unknown[],
  refreshedAt: string | null,
): MonthSpend {
  let cents = 0;
  const byModel = rows.map((row): ModelSpend => {
    const { group, cost } = (row ?? {}) as {
      group?: { model?: unknown };
      cost?: { currency?: unknown; amount?: unknown };
    };
    const model = group?.model;
    const amount = cost?.amount;
    if (
      (typeof model !== "string" && model !== null) ||
      cost?.currency !== "USD" ||
      typeof amount !== "string" ||
      !CENTS.test(amount)
    ) {
      throw new MalformedResponseError(
        "A cost report's row is not a model's cost in US cents",
        row,
        API,
      );
    }
    cents += Number(amount);
    return { model, spent: Number(amount) / 100 };
  });
  return {
    month,
    spent: cents / 100,
    byModel: byModel.toSorted((a, b) => b.spent - a.spent),
    ...(refreshedAt === null ? {} : { refreshedAt }),
  };
}
