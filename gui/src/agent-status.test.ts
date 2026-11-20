import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { historyOf } from "../../src/core/history.ts";
import type { AssistantBlock } from "../../src/core/reply.ts";
import { numbered, toolRoundBodies } from "../../test/fixtures/tool-round.ts";
import { applyActivityEvent, NO_ACTIVITY } from "./activity.ts";
import { agentStatusOf, applySideCallsEvent, NO_SIDE_CALLS } from "./agent-status.ts";
import { callRowsOf } from "./call-feed.ts";
import { applyCallsEvent, NO_CALLS } from "./calls.ts";

type Linked = EventBody & { readonly parent?: number };

// The conversation 1, its prompt 2 and its model call 3, as the tool round begins (`tool-round.ts`).
const round = toolRoundBodies();
const statusAfter = (bodies: readonly Linked[], conversation = 1) => {
  const events: AgentEvent[] = numbered(bodies);
  const history = historyOf(events);
  const rows = callRowsOf(history, events.reduce(applyCallsEvent, NO_CALLS));
  const activity = events.reduce(applyActivityEvent, NO_ACTIVITY);
  const side = events.reduce(applySideCallsEvent, NO_SIDE_CALLS);
  return agentStatusOf(conversation, history, activity, rows, side);
};
const starts = (index: number, block: AssistantBlock): Linked => ({
  kind: "reply",
  event: { type: "block_start", index, block },
  parent: 3,
});
const ERROR = { name: "ApiError", message: "Overloaded", errorType: "overloaded_error" };
// A turn whose one reply wrote two lines of text and ended: events 1 to 9.
const replied: Linked[] = [
  ...round.slice(0, 4),
  starts(0, { type: "text", text: "" }),
  { kind: "reply", event: { type: "text_delta", index: 0, text: "Done.\nAll of it." }, parent: 3 },
  { kind: "reply", event: { type: "block_stop", index: 0 }, parent: 3 },
  { kind: "reply", event: { type: "message_end" }, parent: 3 },
  {
    kind: "reply_completed",
    stop: "end",
    stopReason: "end_turn",
    model: "m",
    usage: { inputTokens: 1, outputTokens: 1 },
    parent: 3,
  },
];

describe("agentStatusOf", () => {
  test("follows a reply as it is written: before its first block, reasoning, text, a call", () => {
    const begun = round.slice(0, 4);

    expect(statusAfter(round.slice(0, 3))).toEqual({ kind: "writing", block: "none" });
    expect(statusAfter(begun)).toEqual({ kind: "writing", block: "none" });
    expect(statusAfter([...begun, starts(0, { type: "thinking", text: "" })])).toEqual({
      kind: "writing",
      block: "reasoning",
    });
    expect(
      statusAfter([
        ...begun,
        starts(0, { type: "thinking", text: "" }),
        starts(1, { type: "text", text: "" }),
      ]),
    ).toEqual({ kind: "writing", block: "text" });
    expect(statusAfter(round.slice(0, 5))).toEqual({
      kind: "writing",
      block: "call",
      tool: "clock",
    });
  });

  test("names the call about to run, the one that waits for you, and the one running", () => {
    const asked = round.slice(0, 12);

    expect(statusAfter(asked)).toEqual({ kind: "writing", block: "call", tool: "clock" });
    expect(
      statusAfter([...asked, { kind: "permission_asked", item: 5, name: "clock", parent: 3 }]),
    ).toMatchObject({ kind: "waiting", call: { item: 5 }, more: 0 });
    expect(statusAfter(round.slice(0, 13))).toMatchObject({
      kind: "running",
      call: { item: 5, name: "clock" },
      more: 0,
    });
  });

  test("says when a reply is being stopped, or waits to be sent again", () => {
    const begun = round.slice(0, 4);
    const retry = {
      kind: "retry_scheduled",
      attempt: 2,
      maxAttempts: 3,
      waitMs: 1000,
      waitFrom: "backoff",
      error: ERROR,
      parent: 3,
    } as const;

    expect(
      statusAfter([...begun, { kind: "cancel_requested", source: "client", parent: 2 }]),
    ).toEqual({ kind: "stopping" });
    expect(statusAfter([...round.slice(0, 3), retry])).toEqual({ kind: "retrying" });
  });

  test("when idle, says how its last reply ended, or nothing before its first", () => {
    expect(statusAfter(round.slice(0, 2))).toEqual({ kind: "idle" });
    expect(statusAfter(replied)).toEqual({
      kind: "idle",
      last: { outcome: "completed", text: "Done.\nAll of it.", asked: false },
    });
    expect(
      statusAfter([...round.slice(0, 3), { kind: "reply_failed", error: ERROR, parent: 3 }]),
    ).toEqual({
      kind: "idle",
      last: { outcome: "failed", error: ERROR },
    });
  });

  test("counts rationing and summary calls for their own conversation, and none from a run before", () => {
    const ration: Linked = {
      kind: "ration_started",
      item: 5,
      provider: "p",
      model: "m",
      parent: 2,
    };
    const summary: Linked = {
      kind: "summary_started",
      from: 2,
      to: 2,
      provider: "p",
      model: "m",
      parent: 1,
    };

    expect(statusAfter([...replied, ration])).toEqual({ kind: "rationing" });
    expect(statusAfter([...replied, ration], 99)).toEqual({ kind: "idle" });
    expect(
      statusAfter([
        ...replied,
        ration,
        { kind: "ration_failed", item: 5, error: ERROR, parent: 10 },
      ]),
    ).toMatchObject({ kind: "idle", last: { outcome: "completed" } });
    expect(statusAfter([...replied, summary])).toEqual({ kind: "summarizing" });
    // Relief's summary is written for the conversation it names, under the turn's prompt (ADR-0044).
    const relief: Linked = {
      kind: "relief_started",
      conversation: 1,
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
      parent: 2,
    };
    expect(statusAfter([...replied, relief])).toEqual({ kind: "summarizing" });
    expect(
      statusAfter([
        ...replied,
        relief,
        { kind: "relief_applied", text: "s", usage: {}, parent: 10 },
      ]),
    ).toMatchObject({ kind: "idle" });
    expect(
      statusAfter([
        ...replied,
        summary,
        { kind: "session_started", session: "s", file: "f", resumedAfter: 10 },
      ]),
    ).toMatchObject({ kind: "idle" });
  });
});
