/**
 * The account probe (ADR-0056, increment 1): the pure part. It names the reads
 * the probe makes of Anthropic's Admin API, all GET and none billed; adds up the month's cost rows; sets what came back against what the
 * documentation says; and makes the recording kept in `test/fixtures/`, its
 * amounts made up and its ids replaced, so no figure of the owner's account
 * is committed. `probe-account.ts` sends them.
 */

/** One row of `GET /v1/organizations/analytics/cost`, as the wire carries it. */
export type CostRow = {
  readonly starting_at: string;
  readonly ending_at: string;
  /** Each dimension grouped by, `null` where the row has none; the rest `null` too. */
  readonly group: object;
  readonly cost: {
    readonly amount: string;
    readonly list_amount: string;
    readonly currency: string;
    readonly requests: number | null;
  };
};

/** One page of the report, as the wire carries it. */
export type CostPage = {
  readonly data: readonly CostRow[];
  readonly has_more: boolean;
  readonly next_page: string | null;
  readonly data_refreshed_at: string | null;
};

/**
 * A page as plain data: the four fields the wire carries, and nothing of the
 * SDK's page object, which holds the client and with it the key.
 */
export function plainOf(page: CostPage): CostPage {
  const { data, has_more, next_page, data_refreshed_at } = page;
  return { data, has_more, next_page, data_refreshed_at };
}

/** The three reads of the month's cost: the whole, by model, and by cost and token type. */
export const READS = [
  { name: "whole", group_by: [] },
  { name: "byModel", group_by: ["model"] },
  { name: "byType", group_by: ["cost_type", "token_type"] },
] as const;

export type ReadName = (typeof READS)[number]["name"];

/** How a read ended: its pages, or the error the API answered with. */
export type ReadOutcome =
  | { readonly status: 200; readonly pages: readonly CostPage[] }
  | { readonly status: number; readonly error: string };

/** The most pages a read follows; a month's rows by model or type fit in one at this size. */
export const MAX_PAGES = 10;
export const PAGE_ROWS = 100;

/** Cost is reported in cents, a decimal string with six places: `"41280.000000"` is $412.80. */
const CENTS = /^-?\d+\.\d{6}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The group's fields that are not ids, kept in the recording as they came. */
const KEPT_FIELDS = new Set([
  "model",
  "cost_type",
  "token_type",
  "service_tier",
  "speed",
  "context_window",
  "inference_geo",
  "product",
]);

/** The first of `now`'s month, at 00:00 UTC, as the report's `starting_at` takes it. */
export function monthStartOf(now: Date): string {
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${now.getUTCFullYear()}-${month}-01T00:00:00Z`;
}

/** A read's query: the month so far, grouped as the read says. */
export function queryOf(read: (typeof READS)[number], now: Date) {
  return { starting_at: monthStartOf(now), limit: PAGE_ROWS, group_by: [...read.group_by] };
}

/** Every row of a read, across its pages. */
export function rowsOf(outcome: ReadOutcome | undefined): readonly CostRow[] {
  return outcome !== undefined && "pages" in outcome
    ? outcome.pages.flatMap(({ data }) => data)
    : [];
}

/** The rows' amount in dollars, summed in cents first. */
export function dollarsOf(rows: readonly CostRow[], field: "amount" | "list_amount"): number {
  return rows.reduce((cents, row) => cents + Number(row.cost[field]), 0) / 100;
}

/** One expectation, and whether what came back kept it. */
export type Check = { readonly expects: string; readonly held: boolean };

/** What the documentation leads us to expect, set against the organization's type and the three reads. */
export function checksOf(
  organizationType: string | undefined,
  outcomes: Partial<Record<ReadName, ReadOutcome>>,
  now: Date,
): Check[] {
  const all = READS.flatMap(({ name }) => rowsOf(outcomes[name]));
  const whole = dollarsOf(rowsOf(outcomes.whole), "amount");
  // Both sides must have rows: two empty reads agree on nothing.
  const sameAsWhole = (name: ReadName) =>
    rowsOf(outcomes.whole).length > 0 &&
    rowsOf(outcomes[name]).length > 0 &&
    Math.abs(dollarsOf(rowsOf(outcomes[name]), "amount") - whole) < 0.01;
  const refreshed =
    outcomes.whole !== undefined && "pages" in outcomes.whole
      ? outcomes.whole.pages[0]?.data_refreshed_at
      : undefined;
  const age = refreshed == null ? Number.NaN : now.getTime() - Date.parse(refreshed);
  return [
    { expects: "the key belongs to an organization", held: organizationType === "organization" },
    ...READS.map(({ name }) => ({
      expects: `the read ${name} answers 200`,
      held: outcomes[name]?.status === 200,
    })),
    { expects: "the whole is one row", held: rowsOf(outcomes.whole).length === 1 },
    {
      expects: "every amount is cents with six places, in USD",
      held:
        all.length > 0 &&
        all.every(
          ({ cost }) =>
            CENTS.test(cost.amount) && CENTS.test(cost.list_amount) && cost.currency === "USD",
        ),
    },
    { expects: "data_refreshed_at is at most 24 hours old", held: age >= 0 && age <= DAY_MS },
    { expects: "the rows by model add up to the whole", held: sameAsWhole("byModel") },
    { expects: "the rows by cost and token type add up to the whole", held: sameAsWhole("byType") },
  ];
}

/**
 * Further reads, to tell why a read of the month's cost is refused: the two
 * older reports, which have no date floor and are not in the SDK; the newer
 * usage endpoint; and whether the key may list the organization's keys, which
 * an admin may. Each a GET, none billed; of the last, only its status is kept.
 */
export const SIDE_READS = [
  { name: "legacyCost", path: "/v1/organizations/cost_report", buckets: false, beta: false },
  {
    name: "legacyUsage",
    path: "/v1/organizations/usage_report/messages",
    buckets: true,
    beta: false,
  },
  { name: "analyticsUsage", path: "/v1/organizations/analytics/usage", buckets: false, beta: true },
  { name: "apiKeys", path: "/v1/organizations/api_keys", buckets: false, beta: false },
] as const;

export type SideReadName = (typeof SIDE_READS)[number]["name"];

/** The beta the newer endpoints need; the SDK sends it for the cost, and the probe for the usage. */
export const ANALYTICS_BETA = "analytics-usage-cost-2026-08-24";

/** A side read's query: the month so far, by day where the report counts in buckets; one key for the list. */
export function sideQueryOf(read: (typeof SIDE_READS)[number], now: Date) {
  if (read.name === "apiKeys") return { limit: 1 };
  if (read.name === "analyticsUsage") return { starting_at: monthStartOf(now), limit: 1 };
  return read.buckets
    ? { starting_at: monthStartOf(now), bucket_width: "1d" }
    : { starting_at: monthStartOf(now) };
}

/**
 * What an answer's body looks like, with no value of it: its top-level
 * fields, how many rows `data` holds, the first row's fields, and those of
 * the first of its `results` where a report nests them.
 */
export function bodyShapeOf(body: unknown) {
  const top: Record<string, unknown> = isObject(body) ? body : {};
  const { data } = top;
  const rows: unknown[] | undefined = Array.isArray(data) ? data : undefined;
  const first = isObject(rows?.[0]) ? rows[0] : undefined;
  const { results }: Record<string, unknown> = first ?? {};
  const nested: unknown[] | undefined = Array.isArray(results) ? results : undefined;
  return {
    fields: Object.keys(top),
    rows: rows?.length,
    rowFields: first === undefined ? undefined : Object.keys(first),
    resultFields: isObject(nested?.[0]) ? Object.keys(nested[0]) : undefined,
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A key's kind, the part of its start that names it (`sk-ant-admin`,
 * `sk-ant-usr`, `sk-ant-api`), which says nothing of the key itself; `undefined`
 * for what is not an Anthropic key.
 */
export function keyKindOf(key: string): string | undefined {
  return /^sk-ant-[a-z]+/.exec(key)?.[0];
}

/** An error the API answered with, its type and message, cut to a line or two. */
export function failureOf(body: string): string {
  try {
    const { error } = JSON.parse(body) as { error?: { type?: string; message?: string } };
    if (error !== undefined)
      return `${error.type ?? "error"}: ${(error.message ?? "").slice(0, 300)}`;
  } catch {}
  return body.slice(0, 300);
}

/**
 * A page as it may be committed: each amount and count made up, from the
 * row's place, and each id replaced. The shape, the dates, the models and the
 * kinds of cost and token stay as they came.
 */
export function recordingOf(page: CostPage, firstRow = 0): CostPage {
  return {
    ...page,
    next_page: page.next_page === null ? null : "<cursor>",
    data: page.data.map((row, index) => {
      const n = firstRow + index + 1;
      return {
        ...row,
        group: Object.fromEntries(
          Object.entries(row.group).map(([key, value]) => [
            key,
            value === null || KEPT_FIELDS.has(key) ? value : `<${key} ${n}>`,
          ]),
        ),
        cost: {
          ...row.cost,
          amount: `${n * 1000}.000000`,
          list_amount: `${n * 1100}.000000`,
          requests: row.cost.requests === null ? null : n * 10,
        },
      };
    }),
  };
}

/** Ids of the organization, its workspaces, keys and requests, and any UUID, replaced in text kept for a note. */
export function withoutIds(text: string): string {
  return text
    .replace(/\b(org|wrkspc|apikey|user|svac|req)_[A-Za-z0-9]+/g, "$1_<id>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<uuid>");
}
