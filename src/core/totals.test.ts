import { describe, expect, test } from "bun:test";
import type { EventBody, EventId } from "./agent-event.ts";
import { createEventLog } from "./event-log.ts";
import { applyTotalsEvent, contextOf, EMPTY_TOTALS_STATE, NO_TOTALS, totalsOf } from "./totals.ts";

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
