import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { historyOf } from "../../src/core/history.ts";
import { numbered, toolRoundBodies } from "../../test/fixtures/tool-round.ts";
import { applyActivityEvent, NO_ACTIVITY } from "./activity.ts";
import { agentStatusOf, applySideCallsEvent, listedAgent, NO_SIDE_CALLS } from "./agent-status.ts";
import { callRowsOf } from "./call-feed.ts";
import { applyCallsEvent, NO_CALLS } from "./calls.ts";
import { listedRowsOf, openSubagentsOf, rowsOf } from "./conversations.ts";
import { subagentsOf } from "./subagents.ts";

type Linked = EventBody & { readonly parent?: number };

const reply = (event: Extract<EventBody, { kind: "reply" }>["event"]): Linked => ({
  kind: "reply",
  event,
  parent: 16,
});
/**
 * The boss, conversation 1, whose reply asked for calls 5 and 8 (`tool-round.ts`); call 5's run,
 * 13, starts subagent 14, given its task 15; its model call 16 writes a line and calls
 * list_files, block 21, whose run starts at 27.
 */
const bodies: Linked[] = [
  ...toolRoundBodies().slice(0, 12),
  { kind: "tool_run_started", item: 5, name: "delegate", parent: 3 },
  { kind: "conversation_started", provider: "local", model: "qwen3", boss: 1, parent: 13 },
  {
    kind: "prompt_submitted",
    text: "Count the files\nunder src.",
    source: "agent",
    run: 13,
    parent: 14,
  },
  {
    kind: "model_call_started",
    model: "qwen3",
    maxTokens: 1,
    provider: "local",
    settings: {},
    reasoning: "never",
    parent: 15,
  },
  reply({ type: "message_start", id: "msg_s", model: "qwen3", usage: {} }),
  reply({ type: "block_start", index: 0, block: { type: "text", text: "" } }),
  reply({ type: "text_delta", index: 0, text: "I'll list them." }),
  reply({ type: "block_stop", index: 0 }),
  reply({
    type: "block_start",
    index: 1,
    block: { type: "tool_call", callId: "c9", name: "list_files", input: "" },
  }),
  reply({ type: "tool_input_delta", index: 1, text: '{"path": "src"}' }),
  reply({ type: "block_stop", index: 1 }),
  reply({ type: "message_end" }),
  {
    kind: "reply_completed",
    stop: "tool",
    stopReason: "tool_use",
    model: "qwen3",
    usage: {},
    parent: 16,
  },
  { kind: "call_target", item: 21, name: "list_files", target: { path: "src" }, parent: 16 },
  { kind: "tool_run_started", item: 21, name: "list_files", parent: 16 },
];

function viewOf(events: readonly AgentEvent[]) {
  const history = historyOf(events);
  const calls = events.reduce(applyCallsEvent, NO_CALLS);
  const rows = callRowsOf(history, calls);
  const activity = events.reduce(applyActivityEvent, NO_ACTIVITY);
  const side = events.reduce(applySideCallsEvent, NO_SIDE_CALLS);
  const statusOf = (id: number) => agentStatusOf(id, history, activity, rows, side);
  // The rows the Session panel and the Monitor draw, with `shown` the agent the page shows (ADR-0059).
  const listed = (shown?: number) =>
    listedRowsOf(history, (id) => listedAgent(id, history, activity, rows, side, shown)).map(
      ({ id }) => id,
    );
  return { history, calls, rows, statusOf, listed };
}

/**
 * The subagent's list_files run ends at 28; its second model call, 29, answers with no
 * tool and ends at 35; then the boss's delegate run, 13, ends at 36 with that answer.
 */
const answered: Linked[] = [
  { kind: "tool_run_finished", outcome: { kind: "done", text: "a.ts\nb.ts\nc.ts" }, parent: 27 },
  {
    kind: "model_call_started",
    model: "qwen3",
    maxTokens: 1,
    provider: "local",
    settings: {},
    reasoning: "never",
    parent: 15,
  },
  {
    kind: "reply",
    event: { type: "message_start", id: "msg_t", model: "qwen3", usage: {} },
    parent: 29,
  },
  {
    kind: "reply",
    event: { type: "block_start", index: 0, block: { type: "text", text: "" } },
    parent: 29,
  },
  { kind: "reply", event: { type: "text_delta", index: 0, text: "Three files." }, parent: 29 },
  { kind: "reply", event: { type: "block_stop", index: 0 }, parent: 29 },
  { kind: "reply", event: { type: "message_end" }, parent: 29 },
  {
    kind: "reply_completed",
    stop: "end",
    stopReason: "end_turn",
    model: "qwen3",
    usage: {},
    parent: 29,
  },
];
const delegated: Linked = {
  kind: "tool_run_finished",
  outcome: { kind: "done", text: "Subagent 14 (qwen3):\nThree files." },
  parent: 13,
};

describe("a boss's subagents on the page (ADR-0039)", () => {
  test("ties a call to the subagent its run started, names the call by its task, and puts the subagent under its boss", () => {
    const { history, calls, rows } = viewOf(numbered(bodies));

    expect(calls.byItem.get(5)).toMatchObject({ subagent: 14, subagentPrompt: 15 });
    expect(rows.find(({ item }) => item === 5)).toMatchObject({
      what: "Count the files\nunder src.",
      subagent: 14,
    });
    expect(rowsOf(history).map(({ id, depth, boss }) => [id, depth, boss])).toEqual([
      [1, 0, undefined],
      [14, 1, 1],
    ]);
  });

  test("ties a later message to the same subagent, and names it by the prompt it sent", () => {
    // Call 8's run, 28, speaks to subagent 14 again: its prompt is 29.
    const again: Linked[] = [
      ...bodies,
      { kind: "tool_run_started", item: 8, name: "message_subagent", parent: 3 },
      { kind: "prompt_submitted", text: "Now the biggest.", source: "agent", run: 28, parent: 14 },
    ];
    const { calls, rows } = viewOf(numbered(again));

    expect(calls.byItem.get(8)).toMatchObject({ subagent: 14, subagentPrompt: 29 });
    expect(rows.find(({ item }) => item === 8)?.what).toBe("Now the biggest.");
  });

  test("says the boss waits for its subagents while only they run, and what the subagent does", () => {
    const { statusOf } = viewOf(numbered(bodies));
    expect(statusOf(1)).toEqual({ kind: "delegating", subagents: 1 });
    expect(statusOf(14)).toMatchObject({
      kind: "running",
      call: { name: "list_files", what: "src" },
    });

    // A call of the boss's own that runs beside the subagent is what it is doing.
    const own = viewOf(
      numbered([...bodies, { kind: "tool_run_started", item: 8, name: "clock", parent: 3 }]),
    );
    expect(own.statusOf(1)).toMatchObject({ kind: "running", call: { item: 8 } });
  });

  test("gives each subagent of the boss its task, what it runs as, and its work as lines, each with its prompt", () => {
    const { history, calls, statusOf } = viewOf(numbered(bodies));
    const promptOfCall = new Map([[16, 15]]);

    expect(subagentsOf(history, calls, 1, statusOf, promptOfCall)).toEqual(
      new Map([
        [
          14,
          {
            id: 14,
            task: "Count the files\nunder src.",
            model: "qwen3",
            status: statusOf(14),
            prompts: new Map([[15, "Count the files\nunder src."]]),
            lines: [
              { kind: "text", text: "I'll list them.", prompt: 15 },
              { kind: "call", name: "list_files", what: "src", state: "running", prompt: 15 },
            ],
          },
        ],
      ]),
    );
    expect(subagentsOf(history, calls, 14, statusOf).size).toBe(0);
  });

  test("marks a subagent the user closed, so its card offers no Open", () => {
    const events = numbered(bodies);
    const closed: AgentEvent = { id: 99, time: 0, kind: "agent_closed", parent: 14 };
    const { history, calls, statusOf } = viewOf([...events, closed]);

    expect(subagentsOf(history, calls, 1, statusOf).get(14)?.closed).toBe(true);
    expect(subagentsOf(viewOf(events).history, calls, 1, statusOf).get(14)).not.toHaveProperty(
      "closed",
    );
  });
});

describe("a subagent that is done leaves the Session panel and the Monitor (ADR-0059)", () => {
  test("lists a subagent while it works, and while its boss's call still waits on it", () => {
    expect(viewOf(numbered(bodies)).listed()).toEqual([1, 14]);
    // Its turn has ended; the boss's call has not taken the answer yet.
    expect(viewOf(numbered([...bodies, ...answered])).listed()).toEqual([1, 14]);
  });

  test("leaves out a subagent that is done, but not its boss, and not while it is the one shown", () => {
    const done = viewOf(numbered([...bodies, ...answered, delegated]));
    expect(done.statusOf(14)).toMatchObject({ kind: "idle" });
    expect(done.listed()).toEqual([1]);
    expect(done.listed(1)).toEqual([1]);
    expect(done.listed(14)).toEqual([1, 14]);
  });

  test("lists it again while the boss speaks to it, or while it asks the user", () => {
    const spoken: Linked[] = [
      ...bodies,
      ...answered,
      delegated,
      { kind: "tool_run_started", item: 8, name: "message_subagent", parent: 3 },
      { kind: "prompt_submitted", text: "Now the biggest.", source: "agent", run: 37, parent: 14 },
    ];
    expect(viewOf(numbered(spoken)).listed()).toEqual([1, 14]);

    const asking: Linked[] = [
      ...bodies.slice(0, -1),
      { kind: "permission_asked", item: 21, name: "list_files", parent: 16 },
    ];
    const view = viewOf(numbered(asking));
    expect(view.statusOf(14)).toMatchObject({ kind: "waiting" });
    expect(view.listed()).toEqual([1, 14]);
  });

  test("counts every open subagent of a boss, listed or not, and none that is closed", () => {
    const events = numbered([...bodies, ...answered, delegated]);
    const { history, listed } = viewOf(events);
    expect(listed()).toEqual([1]);
    expect(openSubagentsOf(history, 1)).toBe(1);
    expect(openSubagentsOf(history, 14)).toBe(0);

    const closed: AgentEvent = { id: 99, time: 0, kind: "agent_closed", parent: 14 };
    expect(openSubagentsOf(viewOf([...events, closed]).history, 1)).toBe(0);
  });
});
