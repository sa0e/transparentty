import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "./agent-event.ts";
import {
  applySummaryEvent,
  asksIn,
  NO_SUMMARIES,
  reliefIn,
  reliefSpan,
  summariesIn,
  turnsSpan,
} from "./summary.ts";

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

describe("reliefIn and reliefSpan (ADR-0044)", () => {
  const at = (id: number, parent: number) => ({ id, time: 0, parent });
  const started = (id: number, through: number, after?: number): AgentEvent => ({
    ...at(id, 1),
    kind: "relief_started",
    conversation: 100,
    reason: "ceiling",
    shape: "round",
    held: 5000,
    window: 8448,
    ceiling: 4224,
    through,
    ...(after === undefined ? {} : { after }),
    provider: "p",
    model: "m",
    prompt: "relief",
    text: "Summarize.",
  });

  test("holds a conversation's newest relief in force, none for one that failed", () => {
    const events: AgentEvent[] = [
      started(20, 3),
      { ...at(21, 20), kind: "relief_applied", text: "First.", usage: {} },
      started(30, 5),
      { ...at(31, 30), kind: "relief_failed", why: "not_shorter", usage: {} },
      started(40, 7),
      { ...at(41, 40), kind: "relief_applied", text: "Second.", usage: {} },
    ];
    const state = events.reduce(applySummaryEvent, NO_SUMMARIES);
    expect(reliefIn(state, 100)).toEqual({
      id: 41,
      version: 41,
      shape: "round",
      prompt: 1,
      through: 7,
      text: "Second.",
    });
    expect(reliefIn(state, 200)).toBeUndefined();
  });

  test("gives an edited summary a version of its own, and undoing the newest brings back the one before", () => {
    const events: AgentEvent[] = [
      started(20, 3),
      { ...at(21, 20), kind: "relief_applied", text: "First.", usage: {} },
      started(40, 7),
      { ...at(41, 40), kind: "relief_applied", text: "Second.", usage: {} },
      { ...at(50, 100), kind: "relief_edited", relief: 41, text: "Mine." },
    ];
    const edited = events.reduce(applySummaryEvent, NO_SUMMARIES);
    expect(reliefIn(edited, 100)).toMatchObject({ id: 41, version: 50, text: "Mine." });
    const undone = applySummaryEvent(edited, {
      ...at(51, 100),
      kind: "relief_undone",
      relief: 41,
    });
    expect(reliefIn(undone, 100)).toMatchObject({ id: 21, version: 21, text: "First." });
  });

  // A turn of three rounds: its prompt, two rounds that the summary stands for, and the newest.
  const messages = [
    { id: 1, role: "user" },
    { id: 2, role: "assistant" },
    { id: 3, role: "tool" },
    { id: 4, role: "assistant" },
    { id: 5, role: "tool" },
    { id: 6, role: "assistant" },
    { id: 7, role: "tool" },
  ] as const;
  const relief = { id: 50, version: 50, shape: "round" as const, prompt: 1, through: 5, text: "s" };

  test("goes after the turn's prompt when the prompt stands among its messages", () => {
    expect(reliefSpan([...messages], relief)).toEqual({ start: 0, end: 5, anchor: 0 });
  });

  test("goes ahead of the new prompt that follows its messages, for a relief made at a turn's start", () => {
    const start = { ...relief, shape: "start" as const, prompt: 7, through: 6 };
    expect(reliefSpan([...messages, { id: 8, role: "user" }].slice(0, 7), { ...start })).toEqual({
      start: 0,
      end: 6,
      anchor: 6,
      ahead: true,
    });
  });

  test("starts after the newest pin, going after it when it is a tool's, or alone after a reply", () => {
    expect(reliefSpan([...messages], { ...relief, after: 3 })).toEqual({
      start: 3,
      end: 5,
      anchor: 2,
    });
    expect(reliefSpan([...messages], { ...relief, after: 2 })).toEqual({ start: 2, end: 5 });
    expect(reliefSpan([...messages], { ...relief, through: 9 })).toBeUndefined();
  });
});
