import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody, EventId } from "../../src/core/agent-event.ts";
import type { TotalsState } from "../../src/core/totals.ts";
import { RECKONED } from "./fill.ts";
import { applyTurnEvent, NO_TURNS, type Turn, type Turns, turnCountsOf } from "./monitor.ts";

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
  const state: TotalsState = {
    counts: new Map(counts),
    kinds: new Map(),
    callIn: new Map(),
    promptIn: new Map(),
  };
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
