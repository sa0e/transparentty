import { describe, expect, test } from "bun:test";
import { type AgentEvent, describeError, type EventBody, type EventId } from "./agent-event.ts";
import { createEventLog } from "./event-log.ts";
import { historyOf } from "./history.ts";
import { closeUnfinished, summaryOf } from "./session.ts";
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
  test("gives the title the first turn gave the session in place of its first prompt (ADR-0059)", () => {
    const { log, add } = logWith();
    const one = add({ kind: "conversation_started", provider: "p", model: "m" });
    const prompt = add({ kind: "prompt_submitted", text: "Fix the parser", source: "client" }, one);
    add({ kind: "session_titled", title: "Parser Fix" }, prompt);
    add({ kind: "session_titled", title: "Later" }, prompt);
    expect(summaryOf(log.since()).title).toBe("Parser Fix");
  });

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
    expect(summaryOf([])).toEqual({
      title: "",
      conversations: 0,
      prompts: 0,
      started: 0,
      lastUsed: 0,
    });
  });

  test("names the folder the session works in: the last its log recorded with its tools (ADR-0034)", () => {
    const { log, add } = logWith();
    const tools = (folder: string) =>
      add({
        kind: "tools_available",
        tools: [],
        folder,
        resultChars: 30_000,
        searchSeconds: 20,
        commandSeconds: 120,
        withheldFromCommands: [],
        secretsMasked: [],
      });
    tools("/home/someone/first");
    tools("/home/someone/chosen");
    expect(summaryOf(log.since()).folder).toBe("/home/someone/chosen");
  });

  test("marks a chat, which names no folder (ADR-0054)", () => {
    const { log, add } = logWith();
    add({ kind: "chat_opened", session: "s1" });
    const summary = summaryOf(log.since());
    expect(summary.chat).toBe(true);
    expect(summary.folder).toBeUndefined();
    expect(summaryOf([])).not.toHaveProperty("chat");
  });
});

describe("closeUnfinished", () => {
  test("fails a relief and a ration that were going as a stop fails them, and a summary saying its session ended", () => {
    const { log, add } = logWith();
    const conversation = add({ kind: "conversation_started", provider: "p", model: "m" });
    const prompt = add({ kind: "prompt_submitted", text: "hi", source: "client" }, conversation);
    const relieving = (): EventBody => ({
      kind: "relief_started",
      conversation,
      reason: "ceiling",
      shape: "round",
      held: 900,
      window: 1000,
      ceiling: 800,
      through: prompt,
      provider: "p",
      model: "m",
      prompt: "relief",
      text: "Summarize.",
    });
    const summarizing = (): EventBody => ({
      kind: "summary_started",
      from: prompt,
      to: prompt,
      provider: "p",
      model: "m",
    });
    const relief = add(relieving(), prompt);
    const ration = add({ kind: "ration_started", item: 99, provider: "p", model: "m" }, prompt);
    const summary = add(summarizing(), conversation);
    // Each also ended once, as it may: none of those gets a second end.
    add({ kind: "relief_applied", text: "Short.", usage: {} }, add(relieving(), prompt));
    const rationed = add({ kind: "ration_started", item: 98, provider: "p", model: "m" }, prompt);
    add({ kind: "ration_finished", item: 98, text: "cut", usage: {}, applied: true }, rationed);
    add({ kind: "summary_proposed", text: "Short.", usage: {} }, add(summarizing(), conversation));
    const failed = add(summarizing(), conversation);
    add({ kind: "summary_failed", error: { name: "ApiError", message: "overloaded" } }, failed);

    expect(closeUnfinished(log)).toBe(3);
    const added = log.since().slice(-3);
    expect(added.map(({ kind, parent }) => [kind, parent])).toEqual([
      ["relief_failed", relief],
      ["ration_failed", ration],
      ["summary_failed", summary],
    ]);
    const stopped = describeError(AbortSignal.abort().reason);
    expect(stopped.name).toBe("AbortError");
    expect(added.map((event) => ("error" in event ? event.error : undefined))).toEqual([
      stopped,
      stopped,
      { name: "SessionEndedError", message: "The session ended before the summary was written." },
    ]);
    expect(added[0]).toMatchObject({ why: "failed" });
    expect(added[1]).toMatchObject({ item: 99 });
    expect(closeUnfinished(log)).toBe(0);
  });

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
});
