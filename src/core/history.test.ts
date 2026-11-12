import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody, UsageReport } from "./agent-event.ts";
import { applyHistoryEvent, EMPTY_HISTORY, historyOf, type Message } from "./history.ts";
import type { StreamEvent } from "./stream-event.ts";

const USAGE: UsageReport = { inputTokens: 15, outputTokens: 26 };

/** Numbers bodies as the log would: ids from 1, in order. */
function log(...bodies: Array<EventBody & { parent?: number }>): AgentEvent[] {
  return bodies.map((body, index) => ({ ...body, id: index + 1, time: 0 }));
}

const prompt = (text: string): EventBody => ({ kind: "prompt_submitted", text, source: "client" });
const reply = (event: StreamEvent): EventBody => ({ kind: "reply", event });
const completed: EventBody = { kind: "reply_completed", stopReason: "end_turn", usage: USAGE };
const failed: EventBody = {
  kind: "reply_failed",
  error: { name: "NetworkError", message: "cut off" },
};

const CANCEL: EventBody = { kind: "cancel_requested", source: "client" };

const START = reply({ type: "message_start", id: "msg_1", model: "m", usage: {} });
const END = reply({ type: "message_end" });
const startText = (index: number): EventBody =>
  reply({ type: "block_start", index, block: { type: "text", text: "" } });
const startThinking = (index: number): EventBody =>
  reply({ type: "block_start", index, block: { type: "thinking", text: "" } });
const text = (index: number, piece: string): EventBody =>
  reply({ type: "text_delta", index, text: piece });
const thinking = (index: number, piece: string): EventBody =>
  reply({ type: "thinking_delta", index, text: piece });
const signature = (index: number): EventBody =>
  reply({ type: "block_metadata", index, providerMetadata: { signature: "sig" } });
const stop = (index: number): EventBody => reply({ type: "block_stop", index });

describe("applyHistoryEvent", () => {
  test("makes a prompt a user message with one text block, both named after its event", () => {
    const history = historyOf(log(prompt("What is a monad?")));

    expect(history.messages).toStrictEqual([
      {
        role: "user",
        id: 1,
        blocks: [{ id: 1, type: "text", text: "What is a monad?" }],
        source: "client",
      },
    ]);
  });

  test("makes a reply an assistant message whose blocks are named after the events that started them", () => {
    const history = historyOf(
      log(
        prompt("why?"), // 1
        START, // 2
        startThinking(0), // 3
        thinking(0, "Be"),
        thinking(0, "cause."),
        signature(0),
        stop(0),
        startText(1), // 8
        text(1, "Because."),
        stop(1),
        reply({ type: "message_delta", stopReason: "end_turn", usage: USAGE }),
        END,
        completed, // 13
      ),
    );

    expect(history.messages[1]).toStrictEqual({
      role: "assistant",
      id: 2,
      blocks: [
        { id: 3, type: "thinking", text: "Because.", providerMetadata: { signature: "sig" } },
        { id: 8, type: "text", text: "Because." },
      ],
      outcome: { status: "completed", stopReason: "end_turn", usage: USAGE },
    });
    expect(history.open.size).toBe(0);
  });

  test("shows a reply that is still arriving, as far as it has arrived", () => {
    const history = historyOf(log(prompt("hi"), START, startText(0), text(0, "Hel")));

    expect(history.messages[1]).toStrictEqual({
      role: "assistant",
      id: 2,
      blocks: [{ id: 3, type: "text", text: "Hel" }],
      outcome: { status: "arriving" },
    });
    expect(history.messages).toHaveLength(2);
  });

  test("puts blocks in the order of their indexes, whatever order they started in", () => {
    const history = historyOf(
      log(START, startText(1), text(1, "second"), startText(0), text(0, "first")),
    );

    expect(history.messages[0]?.blocks).toStrictEqual([
      { id: 4, type: "text", text: "first" },
      { id: 2, type: "text", text: "second" },
    ]);
  });

  test("keeps a reply that failed as far as it arrived, and marks it failed", () => {
    const history = historyOf(
      log(prompt("why?"), START, startThinking(0), thinking(0, "Let me th"), failed),
    );

    expect(history.messages[1]).toStrictEqual({
      role: "assistant",
      id: 2,
      blocks: [{ id: 3, type: "thinking", text: "Let me th" }],
      outcome: { status: "failed", error: { name: "NetworkError", message: "cut off" } },
    });
    expect(history.open.size).toBe(0);
  });

  test("keeps a reply that was cancelled as far as it arrived, and marks it cancelled", () => {
    const cancelled: EventBody = { kind: "reply_cancelled", by: 5 };
    const history = historyOf(
      log(prompt("why?"), START, startText(0), text(0, "Bec"), CANCEL, cancelled),
    );

    expect(history.messages[1]).toStrictEqual({
      role: "assistant",
      id: 2,
      blocks: [{ id: 3, type: "text", text: "Bec" }],
      outcome: { status: "cancelled", by: 5 },
    });
    expect(history.messages).toHaveLength(2);
    expect(history.open.size).toBe(0);
  });

  test("records a reply that failed before anything arrived as a message with no blocks", () => {
    const history = historyOf(log(prompt("why?"), failed));

    expect(history.messages[1]).toStrictEqual({
      role: "assistant",
      id: 2,
      blocks: [],
      outcome: { status: "failed", error: { name: "NetworkError", message: "cut off" } },
    });
  });

  test("keeps the turns in the order the log has them, a failed one included", () => {
    const history = historyOf(
      log(
        prompt("why?"),
        START,
        failed,
        prompt("again"),
        START,
        startText(0),
        stop(0),
        END,
        completed,
      ),
    );

    expect(history.messages.map((message) => [message.role, message.id])).toEqual([
      ["user", 1],
      ["assistant", 2],
      ["user", 4],
      ["assistant", 5],
    ]);
    expect(
      history.messages.flatMap((message) => ("outcome" in message ? [message.outcome.status] : [])),
    ).toEqual(["failed", "completed"]);
  });

  test("leaves the reply as it was when an event cannot follow what has arrived", () => {
    const before = historyOf(log(START, startText(0), text(0, "ok")));
    const stray: AgentEvent = { ...text(7, "lost"), id: 4, time: 0 };

    const after = applyHistoryEvent(before, stray);

    expect(after.messages).toStrictEqual(before.messages);
  });

  test("keeps a block of a kind the harness does not model", () => {
    const block = { type: "unrecognized", providerType: "tool_use", raw: { name: "x" } } as const;
    const history = historyOf(log(START, reply({ type: "block_start", index: 0, block })));

    expect(history.messages[0]?.blocks).toStrictEqual([{ id: 2, ...block }]);
  });

  test("starts a message for a reply that no prompt came before", () => {
    const history = historyOf(log(START, startText(0)));

    expect(history.messages.map((message) => message.role)).toEqual(["assistant"]);
  });

  test("records an outcome that no reply came before as a message of its own", () => {
    expect(historyOf(log(completed)).messages).toStrictEqual([
      {
        role: "assistant",
        id: 1,
        blocks: [],
        outcome: { status: "completed", stopReason: "end_turn", usage: USAGE },
      },
    ]);
  });

  test("keeps folding a reply into its own message when a prompt arrives in the middle of it", () => {
    const history = historyOf(
      log(
        START,
        startText(0),
        text(0, "one"),
        prompt("wait"),
        text(0, " two"),
        stop(0),
        END,
        completed,
      ),
    );

    expect(history.messages.map((message) => [message.role, message.id])).toEqual([
      ["assistant", 1],
      ["user", 4],
    ]);
    expect(history.messages[0]?.blocks).toStrictEqual([{ id: 2, type: "text", text: "one two" }]);
  });

  test("returns the very history it was given for an event that says nothing new", () => {
    const before = historyOf(log(prompt("hi")));
    const others: EventBody[] = [
      { kind: "wire_response_ended" },
      { kind: "server_started", host: "127.0.0.1", port: 1 },
      { kind: "context_sent", settings: [], items: [] },
      CANCEL,
    ];

    for (const body of others) {
      expect(applyHistoryEvent(before, { ...body, id: 9, time: 0 })).toBe(before);
    }
  });

  test("leaves earlier messages the same objects when a later one changes", () => {
    const [first, second, third] = log(prompt("hi"), START, startText(0)) as [
      AgentEvent,
      AgentEvent,
      AgentEvent,
    ];
    const before = [first, second].reduce(applyHistoryEvent, EMPTY_HISTORY);

    const after = applyHistoryEvent(before, third);

    expect(after.messages[0]).toBe(before.messages[0] as Message);
    expect(after.messages[1]).not.toBe(before.messages[1]);
  });

  test("holds messages that survive a trip through JSON unchanged", () => {
    const { messages } = historyOf(
      log(prompt("why?"), START, startThinking(0), signature(0), stop(0), END, completed, failed),
    );

    expect(JSON.parse(JSON.stringify(messages))).toStrictEqual(messages);
  });
});

describe("applyHistoryEvent, with events that name their model call", () => {
  const under = (parent: number, body: EventBody): EventBody & { parent: number } => ({
    ...body,
    parent,
  });
  const call: EventBody = {
    kind: "model_call_started",
    model: "m",
    maxTokens: 1,
    thinking: "omitted",
    reasoning: "bound",
  };

  test("gives a reply the call its events name", () => {
    const history = historyOf(
      log(prompt("why?"), under(1, call), under(2, START), under(2, completed)),
    );

    expect(history.messages[1]).toStrictEqual({
      role: "assistant",
      id: 3,
      call: 2,
      blocks: [],
      outcome: { status: "completed", stopReason: "end_turn", usage: USAGE },
    });
  });

  test("keeps two replies apart when their events arrive mixed", () => {
    const history = historyOf(
      log(
        under(1, START), // 1, the reply of call 1
        under(2, START), // 2, the reply of call 2
        under(1, startText(0)), // 3
        under(2, startText(0)), // 4
        under(2, text(0, "two")),
        under(1, text(0, "one")),
      ),
    );

    expect(history.messages.map((message) => [message.id, message.blocks])).toStrictEqual([
      [1, [{ id: 3, type: "text", text: "one" }]],
      [2, [{ id: 4, type: "text", text: "two" }]],
    ]);
  });

  test("ends only the reply of the call an outcome names", () => {
    const history = historyOf(
      log(under(1, START), under(2, START), under(2, failed), under(1, startText(0))),
    );

    expect(
      history.messages.flatMap((message) => ("outcome" in message ? [message.outcome.status] : [])),
    ).toEqual(["arriving", "failed"]);
    expect([...history.open.keys()]).toEqual([1]);
  });

  test("says nothing new for the event that starts a call", () => {
    const before = historyOf(log(prompt("why?")));

    expect(applyHistoryEvent(before, { ...call, id: 2, time: 0, parent: 1 })).toBe(before);
  });
});

describe("historyOf", () => {
  test("is empty for an empty log", () => {
    expect(historyOf([])).toBe(EMPTY_HISTORY);
  });
});
