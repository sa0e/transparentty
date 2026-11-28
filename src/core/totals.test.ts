import { describe, expect, test } from "bun:test";
import type { EventBody, EventId } from "./agent-event.ts";
import { createEventLog } from "./event-log.ts";
import {
  applyTotalsEvent,
  contextOf,
  costsOf,
  costsOfCalls,
  EMPTY_TOTALS_STATE,
  lastCostOf,
  NO_COSTS,
  NO_TOTALS,
  pricingOf,
  totalsOf,
} from "./totals.ts";

const CALL: EventBody = {
  kind: "model_call_started",
  provider: "p",
  model: "m",
  maxTokens: 1,
  settings: {},
  reasoning: "while_unchanged",
};

describe("totalsOf", () => {
  test("sums each conversation's own calls, a stopped reply's first counts included, and the session's", () => {
    const log = createEventLog(() => 0);
    const add = (body: EventBody, parent?: EventId) => log.append(body, parent).id;
    const one = add({ kind: "conversation_started" });
    const two = add({ kind: "conversation_started" });
    const ask = (conversation: EventId) =>
      add(CALL, add({ kind: "prompt_submitted", text: "p", source: "client" }, conversation));

    // A completed reply: its counts as they arrived, then its own last word.
    const first = ask(one);
    add(
      {
        kind: "reply",
        event: {
          type: "message_start",
          id: "x",
          model: "m",
          usage: { inputTokens: 4, cacheWriteTokens: 2348, cacheReadTokens: 0 },
        },
      },
      first,
    );
    add({ kind: "reply", event: { type: "message_delta", usage: { outputTokens: 10 } } }, first);
    add(
      {
        kind: "reply_completed",
        stop: "end",
        stopReason: "end_turn",
        model: "m",
        usage: {
          inputTokens: 4,
          outputTokens: 10,
          cacheWriteTokens: 2348,
          cacheReadTokens: 0,
          cacheWrite1hTokens: 0,
        },
      },
      first,
    );
    // A reply stopped after its first count.
    const stopped = ask(one);
    add(
      {
        kind: "reply",
        event: {
          type: "message_start",
          id: "y",
          model: "m",
          usage: { inputTokens: 4, cacheReadTokens: 2348, cacheWriteTokens: 23 },
        },
      },
      stopped,
    );
    // A call in the other conversation that its provider never counted.
    ask(two);

    const state = log.since().reduce(applyTotalsEvent, EMPTY_TOTALS_STATE);
    expect(totalsOf(state, one)).toEqual({
      requests: 2,
      uncounted: 0,
      sent: 8,
      read: 2348,
      written: 2371,
      writtenHour: 0,
      generated: 10,
    });
    expect(totalsOf(state, two)).toEqual({ ...NO_TOTALS, requests: 1, uncounted: 1 });
    expect(totalsOf(state)).toMatchObject({ requests: 3, uncounted: 1, written: 2371 });
  });
});

describe("totalsOf, with rationing", () => {
  test("counts a rationing call with the conversation of the turn it rationed (ADR-0032)", () => {
    const log = createEventLog(() => 0);
    const add = (body: EventBody, parent?: EventId) => log.append(body, parent).id;
    const conversation = add({ kind: "conversation_started" });
    const prompt = add({ kind: "prompt_submitted", text: "p", source: "client" }, conversation);
    const started = add({ kind: "ration_started", item: 9, provider: "p", model: "m" }, prompt);
    add(
      {
        kind: "ration_finished",
        item: 9,
        text: "gist",
        applied: true,
        usage: { inputTokens: 1600, outputTokens: 40 },
      },
      started,
    );

    const state = log.since().reduce(applyTotalsEvent, EMPTY_TOTALS_STATE);
    expect(totalsOf(state, conversation)).toMatchObject({ requests: 1, sent: 1600, generated: 40 });
  });
});

describe("contextOf, and totalsOf by kind", () => {
  test("is the newest counted turn's input, passing over a rationing call and a call not yet counted", () => {
    const log = createEventLog(() => 0);
    const add = (body: EventBody, parent?: EventId) => log.append(body, parent).id;
    const counted = (call: EventId, usage: { inputTokens: number; cacheReadTokens?: number }) =>
      add({ kind: "reply", event: { type: "message_start", id: "x", model: "m", usage } }, call);
    const conversation = add({ kind: "conversation_started" });
    const other = add({ kind: "conversation_started" });
    const prompt = add({ kind: "prompt_submitted", text: "p", source: "client" }, conversation);

    const state = () => log.since().reduce(applyTotalsEvent, EMPTY_TOTALS_STATE);
    expect(contextOf(state(), conversation)).toBeUndefined();

    counted(add(CALL, prompt), { inputTokens: 10, cacheReadTokens: 2000 });
    const ration = add({ kind: "ration_started", item: 9, provider: "p", model: "m" }, prompt);
    add(
      {
        kind: "ration_finished",
        item: 9,
        text: "gist",
        applied: true,
        usage: { inputTokens: 1600, outputTokens: 40 },
      },
      ration,
    );
    add(CALL, prompt);
    expect(contextOf(state(), conversation)).toBe(2010);
    expect(contextOf(state(), other)).toBeUndefined();
    expect(totalsOf(state(), conversation, ["ration", "summary"])).toMatchObject({
      requests: 1,
      sent: 1600,
      generated: 40,
    });
    expect(totalsOf(state(), undefined, ["turn"])).toMatchObject({ requests: 2, sent: 10 });
  });

  test("counts relief's summary call with its conversation, and never as its context (ADR-0044)", () => {
    const log = createEventLog(() => 0);
    const add = (body: EventBody, parent?: EventId) => log.append(body, parent).id;
    const conversation = add({ kind: "conversation_started" });
    const prompt = add({ kind: "prompt_submitted", text: "p", source: "client" }, conversation);
    const call = add(CALL, prompt);
    add(
      {
        kind: "reply",
        event: { type: "message_start", id: "x", model: "m", usage: { inputTokens: 900 } },
      },
      call,
    );
    const relief = add(
      {
        kind: "relief_started",
        conversation,
        reason: "ceiling",
        shape: "round",
        held: 5000,
        window: 8448,
        ceiling: 4224,
        through: 3,
        provider: "p",
        model: "m",
        prompt: "relief",
        text: "Summarize.",
      },
      prompt,
    );
    add(
      { kind: "relief_applied", text: "s", usage: { cacheReadTokens: 4800, outputTokens: 300 } },
      relief,
    );
    const state = log.since().reduce(applyTotalsEvent, EMPTY_TOTALS_STATE);
    expect(contextOf(state, conversation)).toBe(900);
    expect(totalsOf(state, conversation, ["relief"])).toMatchObject({
      requests: 1,
      read: 4800,
      generated: 300,
    });
  });
});

describe("costsOf", () => {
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
  const FREE = { asOf: "2026-11-24", source: "own server", unlisted: "free", models: [] } as const;
  const MILLION = 1_000_000;
  const callOn = (provider: string, model: string): EventBody => ({
    kind: "model_call_started",
    provider,
    model,
    maxTokens: 1,
    settings: {},
    reasoning: "while_unchanged",
  });

  /** A session on three providers: one priced, one free, one with no table; and a call not yet counted. */
  function session() {
    const log = createEventLog(() => 0);
    const add = (body: EventBody, parent?: EventId) => log.append(body, parent).id;
    add({
      kind: "providers_available",
      providers: [
        { name: "p", model: "m", reasoning: "while_unchanged", prices: TABLE },
        { name: "local", model: "q", reasoning: "never", prices: FREE },
        { name: "bare", model: "x", reasoning: "always" },
      ],
    });
    const one = add({ kind: "conversation_started" });
    const two = add({ kind: "conversation_started" });
    const prompt = (conversation: EventId) =>
      add({ kind: "prompt_submitted", text: "p", source: "client" }, conversation);
    const answered = (call: EventId, model: string, usage: object) =>
      add({ kind: "reply_completed", stop: "end", stopReason: "end_turn", model, usage }, call);

    // Asked for an alias the table lacks, answered by the model it prices: the answer is what is billed.
    const asked = prompt(one);
    const first = add(callOn("p", "m-latest"), asked);
    answered(first, "m", {
      inputTokens: MILLION,
      cacheReadTokens: MILLION,
      outputTokens: MILLION / 2,
    });
    const ration = add({ kind: "ration_started", item: asked, provider: "p", model: "m" }, asked);
    add(
      {
        kind: "ration_finished",
        item: asked,
        text: "t",
        usage: { inputTokens: MILLION },
        applied: true,
      },
      ration,
    );
    const pending = add(callOn("p", "m"), prompt(one));

    const free = add(callOn("local", "q"), prompt(two));
    answered(free, "q", { outputTokens: 9 });
    answered(add(callOn("bare", "x"), prompt(two)), "x", { outputTokens: 9 });
    const state = log.since().reduce(applyTotalsEvent, EMPTY_TOTALS_STATE);
    return { state, one, two, first, pending, free, ration };
  }

  test("prices a conversation's calls by the model that answered, side work included or apart", () => {
    const { state, one } = session();

    expect(costsOf(state, one)).toMatchObject({
      input: 2,
      cacheRead: 0.1,
      output: 1,
      total: 3.1,
      cacheSaved: 0.9,
      priced: 2,
      uncounted: 1,
    });
    expect(costsOf(state, one, ["turn"]).total).toBeCloseTo(2.1, 9);
    expect(costsOf(state, one, ["ration"]).total).toBe(1);
  });

  test("counts the session's free calls, those with no price known, and those not counted", () => {
    const { state } = session();

    expect(costsOf(state)).toMatchObject({ priced: 2, free: 1, unpriced: 1, uncounted: 1 });
    expect(costsOf(EMPTY_TOTALS_STATE)).toEqual(NO_COSTS);
  });

  test("prices only the calls named, across conversations, and leaves out a call it never saw", () => {
    const { state, first, pending, free, ration } = session();

    expect(costsOfCalls(state, [first]).total).toBeCloseTo(2.1, 9);
    expect(costsOfCalls(state, [first]).priced).toBe(1);
    expect(costsOfCalls(state, [first, pending, free, 999])).toMatchObject({
      priced: 1,
      free: 1,
      uncounted: 1,
      unpriced: 0,
    });
    expect(costsOfCalls(state, [ration]).total).toBe(1);
    expect(costsOfCalls(state, [])).toEqual(NO_COSTS);
  });

  test("gives a conversation's newest counted call of its own", () => {
    const { state, one, two } = session();

    const last = lastCostOf(state, one);
    expect(last?.kind === "priced" ? last.cost.total : undefined).toBeCloseTo(2.1, 9);
    expect(lastCostOf(state, two)).toEqual({ kind: "unpriced" });
    expect(lastCostOf(state, 999)).toBeUndefined();
  });

  test("knows no price for a call logged before the providers carried their tables", () => {
    const log = createEventLog(() => 0);
    const call = log.append(CALL).id;
    log.append(
      {
        kind: "reply_completed",
        stop: "end",
        stopReason: "end_turn",
        model: "m",
        usage: { outputTokens: 5 },
      },
      call,
    );

    expect(pricingOf(log.since().reduce(applyTotalsEvent, EMPTY_TOTALS_STATE), call)).toEqual({
      kind: "unpriced",
    });
  });
});
