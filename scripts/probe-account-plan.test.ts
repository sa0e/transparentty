import { describe, expect, test } from "bun:test";
import {
  bodyShapeOf,
  type CostPage,
  type CostRow,
  checksOf,
  dollarsOf,
  failureOf,
  keyKindOf,
  monthStartOf,
  plainOf,
  queryOf,
  READS,
  type ReadName,
  type ReadOutcome,
  recordingOf,
  SIDE_READS,
  sideQueryOf,
  withoutIds,
} from "./probe-account-plan.ts";

const NOW = new Date("2026-11-24T14:00:00Z");

const row = (amount: string, group: Record<string, unknown> = {}): CostRow => ({
  starting_at: "2026-11-01T00:00:00Z",
  ending_at: "2026-11-24T14:00:00Z",
  group: { model: null, workspace_id: null, ...group },
  cost: { amount, list_amount: amount, currency: "USD", requests: 3 },
});

const page = (data: CostRow[], refreshed = "2026-11-24T10:00:00Z"): CostPage => ({
  data,
  has_more: false,
  next_page: null,
  data_refreshed_at: refreshed,
});

const answered = (...data: CostRow[]): ReadOutcome => ({ status: 200, pages: [page(data)] });

describe("the reads", () => {
  test("start at the first of the month, UTC, grouped as each read says", () => {
    expect(monthStartOf(new Date("2026-11-30T23:59:59-05:00"))).toBe("2026-12-01T00:00:00Z");
    expect(queryOf(READS[2], NOW)).toEqual({
      starting_at: "2026-11-01T00:00:00Z",
      limit: 100,
      group_by: ["cost_type", "token_type"],
    });
  });
});

describe("the side reads", () => {
  test("ask the older usage report by day, the key list for one key, the others for the month", () => {
    const queries = Object.fromEntries(
      SIDE_READS.map((read) => [read.name, sideQueryOf(read, NOW)]),
    );
    expect(queries).toEqual({
      legacyCost: { starting_at: "2026-11-01T00:00:00Z" },
      legacyUsage: { starting_at: "2026-11-01T00:00:00Z", bucket_width: "1d" },
      analyticsUsage: { starting_at: "2026-11-01T00:00:00Z", limit: 1 },
      apiKeys: { limit: 1 },
    });
  });
});

describe("bodyShapeOf", () => {
  test("names the fields of a report and its nested results, and no value", () => {
    const body = {
      data: [{ starting_at: "s", ending_at: "e", results: [{ amount: "12.5", currency: "USD" }] }],
      has_more: false,
      next_page: null,
    };
    expect(bodyShapeOf(body)).toEqual({
      fields: ["data", "has_more", "next_page"],
      rows: 1,
      rowFields: ["starting_at", "ending_at", "results"],
      resultFields: ["amount", "currency"],
    });
    expect(JSON.stringify(bodyShapeOf(body))).not.toContain("12.5");
    expect(bodyShapeOf("not json")).toEqual({
      fields: [],
      rows: undefined,
      rowFields: undefined,
      resultFields: undefined,
    });
  });
});

describe("dollarsOf", () => {
  test("reads the amounts as cents", () => {
    expect(dollarsOf([row("41280.000000"), row("20.500000")], "amount")).toBeCloseTo(413.005, 6);
  });
});

describe("checksOf", () => {
  const outcomes: Record<ReadName, ReadOutcome> = {
    whole: answered(row("1500.000000")),
    byModel: answered(row("1000.000000", { model: "claude-opus-5-5" }), row("500.000000")),
    byType: answered(row("1499.999990"), row("0.000010")),
  };

  test("holds every expectation when the reads agree and the data is fresh", () => {
    const checks = checksOf("organization", outcomes, NOW);
    expect(checks.filter(({ held }) => !held)).toEqual([]);
    expect(checks).toHaveLength(9);
  });

  test("says what failed: another kind of key, a refused read, stale data, sums that differ", () => {
    const checks = checksOf(
      "user",
      {
        whole: { status: 200, pages: [page([row("1500.000000")], "2026-11-22T10:00:00Z")] },
        byModel: answered(row("900.000000")),
        byType: { status: 404, error: "not_found_error: Not found" },
      },
      NOW,
    );
    expect(checks.filter(({ held }) => !held).map(({ expects }) => expects)).toEqual([
      "the key belongs to an organization",
      "the read byType answers 200",
      "data_refreshed_at is at most 24 hours old",
      "the rows by model add up to the whole",
      "the rows by cost and token type add up to the whole",
    ]);
  });

  test("does not count two refused reads as agreeing", () => {
    const refused: ReadOutcome = { status: 404, error: "not_found_error: Not found" };
    const checks = checksOf(
      "organization",
      { whole: refused, byModel: refused, byType: refused },
      NOW,
    );
    expect(checks.filter(({ held }) => held).map(({ expects }) => expects)).toEqual([
      "the key belongs to an organization",
    ]);
  });

  test("refuses an amount that is not cents with six places", () => {
    const checks = checksOf("organization", { ...outcomes, whole: answered(row("15.00")) }, NOW);
    expect(checks.find(({ expects }) => expects.startsWith("every amount"))?.held).toBe(false);
  });
});

describe("keyKindOf", () => {
  test("names an Admin key and a key linked to a user by their start alone", () => {
    expect(keyKindOf("sk-ant-admin01-abcDEF")).toBe("sk-ant-admin");
    expect(keyKindOf("sk-ant-usr01-abcDEF")).toBe("sk-ant-usr");
    expect(keyKindOf("AIzaSyNotAnthropic")).toBeUndefined();
    expect(keyKindOf("")).toBeUndefined();
  });
});

describe("failureOf", () => {
  test("gives the error's type and message, or the body's start", () => {
    const body = JSON.stringify({
      type: "error",
      error: { type: "permission_error", message: "No." },
    });
    expect(failureOf(body)).toBe("permission_error: No.");
    expect(failureOf("<html>Bad gateway</html>")).toBe("<html>Bad gateway</html>");
  });
});

describe("recordingOf", () => {
  test("makes up every amount and count, replaces ids, and keeps the shape", () => {
    const real = {
      ...page([
        row("41280.123456", { model: "claude-opus-5-5", workspace_id: "wrkspc_01Real" }),
        row("7.000000", { token_type: "output_tokens" }),
      ]),
      has_more: true,
      next_page: "page_cursor_real",
    };
    const recorded = recordingOf(real);
    expect(recorded.next_page).toBe("<cursor>");
    expect(recorded.data.map(({ cost }) => cost)).toEqual([
      { amount: "1000.000000", list_amount: "1100.000000", currency: "USD", requests: 10 },
      { amount: "2000.000000", list_amount: "2200.000000", currency: "USD", requests: 20 },
    ]);
    expect(recorded.data[0]?.group).toEqual({
      model: "claude-opus-5-5",
      workspace_id: "<workspace_id 1>",
    });
    expect(recorded.data[1]?.group).toEqual({
      model: null,
      workspace_id: null,
      token_type: "output_tokens",
    });
    expect(JSON.stringify(recorded)).not.toContain("41280");
  });
});

describe("withoutIds", () => {
  test("replaces the account's ids and any UUID", () => {
    expect(
      withoutIds("wrkspc_01WQJoYfs1 req_011CVx and 0c5e9d1a-1b2c-4d3e-8f90-123456789abc"),
    ).toBe("wrkspc_<id> req_<id> and <uuid>");
  });
});

describe("plainOf", () => {
  test("keeps the four fields of a page and nothing else the SDK's object holds", () => {
    const sdkPage = { ...page([row("1.000000")]), client: { apiKey: "sk-ant-admin-secret" } };
    expect(JSON.stringify(plainOf(sdkPage))).not.toContain("sk-ant-admin");
    expect(Object.keys(plainOf(sdkPage))).toEqual([
      "data",
      "has_more",
      "next_page",
      "data_refreshed_at",
    ]);
  });
});
