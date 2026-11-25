import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody, EventId } from "../../src/core/agent-event.ts";
import { NO_MODEL_LISTS } from "../../src/core/models.ts";
import type { OmissionReason } from "../../src/core/selection.ts";
import { type CallKind, EMPTY_TOTALS_STATE, type TotalsState } from "../../src/core/totals.ts";
import type { UsageUpdate } from "../../src/core/usage.ts";
import { type Contexts, EMPTY_CONTEXTS } from "./context.ts";
import { type Desk, type DeskItem, EMPTY_DESK_VIEW, type ItemKind } from "./desk.ts";
import {
  type Arrivals,
  agentContextOf,
  applyArrivalEvent,
  arrivingOf,
  fillOf,
  NO_ARRIVALS,
  RECKONED,
  rateOf,
} from "./fill.ts";

function item(id: EventId, kind: ItemKind, characters: number): DeskItem {
  const role = kind === "you" ? "user" : "assistant";
  return { id, kind, role, block: { id, type: "text", text: "x".repeat(characters) }, characters };
}

function off(id: EventId, characters: number, reason: OmissionReason) {
  return { ...item(id, "reply", characters), reason };
}

const DESK: Desk = {
  piles: [
    { kind: "you", items: [item(1, "you", 400)], characters: 400 },
    { kind: "reply", items: [item(2, "reply", 600), item(3, "reply", 200)], characters: 800 },
  ],
  off: [off(4, 1000, "removed"), off(5, 80, "arriving")],
  sent: [item(1, "you", 400), item(2, "reply", 600), item(3, "reply", 200)],
  summaries: [],
  items: 3,
  characters: 1200,
  offered: [
    {
      name: "read_file",
      description: "Reads a file.",
      inputSchema: {},
      readOnly: true,
      characters: 300,
    },
  ],
  told: [
    { kind: "prompt", name: "local", file: "/prompts/local.md", text: "p".repeat(200) },
    { kind: "memory", name: "memory", file: "/memory.md", text: "m".repeat(100) },
  ],
  refused: [],
};

const QUARTER = { perCharacter: 0.25 };

describe("fillOf", () => {
  test("opens the messages into the piles, then the summaries sent in place of turns", () => {
    const summary = {
      kind: "summary" as const,
      id: 9,
      of: "turns" as const,
      text: "s".repeat(120),
      characters: 120,
    };
    const fill = fillOf({ ...DESK, summaries: [summary] }, QUARTER, 200_000);
    expect(fill.messages.at(-1)).toEqual({
      kind: "summary",
      count: 1,
      characters: 120,
      tokens: 30,
    });
    expect(fill.parts.at(-1)).toEqual({
      kind: "messages",
      count: 4,
      characters: 1320,
      tokens: 330,
    });
  });

  test("gives each part its characters at the rate, in the order a request sends them", () => {
    const fill = fillOf(DESK, QUARTER, 200_000);
    expect(fill.parts).toEqual([
      { kind: "prompt", count: 1, characters: 200, tokens: 50 },
      { kind: "memory", count: 1, characters: 100, tokens: 25 },
      { kind: "tools", count: 1, characters: 300, tokens: 75 },
      { kind: "messages", count: 3, characters: 1200, tokens: 300 },
    ]);
    expect(fill.messages).toEqual([
      { kind: "you", count: 1, characters: 400, tokens: 100 },
      { kind: "reply", count: 2, characters: 800, tokens: 200 },
    ]);
    expect(fill.used).toBe(450);
  });

  test("keeps an empty row for AGENTS.md when the fence refused it, so why can be read", () => {
    const refused = [
      {
        part: "agents_md" as const,
        name: "AGENTS.md",
        file: "/w/AGENTS.md",
        why: "outside" as const,
      },
    ];
    const fill = fillOf({ ...DESK, refused }, QUARTER, 200_000);
    expect(fill.parts.map(({ kind, count }) => [kind, count])).toEqual([
      ["prompt", 1],
      ["agents_md", 0],
      ["memory", 1],
      ["tools", 1],
      ["messages", 3],
    ]);
    expect(fill.used).toBe(450);
  });

  test("keeps relief's room below the window, and what is left above it is free", () => {
    const fill = fillOf(DESK, QUARTER, 200_000);
    expect(fill.kept).toBe(30_000);
    expect(fill.free).toBe(200_000 - 450 - 30_000);
  });

  test("without a window, says nothing of room", () => {
    const fill = fillOf(DESK, QUARTER, undefined);
    expect([fill.window, fill.kept, fill.free]).toEqual([undefined, undefined, undefined]);
  });

  test("counts what will not be sent apart, leaving out a reply still arriving", () => {
    expect(fillOf(DESK, QUARTER, undefined).off).toEqual({
      kind: "off",
      count: 1,
      characters: 1000,
      tokens: 250,
    });
  });

  test("adds a reply that is arriving to the messages, and to what is used", () => {
    const arriving = { call: 7, since: 0, input: 460, characters: 40, tokens: 10, rate: RECKONED };
    const fill = fillOf(DESK, QUARTER, undefined, arriving);
    expect(fill.messages.at(-1)).toEqual({
      kind: "arriving",
      count: 1,
      characters: 40,
      tokens: 10,
    });
    expect(fill.parts.at(-1)).toEqual({
      kind: "messages",
      count: 4,
      characters: 1240,
      tokens: 310,
    });
    expect(fill.used).toBe(460);
  });
});

function totals(counts: [EventId, UsageUpdate][], kinds: [EventId, CallKind][]): TotalsState {
  return {
    counts: new Map(counts),
    kinds: new Map(kinds),
    callIn: new Map(),
    promptIn: new Map(),
  };
}

function contexts(...sent: [call: EventId, characters: number][]): Contexts {
  return {
    calls: new Map(),
    list: sent.map(([call, characters]) => ({
      request: call + 1,
      call,
      sentAt: 0,
      settings: [],
      items: [],
      unread: undefined,
      characters,
      usage: undefined,
    })),
  };
}

const everyCall = () => true;

describe("rateOf", () => {
  test("sets the newest counted request's tokens against its characters, the cache's included", () => {
    const counted = totals(
      [
        [10, { inputTokens: 900, cacheReadTokens: 100 }],
        [20, { inputTokens: 5000 }],
        [30, {}],
      ],
      [
        [10, "turn"],
        [20, "summary"],
        [30, "turn"],
      ],
    );
    expect(rateOf(counted, contexts([10, 4000], [20, 100]), everyCall)).toEqual({
      perCharacter: 0.25,
      from: { tokens: 1000, characters: 4000 },
    });
  });

  test("falls back to relief's rule before a request of the conversation is counted", () => {
    const counted = totals([[10, { inputTokens: 900 }]], [[10, "turn"]]);
    expect(rateOf(counted, contexts([10, 4000]), (call) => call !== 10)).toBe(RECKONED);
  });
});

/** Folds bodies with the ids given, as the log would number them. */
function fold(...events: Array<[id: EventId, parent: EventId, EventBody]>): Arrivals {
  return events
    .map(([id, parent, body]): AgentEvent => ({ ...body, id, time: id, parent }))
    .reduce(applyArrivalEvent, NO_ARRIVALS);
}

const started: EventBody = {
  kind: "model_call_started",
  provider: "anthropic",
  model: "m",
  maxTokens: 1000,
  settings: {},
  reasoning: "always",
};

function piece(type: "text_delta" | "thinking_delta" | "tool_input_delta", text: string) {
  return { kind: "reply", event: { type, index: 0, text } } as const;
}

describe("applyArrivalEvent", () => {
  test("adds up a reply's reasoning, text and calls' input until it ends", () => {
    const arriving = fold(
      [5, 1, started],
      [6, 5, piece("thinking_delta", "abc")],
      [7, 5, piece("text_delta", "hello")],
      [8, 5, piece("tool_input_delta", '{"a"')],
      [9, 99, piece("text_delta", "not this call's")],
    );
    expect(arriving.open).toEqual(new Map([[5, { characters: 12, since: 6 }]]));

    const ended = applyArrivalEvent(arriving, {
      kind: "reply_cancelled",
      by: 9,
      id: 10,
      time: 10,
      parent: 5,
    });
    expect(ended.open).toEqual(new Map());
    expect(ended.ended).toEqual(new Map([[5, 12]]));
  });
});

describe("arrivingOf", () => {
  test("gives the provider's count of what was sent, and the reply so far at the last reply's rate", () => {
    const arrivals: Arrivals = {
      open: new Map([[30, { characters: 600, since: 1000 }]]),
      ended: new Map([[20, 900]]),
    };
    const counted = totals(
      [
        [20, { inputTokens: 50, outputTokens: 300 }],
        [30, { inputTokens: 70, cacheReadTokens: 1000 }],
      ],
      [],
    );
    expect(arrivingOf(arrivals, counted, everyCall)).toEqual({
      call: 30,
      since: 1000,
      input: 1070,
      characters: 600,
      tokens: 200,
      rate: { perCharacter: 1 / 3, from: { tokens: 300, characters: 900 } },
    });
  });

  test("says nothing of the input until the provider counts it, and is nothing with no reply arriving", () => {
    const arrivals: Arrivals = { open: new Map([[30, { characters: 90 }]]), ended: new Map() };
    expect(arrivingOf(arrivals, totals([], []), everyCall)).toEqual({
      call: 30,
      since: undefined,
      input: undefined,
      characters: 90,
      tokens: 30,
      rate: RECKONED,
    });
    expect(arrivingOf(NO_ARRIVALS, totals([], []), everyCall)).toBeUndefined();
  });
});

describe("agentContextOf", () => {
  test("has no desk and no fill before a model was asked, and reckons at relief's rule", () => {
    const folds = {
      view: EMPTY_DESK_VIEW,
      contexts: EMPTY_CONTEXTS,
      totals: EMPTY_TOTALS_STATE,
      lists: NO_MODEL_LISTS,
      arrivals: NO_ARRIVALS,
    };
    expect(agentContextOf(folds, 1)).toEqual({
      model: undefined,
      desk: undefined,
      fill: undefined,
      rate: RECKONED,
      arriving: undefined,
    });
  });
});
