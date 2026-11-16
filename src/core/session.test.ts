import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody, EventId } from "./agent-event.ts";
import { createEventLog } from "./event-log.ts";
import { historyOf } from "./history.ts";
import { closeUnfinished, summaryOf, titleOf } from "./session.ts";
import type { StreamEvent } from "./stream-event.ts";

const reply = (event: StreamEvent): EventBody => ({ kind: "reply", event });

/** A log, and a helper that appends and gives back the id. */
function logWith() {
  const log = createEventLog(() => 7);
  const add = (body: EventBody, parent?: EventId): EventId => log.append(body, parent).id;
  return { log, add };
}

/** A reply that asks for one tool, under `call`; returns the call block's id. */
function askingReply(add: (body: EventBody, parent?: EventId) => EventId, call: EventId) {
  add(reply({ type: "message_start", id: "m", model: "m", usage: {} }), call);
  const item = add(
    reply({
      type: "block_start",
      index: 0,
      block: { type: "tool_call", callId: "c0", name: "writer", input: "" },
    }),
    call,
  );
  add(reply({ type: "tool_input_delta", index: 0, text: "{}" }), call);
  add(reply({ type: "block_stop", index: 0 }), call);
  add(reply({ type: "message_delta", stop: "tool", stopReason: "tool_use", usage: {} }), call);
  add(reply({ type: "message_end" }), call);
  add(
    { kind: "reply_completed", stop: "tool", stopReason: "tool_use", model: "m", usage: {} },
    call,
  );
  return item;
}

describe("createEventLog with a past", () => {
  test("holds the past as if appended, and goes on from its last id", () => {
    const past: AgentEvent[] = [
      { id: 1, time: 1, kind: "server_started", host: "h", port: 1 },
      { id: 2, time: 2, kind: "server_started", host: "h", port: 2 },
    ];
    const log = createEventLog(() => 9, past);
    expect(log.append({ kind: "server_started", host: "h", port: 3 }, 1).id).toBe(3);
    expect(log.since()).toHaveLength(3);
  });

  test("refuses a past whose ids are not 1 to n in order", () => {
    const past: AgentEvent[] = [{ id: 2, time: 1, kind: "server_started", host: "h", port: 1 }];
    expect(() => createEventLog(() => 0, past)).toThrow(RangeError);
  });
});

describe("summaryOf", () => {
  test("gives the first prompt as the title, cut short, and counts conversations and prompts", () => {
    const { log, add } = logWith();
    const one = add({ kind: "conversation_started", provider: "p", model: "m" });
    add(
      { kind: "prompt_submitted", text: `  Fix the\nparser ${"x".repeat(100)}`, source: "client" },
      one,
    );
    add({ kind: "prompt_submitted", text: "And again", source: "client" }, one);
    add({ kind: "conversation_started", provider: "p", model: "m" });

    const summary = summaryOf(log.since());
    expect(summary.title).toStartWith("Fix the parser xxx");
    expect(summary.title).toHaveLength(80);
    expect(summary.title.endsWith("…")).toBe(true);
    expect(summary).toMatchObject({ conversations: 2, prompts: 2, started: 7, lastUsed: 7 });
    expect(titleOf(`${"x".repeat(78)}🎉${"y".repeat(10)}`)).toBe(`${"x".repeat(78)}…`);
    expect(summaryOf([])).toEqual({
      title: "",
      conversations: 0,
      prompts: 0,
      started: 0,
      lastUsed: 0,
    });
  });
});

describe("closeUnfinished", () => {
  test("cancels a reply that was arriving, as the opening of the session asked", () => {
    const { log, add } = logWith();
    const conversation = add({ kind: "conversation_started", provider: "p", model: "m" });
    const prompt = add({ kind: "prompt_submitted", text: "hi", source: "client" }, conversation);
    const call = add(
      {
        kind: "model_call_started",
        provider: "p",
        model: "m",
        maxTokens: 1,
        settings: {},
        reasoning: "never",
      },
      prompt,
    );
    add(reply({ type: "message_start", id: "m", model: "m", usage: {} }), call);

    expect(closeUnfinished(log)).toBe(2);
    const [stop, cancelled] = log.since().slice(-2);
    expect(stop).toMatchObject({
      kind: "cancel_requested",
      source: "session_opened",
      parent: prompt,
    });
    expect(cancelled).toMatchObject({ kind: "reply_cancelled", by: stop?.id, parent: call });
    expect(closeUnfinished(log)).toBe(0);
  });

  test("ends a run that was going, and skips a call that waited or never ran, saying the program stopped", () => {
    const { log, add } = logWith();
    const conversation = add({ kind: "conversation_started", provider: "p", model: "m" });
    const prompt = add({ kind: "prompt_submitted", text: "hi", source: "client" }, conversation);
    const first = add(
      {
        kind: "model_call_started",
        provider: "p",
        model: "m",
        maxTokens: 1,
        settings: {},
        reasoning: "never",
      },
      prompt,
    );
    const running = askingReply(add, first);
    const run = add({ kind: "tool_run_started", item: running, name: "writer" }, first);
    const second = add(
      {
        kind: "model_call_started",
        provider: "p",
        model: "m",
        maxTokens: 1,
        settings: {},
        reasoning: "never",
      },
      prompt,
    );
    const waiting = askingReply(add, second);
    add({ kind: "permission_asked", item: waiting, name: "writer" }, second);

    closeUnfinished(log);

    const added = log.since().slice(-2);
    expect(added[0]).toMatchObject({
      kind: "tool_run_finished",
      outcome: { kind: "cancelled" },
      parent: run,
    });
    expect(added[1]).toMatchObject({
      kind: "tool_run_skipped",
      item: waiting,
      reason: "program_stopped",
      rounds: 2,
      parent: second,
    });
    const results = historyOf(log.since()).messages.filter((message) => message.role === "tool");
    expect(results.flatMap((message) => message.blocks)).toMatchObject([
      { text: "The run was stopped before it finished." },
      { text: "Not run: the program stopped before this ran." },
    ]);
  });

  test("records the stop under its prompt before it ends a run, as a stop while running does", () => {
    const { log, add } = logWith();
    const conversation = add({ kind: "conversation_started", provider: "p", model: "m" });
    const prompt = add({ kind: "prompt_submitted", text: "hi", source: "client" }, conversation);
    const call = add(
      {
        kind: "model_call_started",
        provider: "p",
        model: "m",
        maxTokens: 1,
        settings: {},
        reasoning: "never",
      },
      prompt,
    );
    const item = askingReply(add, call);
    const run = add({ kind: "tool_run_started", item, name: "writer" }, call);

    expect(closeUnfinished(log)).toBe(2);
    const [stop, ended] = log.since().slice(-2);
    expect(stop).toMatchObject({
      kind: "cancel_requested",
      source: "session_opened",
      parent: prompt,
    });
    expect(ended).toMatchObject({
      kind: "tool_run_finished",
      outcome: { kind: "cancelled" },
      parent: run,
    });
  });
});
