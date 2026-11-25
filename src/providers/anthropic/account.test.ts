import { describe, expect, test } from "bun:test";
import {
  fakeFetch,
  jsonResponse,
  recording,
  recordingObserver,
  rejection,
} from "../../../test/fixtures/wire.ts";
import { ApiError } from "../../core/errors.ts";
import { AnthropicAccountReader } from "./account.ts";
import { MalformedResponseError } from "./wire.ts";

const KEY = "sk-ant-admin01-account-test-7f3a";
/** The first page of the probe's read by model, its amounts made up (increment 1). */
const BY_MODEL = JSON.parse(recording("anthropic/analytics-cost.json")).byModel;
const NOW = new Date("2026-11-24T23:30:00Z");

const build = (respond: Parameters<typeof fakeFetch>[0]) => {
  const { fetch, calls } = fakeFetch(respond);
  return { reader: new AnthropicAccountReader({ apiKey: KEY, fetch }), calls };
};

/** A page of the report holding these rows, and a cursor to the next when there is one. */
const pageOf = (rows: unknown[], next: string | null = null) => ({
  data: rows,
  has_more: next !== null,
  next_page: next,
  data_refreshed_at: "2026-11-24T23:57:24Z",
});
const row = (model: string | null, amount: string, currency = "USD") => ({
  group: { model },
  cost: { currency, amount, list_amount: amount, requests: 1 },
});

describe("AnthropicAccountReader", () => {
  test("reads the month by model, from its first day in UTC, with the key kept out of what is observed", async () => {
    const { reader, calls } = build(() => jsonResponse(BY_MODEL));
    const { observer, reports } = recordingObserver();

    const month = await reader.readMonth(NOW, { observer });

    expect(month).toEqual({
      month: "2026-11",
      spent: 100,
      byModel: [
        { model: "claude-haiku-5-5", spent: 40 },
        { model: "claude-sonnet-5-5", spent: 30 },
        { model: "claude-haiku-4-5-20251001", spent: 20 },
        { model: "claude-opus-5-5", spent: 10 },
      ],
      refreshedAt: "2026-11-24T23:57:24Z",
    });
    const url = new URL(calls[0]?.url ?? "");
    expect(url.pathname).toBe("/v1/organizations/analytics/cost");
    expect(url.searchParams.get("starting_at")).toBe("2026-11-01T00:00:00Z");
    expect(url.searchParams.getAll("group_by[]")).toEqual(["model"]);
    expect(new Headers(calls[0]?.init.headers).get("anthropic-beta")).toContain("analytics");
    expect(reports.length).toBeGreaterThan(0);
    expect(JSON.stringify(reports)).not.toContain(KEY);
  });

  test("takes the month by UTC: late on the 30th west of it is already the next", async () => {
    const { reader, calls } = build(() => jsonResponse(pageOf([])));

    const month = await reader.readMonth(new Date("2026-11-30T23:30:00-05:00"));

    expect(month).toMatchObject({ month: "2026-12", spent: 0, byModel: [] });
    expect(new URL(calls[0]?.url ?? "").searchParams.get("starting_at")).toBe(
      "2026-12-01T00:00:00Z",
    );
  });

  test("follows the report's pages, and keeps cost no model made", async () => {
    const pages = [
      pageOf([row("claude-opus-5-5", "250.500000")], "p2"),
      pageOf([row(null, "49.5")]),
    ];
    const { reader, calls } = build(() => jsonResponse(pages[calls.length - 1]));

    const month = await reader.readMonth(NOW);

    expect(new URL(calls[1]?.url ?? "").searchParams.get("page")).toBe("p2");
    expect(month.spent).toBe(3);
    expect(month.byModel).toEqual([
      { model: "claude-opus-5-5", spent: 2.505 },
      { model: null, spent: 0.495 },
    ]);
  });

  test("refuses a row not in US cents, and a report that runs past ten pages", async () => {
    const euros = build(() => jsonResponse(pageOf([row("claude-opus-5-5", "1.000000", "EUR")])));
    const endless = build(() => jsonResponse(pageOf([], "again")));

    const notCents = await rejection(euros.reader.readMonth(NOW));
    const tooLong = await rejection(endless.reader.readMonth(NOW));

    expect(notCents).toBeInstanceOf(MalformedResponseError);
    expect(notCents).toMatchObject({
      message:
        "Malformed Admin API response: A cost report's row is not a model's cost in US cents",
    });
    expect(tooLong).toMatchObject({
      message: "Malformed Admin API response: A cost report runs past 10 pages",
    });
    expect(endless.calls).toHaveLength(10);
  });

  test("gives a refused key as the core's error, not worth another try", async () => {
    const { reader } = build(() =>
      jsonResponse(
        { type: "error", error: { type: "not_found_error", message: "Not found" } },
        { status: 404 },
      ),
    );

    const error = await rejection(reader.readMonth(NOW));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, retryable: false });
  });
});
