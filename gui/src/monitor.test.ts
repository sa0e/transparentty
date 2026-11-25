import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody, EventId } from "../../src/core/agent-event.ts";
import {
  NO_RATE_LIMITS,
  type RateLimitState,
  type RateLimits,
} from "../../src/core/rate-limits.ts";
import { EMPTY_TOTALS_STATE, NO_COSTS, type TotalsState } from "../../src/core/totals.ts";
import { RECKONED } from "./fill.ts";
import {
  accountAlertsOf,
  applyTurnEvent,
  NO_TURNS,
  type Turn,
  type Turns,
  turnCountsOf,
} from "./monitor.ts";

/** Folds bodies with the ids and parents given; the time is ten times the id. */
function fold(...events: Array<[id: EventId, parent: EventId, EventBody]>): Turns {
  return events
    .map(([id, parent, body]): AgentEvent => ({ ...body, id, time: id * 10, parent }))
    .reduce(applyTurnEvent, NO_TURNS);
}

const prompt: EventBody = {
  kind: "prompt_submitted",
  text: "Lay out the board.",
  source: "client",
};

const started: EventBody = {
  kind: "model_call_started",
  provider: "anthropic",
  model: "m",
  maxTokens: 1000,
  settings: {},
  reasoning: "always",
};

const completed: EventBody = {
  kind: "reply_completed",
  stop: "end",
  stopReason: "end_turn",
  model: "m",
  usage: {},
};

describe("applyTurnEvent", () => {
  test("keeps each conversation's newest turn: its prompt, its calls, and when its last reply ended", () => {
    const turns = fold(
      [2, 1, prompt],
      [3, 2, started],
      [4, 3, completed],
      [5, 2, started],
      [6, 5, completed],
      [8, 7, prompt],
    );
    expect(turns.newest.get(1)).toEqual({ prompt: 2, started: 20, last: 60, calls: [3, 5] });
    expect(turns.newest.get(7)).toEqual({ prompt: 8, started: 80, last: 80, calls: [] });
  });

  test("a new prompt starts the conversation's turn afresh", () => {
    const turns = fold([2, 1, prompt], [3, 2, started], [4, 1, prompt]);
    expect(turns.newest.get(1)).toEqual({ prompt: 4, started: 40, last: 40, calls: [] });
  });

  test("leaves alone a call made for an earlier prompt, and a reply it does not know", () => {
    const turns = fold([2, 1, prompt], [3, 1, prompt], [4, 2, started], [5, 99, completed]);
    expect(turns.newest.get(1)).toEqual({ prompt: 3, started: 30, last: 30, calls: [] });
  });
});

function totals(counts: [EventId, { inputTokens?: number; outputTokens?: number }][]) {
  const state: TotalsState = { ...EMPTY_TOTALS_STATE, counts: new Map(counts) };
  return state;
}

const TURN: Turn = { prompt: 2, started: 1_000, last: 9_000, calls: [3, 5] };

describe("turnCountsOf", () => {
  test("adds up what every round sent and wrote, and takes until its last reply when idle", () => {
    const counts = turnCountsOf(
      TURN,
      totals([
        [3, { inputTokens: 1000, outputTokens: 40 }],
        [5, { inputTokens: 1100, outputTokens: 60 }],
      ]),
      undefined,
      false,
      20_000,
    );
    expect(counts).toEqual({
      input: 2100,
      uncounted: false,
      output: 100,
      speed: undefined,
      rounds: 2,
      took: 8_000,
      cost: { ...NO_COSTS, unpriced: 2 },
    });
  });

  test("reckons the reply arriving, with its speed, and takes until now while working", () => {
    const arriving = {
      call: 5,
      since: 10_000,
      input: 1100,
      characters: 600,
      tokens: 200,
      rate: RECKONED,
    };
    const counts = turnCountsOf(
      TURN,
      totals([
        [3, { inputTokens: 1000, outputTokens: 40 }],
        [5, { inputTokens: 1100, outputTokens: 1 }],
      ]),
      arriving,
      true,
      14_000,
    );
    expect(counts).toEqual({
      input: 2100,
      uncounted: false,
      output: 240,
      speed: 50,
      rounds: 2,
      took: 13_000,
      cost: { ...NO_COSTS, unpriced: 2 },
    });
  });

  test("says when a request is not counted yet, and gives no speed in a reply's first moment", () => {
    const arriving = {
      call: 5,
      since: 13_800,
      input: undefined,
      characters: 3,
      tokens: 1,
      rate: RECKONED,
    };
    const counts = turnCountsOf(TURN, totals([[3, { inputTokens: 1000 }]]), arriving, true, 14_000);
    expect([counts.input, counts.uncounted, counts.speed]).toEqual([1000, true, undefined]);
  });
});

describe("turnCountsOf, the cost", () => {
  const TABLE = {
    asOf: "2026-11-24",
    source: "a page",
    unlisted: "unknown",
    models: [
      {
        model: "m",
        rates: { input: 1, output: 2, cacheRead: 0.1, cacheWrite5m: 1.25, cacheWrite1h: 2 },
      },
    ],
  } as const;

  test("prices the turn's own rounds, and not a call of another turn", () => {
    const priced = { table: TABLE, model: "m", at: 0 };
    const state: TotalsState = {
      ...EMPTY_TOTALS_STATE,
      counts: new Map([
        [3, { inputTokens: 1_000_000, outputTokens: 0 }],
        [5, { inputTokens: 0, outputTokens: 1_000_000 }],
        [7, { inputTokens: 1_000_000, outputTokens: 1_000_000 }],
      ]),
      prices: new Map([
        [3, priced],
        [5, priced],
        [7, priced],
      ]),
    };
    const { cost } = turnCountsOf(TURN, state, undefined, false, 20_000);
    expect([cost.total, cost.input, cost.output, cost.priced]).toEqual([3, 1, 2, 2]);
  });
});

describe("accountAlertsOf", () => {
  const NOW = Date.parse("2026-11-25T12:00:00Z");
  const LATER = "2026-11-25T12:05:00Z";
  const limit = (remaining: number, reset = LATER) => ({ limit: 100, remaining, reset });
  const withLimits = (
    ...models: Array<[model: string, at: number, limits: RateLimits["limits"]]>
  ): RateLimitState => ({
    ...NO_RATE_LIMITS,
    newest: new Map(
      models.map(([model, at, limits]) => [
        `anthropic ${model}`,
        { provider: "anthropic", model, at, limits },
      ]),
    ),
  });

  test("says nothing while all is well", () => {
    expect(accountAlertsOf(NO_RATE_LIMITS, NOW)).toEqual([]);
    expect(accountAlertsOf(withLimits(["m", 1, { requests: limit(50) }]), NOW)).toEqual([]);
  });

  test("names a model under a tenth of its tightest limit, and not one at a tenth exactly", () => {
    const alerts = accountAlertsOf(
      withLimits(
        ["low", 2, { requests: limit(50), tokens: limit(6) }],
        ["edge", 1, { tokens: limit(10) }],
      ),
      NOW,
    );
    expect(
      alerts.map((alert) => (alert.kind === "low" ? alert.card.limits.model : alert.kind)),
    ).toEqual(["low"]);
  });

  test("leaves out a limit that has filled again since, and a model with no limit", () => {
    const alerts = accountAlertsOf(
      withLimits(["refilled", 2, { tokens: limit(1, "2026-11-25T11:59:00Z") }], ["none", 1, {}]),
      NOW,
    );
    expect(alerts).toEqual([]);
  });

  test("puts a pause at a spend limit first", () => {
    const reached = { kind: "spend_cap", at: 5, message: "paused" } as const;
    const alerts = accountAlertsOf(
      { ...withLimits(["low", 2, { tokens: limit(1) }]), reached },
      NOW,
    );
    expect(alerts.map(({ kind }) => kind)).toEqual(["paused", "low"]);
    expect(alerts[0]).toEqual({ kind: "paused", reached });
  });
});
