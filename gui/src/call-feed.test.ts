import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { historyOf } from "../../src/core/history.ts";
import { toolRound, toolRoundBodies } from "../../test/fixtures/tool-round.ts";
import { callRowsOf } from "./call-feed.ts";
import { applyCallsEvent, NO_CALLS } from "./calls.ts";
import { calledByText } from "./text.ts";

type Linked = EventBody & { readonly parent?: number };

// Each event is recorded 10 ms after the one before it, so a time names its event.
const timed = (events: readonly AgentEvent[]): AgentEvent[] =>
  events.map((event) => ({ ...event, time: 1000 + event.id * 10 }));
const numbered = (bodies: readonly Linked[]): AgentEvent[] =>
  timed(bodies.map((body, index) => ({ ...body, id: index + 1, time: 0 }) as AgentEvent));
const rowsOf = (events: readonly AgentEvent[]) =>
  callRowsOf(historyOf(events), events.reduce(applyCallsEvent, NO_CALLS));

// The round up to the reply's end: the calls are 5 and 8, under the model call 3.
const asked = (): Linked[] => toolRoundBodies().slice(0, 12);

describe("callRowsOf", () => {
  test("lists every call newest first, with its agent and its first prompt, when it was started and how long it ran", () => {
    const agent = {
      name: "reviewer",
      from: "yours" as const,
      file: "reviewer.json",
      description: "",
      prompt: "Review.",
    };
    const rows = rowsOf(timed(toolRound([{ kind: "agent_set", agent, parent: 1 }])));

    expect(rows.map((row) => row.item)).toEqual([8, 5]);
    expect(rows[1]).toEqual({
      item: 5,
      conversation: 1,
      agent: "reviewer",
      prompt: "What time is it?",
      name: "clock",
      what: '{"zone": "UTC"}',
      input: '{"zone": "UTC"}',
      asked: false,
      end: "done",
      at: 1130,
      took: 10,
    });
  });

  test("names its agent by the name you gave it, kept apart from the tool's", () => {
    const [, row] = rowsOf(
      timed(toolRound([{ kind: "agent_renamed", name: "Clocks", parent: 1 }])),
    );
    if (row === undefined) throw new Error("expected the clock's call");

    expect(row).toMatchObject({ title: "Clocks", name: "clock" });
    expect(calledByText(row)).toBe("Clocks (Agent 1)");
  });

  test("names a call by its target, says who decided it, and marks one that waits for an answer", () => {
    const rows = rowsOf(
      numbered([
        ...asked(),
        { kind: "call_target", item: 5, name: "clock", target: { path: "src/a.ts" }, parent: 3 },
        { kind: "permission_asked", item: 5, name: "clock", parent: 3 },
        { kind: "permission_answered", answer: "allow", by: "rule", rule: "r3", parent: 14 },
        { kind: "tool_run_started", item: 5, name: "clock", parent: 3 },
        { kind: "permission_asked", item: 8, name: "clock", parent: 3 },
      ]),
    );

    expect(rows[0]).toMatchObject({ item: 8, end: "waiting", at: 1170 });
    expect(rows[0]?.decision).toBeUndefined();
    expect(rows[1]).toMatchObject({
      item: 5,
      what: "src/a.ts",
      input: '{"zone": "UTC"}',
      decision: { by: "rule", rule: "r3" },
      asked: true,
      end: "running",
      at: 1140,
    });
    expect(rows[1]?.took).toBeUndefined();
  });

  test("a skipped call ends when it is skipped and ran for no time; one not taken up yet is pending", () => {
    const rows = rowsOf(
      numbered([
        ...asked(),
        {
          kind: "tool_run_skipped",
          item: 5,
          name: "clock",
          reason: "round_limit",
          rounds: 1,
          parent: 3,
        },
      ]),
    );

    expect(rows[1]).toMatchObject({ item: 5, end: "not_run", at: 1130 });
    expect(rows[1]?.took).toBeUndefined();
    expect(rows[0]).toMatchObject({ item: 8, end: "pending" });
    expect(rows[0]?.at).toBeUndefined();
  });

  test("names a call that put questions by its first question, and marks it waiting until they are answered", () => {
    const question = {
      question: "Which?",
      options: [{ label: "A" }, { label: "B" }],
      multiple: false,
    };
    const put: Linked[] = [
      ...asked(),
      { kind: "tool_run_started", item: 5, name: "clock", parent: 3 },
      { kind: "question_asked", questions: [question], parent: 13 },
    ];
    const answered: Linked = {
      kind: "question_answered",
      by: "client",
      answers: [{ chosen: ["B"] }],
      parent: 14,
    };

    expect(rowsOf(numbered(put))[1]).toMatchObject({ item: 5, what: "Which?", end: "waiting" });
    expect(rowsOf(numbered([...put, answered]))[1]).toMatchObject({ end: "running" });
  });

  test("keeps the diff of what a run wrote", () => {
    const change = { path: "n.txt", after: "h", diff: "--- a/n.txt\n+++ b/n.txt\n-1\n+2" };
    const events = timed(toolRound()).map((event) =>
      event.id === 14 && event.kind === "tool_run_finished" ? { ...event, change } : event,
    );

    expect(rowsOf(events)[1]?.diff).toBe(change.diff);
  });
});
