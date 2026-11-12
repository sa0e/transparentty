import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody, UsageReport } from "./agent-event.ts";
import { historyOf } from "./history.ts";
import type { ReasoningPolicy } from "./reasoning.ts";
import { applyEditEvent, NO_EDITS, type Selection, selectContext } from "./selection.ts";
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
  return selectContext(historyOf(log(...bodies)), { ...NO_EDITS, reasoning: "bound" });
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

/**
 * A conversation built the way the turn builds one: before each reply the
 * selection is made from the log so far and recorded under the call, so every
 * reply's reasoning has on record what it was written with. Each reply is a
 * signed thinking block and a text.
 */
function conversation(reasoning: ReasoningPolicy = "bound") {
  const events: AgentEvent[] = [];
  const add = (body: EventBody, parent?: number): number => {
    const id = events.length + 1;
    events.push({ ...body, id, time: 0, ...(parent === undefined ? {} : { parent }) });
    return id;
  };
  const next = (): Selection =>
    selectContext(historyOf(events), { ...events.reduce(applyEditEvent, NO_EDITS), reasoning });

  return {
    next,
    /** Asks and is answered. Returns the ids of the turn's three items. */
    turn(said: string): { prompt: number; thinking: number; text: number } {
      const asked = add(prompt(said));
      const call = add(
        { kind: "model_call_started", model: "m", maxTokens: 1, thinking: "summarized", reasoning },
        asked,
      );
      const { sent, omitted } = next();
      add({ kind: "context_selected", sent, omitted }, call);
      add(START, call);
      const [thought] = thinking(0, SIGNED).map((body) => add(body, call));
      const [words] = text(1, `Reply to ${said}`).map((body) => add(body, call));
      add(END, call);
      add(completed, call);
      return { prompt: asked, thinking: thought as number, text: words as number };
    },
    remove(...items: number[]): void {
      for (const item of items) add({ kind: "context_item_removed", item });
    },
    restore(...items: number[]): void {
      for (const item of items) add({ kind: "context_item_restored", item });
    },
  };
}

/** The reasons a selection gave, by item. */
const reasonsOf = ({ omitted }: Selection): Record<number, string> =>
  Object.fromEntries(omitted.map(({ id, reason }) => [id, reason]));

describe("selectContext, with items the user removed", () => {
  test("sends everything, in order, when nothing was removed", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");

    expect(c.next().sent).toEqual([
      one.prompt,
      one.thinking,
      one.text,
      two.prompt,
      two.thinking,
      two.text,
    ]);
    expect(c.next().omitted).toEqual([]);
  });

  test("leaves a removed item out and gives it the reason removed", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.remove(one.text);

    const selection = c.next();

    expect(selection.sent).toEqual([one.prompt, one.thinking]);
    expect(selection.omitted).toEqual([{ id: one.text, reason: "removed" }]);
    expect(selection.messages[1]?.blocks.map((block) => block.type)).toEqual(["thinking"]);
  });

  test("leaves out the later reasoning when an earlier turn is removed, and still sends its text", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.prompt, one.thinking, one.text);

    const selection = c.next();

    expect(selection.sent).toEqual([two.prompt, two.text]);
    expect(reasonsOf(selection)[two.thinking]).toBe("unbound");
    expect(selection.messages).toStrictEqual([
      { role: "user", blocks: [{ type: "text", text: "again" }] },
      { role: "assistant", blocks: [{ type: "text", text: "Reply to again" }] },
    ]);
  });

  test("keeps earlier reasoning when the turn removed comes after it", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(two.prompt, two.thinking, two.text);

    expect(c.next().sent).toEqual([one.prompt, one.thinking, one.text]);
  });

  test("keeps later reasoning when only the first reasoning is removed", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.thinking);

    const selection = c.next();

    expect(selection.sent).toEqual([one.prompt, one.text, two.prompt, two.thinking, two.text]);
    expect(selection.omitted).toEqual([{ id: one.thinking, reason: "removed" }]);
  });

  test("leaves out later reasoning when a reply's text before it is removed, and keeps that reply's own", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.text);

    expect(reasonsOf(c.next())).toEqual({ [one.text]: "removed", [two.thinking]: "unbound" });
  });

  test("leaves out the reasoning after one that was removed from the middle of three", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    const three = c.turn("more");
    c.remove(two.thinking);

    const selection = c.next();

    expect(reasonsOf(selection)).toEqual({
      [two.thinking]: "removed",
      [three.thinking]: "unbound",
    });
    expect(selection.sent).toContain(one.thinking);
  });

  test("keeps the last reasoning when all the reasoning before it is removed, oldest first", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    const three = c.turn("more");

    c.remove(one.thinking);
    expect(c.next().sent).toContain(three.thinking);
    c.remove(two.thinking);
    expect(c.next().sent).toContain(three.thinking);
  });

  test("brings reasoning back when the item whose removal cost it is restored", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.text);
    expect(c.next().sent).not.toContain(two.thinking);

    c.restore(one.text);

    expect(c.next().omitted).toEqual([]);
    expect(c.next().sent).toContain(two.thinking);
  });

  test("sends the reasoning of a reply written after a removal, with what it was written with", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.text);
    const three = c.turn("more");

    const selection = c.next();

    expect(selection.sent).toContain(three.thinking);
    expect(reasonsOf(selection)).toEqual({ [one.text]: "removed", [two.thinking]: "unbound" });
  });

  test("leaves out the reasoning of a reply written while an item was removed, once that item is restored", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.text);
    const three = c.turn("more");

    c.restore(one.text);

    const selection = c.next();
    expect(reasonsOf(selection)).toEqual({ [three.thinking]: "unbound" });
    expect(selection.sent).toContain(two.thinking);
  });

  test("gives a removed prompt one reason, not two", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.remove(one.prompt);

    expect(c.next().omitted.filter(({ id }) => id === one.prompt)).toEqual([
      { id: one.prompt, reason: "removed" },
    ]);
  });

  test("says a reply is empty when every item of it was removed", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.remove(one.thinking, one.text);

    const { omitted, messages } = c.next();

    expect(omitted.map(({ reason }) => reason)).toEqual(["removed", "removed", "empty"]);
    expect(messages).toHaveLength(1);
  });

  test("does not apply the binding rule for a provider whose reasoning is free", () => {
    const c = conversation("free");
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.prompt, one.thinking, one.text);

    expect(c.next().sent).toEqual([two.prompt, two.thinking, two.text]);
  });
});

describe("selectContext, with reasoning whose origin the log does not record", () => {
  const unlinked = [
    prompt("why?"),
    START,
    ...thinking(0, SIGNED),
    ...text(1, "Because."),
    END,
    completed,
  ];

  test("sends it while nothing is removed, and leaves it out once anything is", () => {
    const history = historyOf(log(...unlinked, prompt("again")));
    const removed = new Set([10]);

    expect(selectContext(history, { ...NO_EDITS, reasoning: "bound" }).sent).toContain(3);
    expect(selectContext(history, { ...NO_EDITS, removed, reasoning: "bound" }).omitted).toEqual([
      { id: 3, reason: "unbound" },
      { id: 10, reason: "removed" },
    ]);
  });

  test("sends reasoning without provider data when the provider's reasoning is free", () => {
    const history = historyOf(
      log(prompt("why?"), START, ...thinking(0), ...text(1, "Because."), END, completed),
    );

    expect(selectContext(history, { ...NO_EDITS, reasoning: "free" }).sent).toEqual([1, 3, 5]);
    expect(selectContext(history, { ...NO_EDITS, reasoning: "bound" }).omitted).toEqual([
      { id: 3, reason: "unsigned" },
    ]);
  });
});

describe("applyEditEvent", () => {
  const at = (body: EventBody, parent?: number): AgentEvent => ({
    ...body,
    id: 9,
    time: 0,
    ...(parent === undefined ? {} : { parent }),
  });

  test("adds a removed item, and takes it out again when it is restored", () => {
    const removed = applyEditEvent(NO_EDITS, at({ kind: "context_item_removed", item: 5 }));
    const restored = applyEditEvent(removed, at({ kind: "context_item_restored", item: 5 }));

    expect([...removed.removed]).toEqual([5]);
    expect([...restored.removed]).toEqual([]);
  });

  test("keeps what each call sent, by the call the choice names", () => {
    const chosen = at({ kind: "context_selected", sent: [1, 5], omitted: [] }, 3);

    expect([...applyEditEvent(NO_EDITS, chosen).sentByCall]).toEqual([[3, [1, 5]]]);
  });

  test("returns the edits it was given for an event that says nothing new", () => {
    const removed = applyEditEvent(NO_EDITS, at({ kind: "context_item_removed", item: 5 }));
    const nothingNew: AgentEvent[] = [
      at({ kind: "context_item_removed", item: 5 }),
      at({ kind: "context_item_restored", item: 6 }),
      at({ kind: "context_selected", sent: [1], omitted: [] }),
      at(prompt("hi")),
    ];

    for (const event of nothingNew) expect(applyEditEvent(removed, event)).toBe(removed);
  });
});
