import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody, UsageReport } from "./agent-event.ts";
import { historyOf } from "./history.ts";
import { selectContext } from "./selection.ts";
import type { StreamEvent } from "./stream-event.ts";

const USAGE: UsageReport = { inputTokens: 1, outputTokens: 1 };
const SIGNED = { signature: "sig" };

/** Numbers bodies as the log would: ids from 1, in order. */
function log(...bodies: EventBody[]): AgentEvent[] {
  return bodies.map((body, index) => ({ ...body, id: index + 1, time: 0 }));
}

const prompt = (text: string): EventBody => ({ kind: "prompt_submitted", text, source: "client" });
const reply = (event: StreamEvent): EventBody => ({ kind: "reply", event });
const completed: EventBody = { kind: "reply_completed", stopReason: "end_turn", usage: USAGE };
const failed: EventBody = { kind: "reply_failed", error: { name: "NetworkError", message: "cut" } };

const START = reply({ type: "message_start", id: "msg_1", model: "m", usage: {} });
const END = reply({ type: "message_end" });
const text = (index: number, said: string): EventBody[] => [
  reply({ type: "block_start", index, block: { type: "text", text: said } }),
  reply({ type: "block_stop", index }),
];
const thinking = (index: number, providerMetadata?: unknown): EventBody[] => [
  reply({ type: "block_start", index, block: { type: "thinking", text: "Hm." } }),
  ...(providerMetadata === undefined
    ? []
    : [reply({ type: "block_metadata", index, providerMetadata })]),
  reply({ type: "block_stop", index }),
];

function select(...bodies: EventBody[]) {
  return selectContext(historyOf(log(...bodies)));
}

describe("selectContext", () => {
  test("sends a lone prompt as one user message", () => {
    expect(select(prompt("hi"))).toStrictEqual({
      messages: [{ role: "user", blocks: [{ type: "text", text: "hi" }] }],
      sent: [1],
      omitted: [],
    });
  });

  test("sends a completed turn back whole, the thinking block with its provider data, then the new prompt", () => {
    const selection = select(
      prompt("why?"), // 1
      START, // 2
      ...thinking(0, SIGNED), // 3, 4, 5
      ...text(1, "Because."), // 6, 7
      END,
      completed,
      prompt("again"), // 10
    );

    expect(selection).toStrictEqual({
      messages: [
        { role: "user", blocks: [{ type: "text", text: "why?" }] },
        {
          role: "assistant",
          blocks: [
            { type: "thinking", text: "Hm.", providerMetadata: SIGNED },
            { type: "text", text: "Because." },
          ],
        },
        { role: "user", blocks: [{ type: "text", text: "again" }] },
      ],
      sent: [1, 3, 6, 10],
      omitted: [],
    });
  });

  test("leaves a reply that failed out whole and still sends its prompt", () => {
    const selection = select(prompt("why?"), START, ...text(0, "Bec"), failed, prompt("again"));

    expect(selection.messages).toStrictEqual([
      { role: "user", blocks: [{ type: "text", text: "why?" }] },
      { role: "user", blocks: [{ type: "text", text: "again" }] },
    ]);
    expect(selection.sent).toEqual([1, 6]);
    expect(selection.omitted).toEqual([{ id: 2, reason: "failed" }]);
  });

  test("leaves a reply that was cancelled out whole and still sends its prompt", () => {
    const cancelled: EventBody = { kind: "reply_cancelled", by: 5 };
    const selection = select(
      prompt("why?"),
      START,
      ...text(0, "Bec"),
      { kind: "cancel_requested", source: "client" }, // 5
      cancelled,
      prompt("again"), // 7
    );

    expect(selection.messages).toStrictEqual([
      { role: "user", blocks: [{ type: "text", text: "why?" }] },
      { role: "user", blocks: [{ type: "text", text: "again" }] },
    ]);
    expect(selection.sent).toEqual([1, 7]);
    expect(selection.omitted).toEqual([{ id: 2, reason: "cancelled" }]);
  });

  test("leaves out a reply that failed before anything arrived, named by its failure event", () => {
    expect(select(prompt("why?"), failed, prompt("again")).omitted).toEqual([
      { id: 2, reason: "failed" },
    ]);
  });

  test("leaves out a reply that is still arriving", () => {
    const selection = select(prompt("why?"), START, ...text(0, "Bec"));

    expect(selection.messages).toHaveLength(1);
    expect(selection.omitted).toEqual([{ id: 2, reason: "arriving" }]);
  });

  test("leaves out a block the harness does not model and sends the rest of the message", () => {
    const unmodelled = { type: "unrecognized", providerType: "tool_use", raw: {} } as const;
    const selection = select(
      START, // 1
      reply({ type: "block_start", index: 0, block: unmodelled }), // 2
      reply({ type: "block_stop", index: 0 }),
      ...text(1, "Done."), // 4, 5
      END,
      completed,
    );

    expect(selection.messages).toStrictEqual([
      { role: "assistant", blocks: [{ type: "text", text: "Done." }] },
    ]);
    expect(selection.sent).toEqual([4]);
    expect(selection.omitted).toEqual([{ id: 2, reason: "unmodelled" }]);
  });

  test("leaves out a thinking block that has no provider data to go back with it", () => {
    const selection = select(START, ...thinking(0), ...text(1, "Done."), END, completed);

    expect(selection.messages).toStrictEqual([
      { role: "assistant", blocks: [{ type: "text", text: "Done." }] },
    ]);
    expect(selection.omitted).toEqual([{ id: 2, reason: "unsigned" }]);
  });

  test("leaves out a message with nothing left to send, after saying why each block went", () => {
    const selection = select(prompt("hi"), START, ...thinking(0), END, completed);

    expect(selection.messages).toHaveLength(1);
    expect(selection.omitted).toEqual([
      { id: 3, reason: "unsigned" },
      { id: 2, reason: "empty" },
    ]);
  });

  test("leaves out a completed reply that has no blocks at all", () => {
    expect(select(START, END, completed).omitted).toEqual([{ id: 1, reason: "empty" }]);
  });

  test("sends blocks without the ids the history gives them", () => {
    const [message] = select(prompt("hi")).messages;

    expect(Object.keys(message?.blocks[0] ?? {})).toEqual(["type", "text"]);
  });

  test("is empty for an empty history", () => {
    expect(select()).toStrictEqual({ messages: [], sent: [], omitted: [] });
  });
});
