import { describe, expect, test } from "bun:test";
import type { EventBody, EventId } from "../../src/core/agent-event.ts";
import { createEventLog } from "../../src/core/event-log.ts";
import { historyOf } from "../../src/core/history.ts";
import { NO_RATE_LIMITS } from "../../src/core/rate-limits.ts";
import { applyTotalsEvent, EMPTY_TOTALS_STATE, NO_COSTS } from "../../src/core/totals.ts";
import { rowsOf } from "./conversations.ts";
import {
  agentSpendsOf,
  anyCalls,
  capResetOf,
  limitCardsOf,
  otherProvidersOf,
  sessionSpendOf,
  sharesOf,
} from "./usage.ts";

const MILLION = 1_000_000;
const TABLE = {
  asOf: "2026-11-24",
  source: "a page",
  unlisted: "unknown",
  models: [{ model: "m", rates: { input: 1, output: 2, cacheRead: 0.1 } }],
} as const;
const call = (provider: string): EventBody => ({
  kind: "model_call_started",
  provider,
  model: "m",
  maxTokens: 1,
  settings: {},
  reasoning: "while_unchanged",
});
const completed = (usage: object): EventBody => ({
  kind: "reply_completed",
  stop: "end",
  stopReason: "end_turn",
  model: "m",
  usage,
});

/** Two agents: one priced, which had a result rationed; one on the free endpoint. */
function session() {
  const log = createEventLog(() => 0);
  const add = (body: EventBody, parent?: EventId) => log.append(body, parent).id;
  add({
    kind: "providers_available",
    providers: [
      { name: "p", model: "m", reasoning: "while_unchanged", prices: TABLE },
      {
        name: "local",
        model: "q",
        reasoning: "never",
        prices: { asOf: "2026-11-20", source: "own", unlisted: "free", models: [] },
      },
    ],
  });
  const one = add({ kind: "conversation_started", provider: "p", model: "m" });
  const two = add({ kind: "conversation_started", provider: "local", model: "q" });
  const prompt = add({ kind: "prompt_submitted", text: "Rename it", source: "client" }, one);
  add(completed({ inputTokens: MILLION, outputTokens: MILLION / 2 }), add(call("p"), prompt));
  const ration = add({ kind: "ration_started", item: 9, provider: "p", model: "m" }, prompt);
  add(
    {
      kind: "ration_finished",
      item: 9,
      text: "gist",
      applied: true,
      usage: { inputTokens: MILLION },
    },
    ration,
  );
  const other = add({ kind: "prompt_submitted", text: "Hi", source: "client" }, two);
  add(completed({ inputTokens: 5, outputTokens: 5 }), add(call("local"), other));

  const events = log.since();
  return {
    one,
    two,
    totals: events.reduce(applyTotalsEvent, EMPTY_TOTALS_STATE),
    agents: rowsOf(historyOf(events)),
  };
}

describe("sessionSpendOf", () => {
  test("gives the session's cost, the harness's own work apart, and the days its prices were read", () => {
    const { totals } = session();
    const { spent, ownWork, asOf } = sessionSpendOf(totals);

    expect(spent).toMatchObject({ total: 3, priced: 2, free: 1 });
    expect(ownWork).toMatchObject({ total: 1, priced: 1 });
    expect(asOf).toEqual(["2026-11-20", "2026-11-24"]);
  });
});

describe("agentSpendsOf", () => {
  test("gives each agent its cost, side work included, and its newest call of its own", () => {
    const { totals, agents, one, two } = session();
    const [first, second] = agentSpendsOf(agents, totals);

    expect(first?.agent.id).toBe(one);
    expect(first?.costs.total).toBe(3);
    expect(first?.last?.kind === "priced" ? first.last.cost.total : undefined).toBe(2);
    expect(second?.agent.id).toBe(two);
    expect(second?.last).toEqual({ kind: "free" });
  });
});

describe("sharesOf", () => {
  test("gives each part's share of what was priced, and none when nothing was", () => {
    const { totals, agents } = session();
    const [first] = agentSpendsOf(agents, totals);

    expect(first === undefined ? [] : sharesOf(first.costs)).toEqual([
      ["input", 2 / 3],
      ["cacheWrite", 0],
      ["cacheRead", 0],
      ["output", 1 / 3],
    ]);
    expect(sharesOf(NO_COSTS)).toEqual([]);
    expect(anyCalls(NO_COSTS)).toBe(false);
  });
});

describe("limitCardsOf", () => {
  test("gives each model a card for its tightest limit, the newest response first", () => {
    const limit = (remaining: number, of: number) => ({
      limit: of,
      remaining,
      reset: "2026-11-25T00:32:26Z",
    });
    const state = {
      ...NO_RATE_LIMITS,
      newest: new Map([
        [
          "anthropic claude-opus-5-5",
          {
            provider: "anthropic",
            model: "claude-opus-5-5",
            at: 20,
            limits: { requests: limit(3998, 4000), "input-tokens": limit(1_900_000, 2_000_000) },
          },
        ],
        [
          "anthropic claude-haiku-5-5",
          { provider: "anthropic", model: "claude-haiku-5-5", at: 10, limits: {} },
        ],
      ]),
    };

    const [opus, haiku] = limitCardsOf(state);
    expect(opus?.tightest?.kind).toBe("input-tokens");
    expect(opus?.free).toBeCloseTo(0.95, 9);
    expect(haiku).toMatchObject({ tightest: undefined, free: 1 });
  });
});

describe("the account block's surroundings", () => {
  test("resets the spend cap at 00:00 UTC on the next month's first, whatever the time zone", () => {
    expect(capResetOf(Date.parse("2026-11-25T09:30:00Z"))).toBe(Date.parse("2026-12-01T00:00:00Z"));
    expect(capResetOf(Date.parse("2026-12-31T23:59:59Z"))).toBe(Date.parse("2027-01-01T00:00:00Z"));
    // Already December in UTC, though still the 30th west of it.
    expect(capResetOf(Date.parse("2026-11-30T23:30:00-05:00"))).toBe(
      Date.parse("2027-01-01T00:00:00Z"),
    );
  });

  test("names the providers set up besides Anthropic, in the run's order", () => {
    const offered = [{ name: "anthropic" }, { name: "openai-compatible" }, { name: "gemini" }];
    expect(otherProvidersOf(offered)).toEqual(["openai-compatible", "gemini"]);
    expect(otherProvidersOf([{ name: "anthropic" }])).toEqual([]);
  });
});
