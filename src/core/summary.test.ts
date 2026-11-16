import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "./agent-event.ts";
import { applySummaryEvent, asksIn, NO_SUMMARIES, summariesIn, turnsSpan } from "./summary.ts";

describe("turnsSpan", () => {
  // Two turns, the first with a tool round, then a third prompt not yet answered.
  const messages = [
    { id: 1, role: "user" },
    { id: 2, role: "assistant" },
    { id: 3, role: "tool" },
    { id: 4, role: "assistant" },
    { id: 5, role: "user" },
    { id: 6, role: "assistant" },
    { id: 7, role: "user" },
  ];

  test("runs from a prompt up to the next prompt after the last turn's", () => {
    expect(turnsSpan(messages, 1, 1)).toEqual({ start: 0, end: 4 });
    expect(turnsSpan(messages, 1, 5)).toEqual({ start: 0, end: 6 });
    expect(turnsSpan(messages, 7, 7)).toEqual({ start: 6, end: 7 });
  });

  test("has no span for an item that is not a prompt, or turns given the wrong way round", () => {
    expect(turnsSpan(messages, 2, 5)).toBeUndefined();
    expect(turnsSpan(messages, 5, 1)).toBeUndefined();
    expect(turnsSpan(messages, 9, 9)).toBeUndefined();
  });
});

describe("asksIn and summariesIn", () => {
  test("list a conversation's summaries being written, failed, proposed and in force (ADR-0032)", () => {
    const at = (id: number, parent: number) => ({ id, time: 0, parent });
    const events: AgentEvent[] = [
      { ...at(10, 1), kind: "summary_started", from: 2, to: 2, provider: "p", model: "m" },
      { ...at(11, 1), kind: "summary_started", from: 2, to: 5, provider: "p", model: "m" },
      {
        ...at(12, 11),
        kind: "summary_failed",
        error: { name: "NetworkError", message: "refused" },
      },
      { ...at(13, 1), kind: "summary_started", from: 5, to: 5, provider: "p", model: "m" },
      { ...at(14, 13), kind: "summary_proposed", text: "Five.", usage: {} },
    ];
    const state = events.reduce(applySummaryEvent, NO_SUMMARIES);
    expect(asksIn(state, 1)).toEqual([
      { state: "writing", id: 10, from: 2, to: 2 },
      { state: "failed", id: 11, why: "refused" },
      { state: "proposed", id: 13, proposal: 14, text: "Five." },
    ]);
    const accepted = applySummaryEvent(state, {
      ...at(15, 1),
      kind: "summary_accepted",
      proposal: 14,
      text: "Five, edited.",
    });
    expect(asksIn(accepted, 1).map(({ state: was }) => was)).toEqual(["writing", "failed"]);
    expect(summariesIn(accepted, 1)).toEqual([{ id: 15, from: 5, to: 5, text: "Five, edited." }]);
    expect(asksIn(accepted, 2)).toEqual([]);
  });
});
