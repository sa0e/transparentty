import { describe, expect, test } from "bun:test";
import { conversation } from "../../test/fixtures/conversation.ts";
import { DONE_UTC, toolRound } from "../../test/fixtures/tool-round.ts";
import type { AgentEvent, EventBody, UsageReport } from "./agent-event.ts";
import { historyOf, lineOf } from "./history.ts";
import {
  applyEditEvent,
  EMPTY_EDIT_RECORD,
  editsIn,
  NO_EDITS,
  type Selection,
  selectContext,
  textInForce,
} from "./selection.ts";
import type { StreamEvent } from "./stream-event.ts";

const USAGE: UsageReport = { inputTokens: 1, outputTokens: 1 };
const SIGNED = { signature: "sig" };

/** Numbers bodies as the log would: ids from 1, in order. */
function log(...bodies: EventBody[]): AgentEvent[] {
  return bodies.map((body, index) => ({ ...body, id: index + 1, time: 0 }));
}

const prompt = (text: string): EventBody => ({ kind: "prompt_submitted", text, source: "client" });
const reply = (event: StreamEvent): EventBody => ({ kind: "reply", event });
const completed: EventBody = {
  kind: "reply_completed",
  stop: "end",
  stopReason: "end_turn",
  model: "m",
  usage: USAGE,
};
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
  return selectContext(historyOf(log(...bodies)), { ...NO_EDITS, reasoning: "while_unchanged" });
}

describe("selectContext", () => {
  test("sends a lone prompt as one user message", () => {
    expect(select(prompt("hi"))).toStrictEqual({
      messages: [{ role: "user", blocks: [{ type: "text", text: "hi" }] }],
      sent: [1],
      edited: [],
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
      edited: [],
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

  test("leaves out a tool call, which has no result, and the reply it emptied", () => {
    const call = { type: "tool_call", callId: "toolu_1", name: "clock", input: "" } as const;
    const selection = select(
      prompt("What time is it?"), // 1
      START, // 2
      reply({ type: "block_start", index: 0, block: call }), // 3
      reply({ type: "tool_input_delta", index: 0, text: "{}" }),
      reply({ type: "block_stop", index: 0 }),
      END,
      completed,
    );

    expect(selection.sent).toEqual([1]);
    expect(selection.omitted).toEqual([
      { id: 3, reason: "unanswered" },
      { id: 2, reason: "empty" },
    ]);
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
    expect(select()).toStrictEqual({ messages: [], sent: [], edited: [], omitted: [] });
  });
});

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

  test("leaves every piece of reasoning out for a provider that never takes it back, and sends the rest", () => {
    const c = conversation("never");
    const one = c.turn("why?");
    const two = c.turn("again");

    expect(c.next().sent).toEqual([one.prompt, one.text, two.prompt, two.text]);
    expect(c.next().omitted).toEqual([
      { id: one.thinking, reason: "not_sent_back" },
      { id: two.thinking, reason: "not_sent_back" },
    ]);
  });

  test("does not apply the binding rule for a provider whose reasoning may always go back", () => {
    const c = conversation("always");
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

    expect(selectContext(history, { ...NO_EDITS, reasoning: "while_unchanged" }).sent).toContain(3);
    expect(
      selectContext(history, { ...NO_EDITS, removed, reasoning: "while_unchanged" }).omitted,
    ).toEqual([
      { id: 3, reason: "unbound" },
      { id: 10, reason: "removed" },
    ]);
  });

  test("sends reasoning without provider data when the provider's reasoning is free", () => {
    const history = historyOf(
      log(prompt("why?"), START, ...thinking(0), ...text(1, "Because."), END, completed),
    );

    expect(selectContext(history, { ...NO_EDITS, reasoning: "always" }).sent).toEqual([1, 3, 5]);
    expect(selectContext(history, { ...NO_EDITS, reasoning: "while_unchanged" }).omitted).toEqual([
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

  const removedIn = (record: ReturnType<typeof applyEditEvent>, conversation?: number) => [
    ...editsIn(record, conversation).removed,
  ];

  test("adds a removed item, and takes it out again when it is restored", () => {
    const removed = applyEditEvent(
      EMPTY_EDIT_RECORD,
      at({ kind: "context_item_removed", item: 5 }),
    );
    const restored = applyEditEvent(removed, at({ kind: "context_item_restored", item: 5 }));

    expect(removedIn(removed)).toEqual([5]);
    expect(removedIn(restored)).toEqual([]);
  });

  test("keeps what each call sent, by the call the choice names", () => {
    const chosen = at({ kind: "context_selected", sent: [1, 5], omitted: [] }, 3);

    expect([...applyEditEvent(EMPTY_EDIT_RECORD, chosen).sentByCall]).toEqual([[3, [1, 5]]]);
  });

  test("returns the record it was given for an event that says nothing new", () => {
    const removed = applyEditEvent(
      EMPTY_EDIT_RECORD,
      at({ kind: "context_item_removed", item: 5 }),
    );
    const nothingNew: AgentEvent[] = [
      at({ kind: "context_item_removed", item: 5 }),
      at({ kind: "context_item_restored", item: 6 }),
      at({ kind: "context_selected", sent: [1], omitted: [] }),
      at({ kind: "conversation_started" }),
      at(prompt("hi")),
    ];

    for (const event of nothingNew) expect(applyEditEvent(removed, event)).toBe(removed);
  });

  test("keeps a removed set for each conversation, and leaves the others alone", () => {
    const events = [
      at({ kind: "context_item_removed", item: 5 }, 1),
      at({ kind: "context_item_removed", item: 6 }, 2),
      at({ kind: "context_item_restored", item: 5 }, 2),
    ];
    const record = events.reduce(applyEditEvent, EMPTY_EDIT_RECORD);

    expect(removedIn(record, 1)).toEqual([5]);
    expect(removedIn(record, 2)).toEqual([6]);
    expect(removedIn(record, 3)).toEqual([]);
    expect(removedIn(record)).toEqual([]);
  });

  test("starts a split with what its event says it took over, apart from its origin's set", () => {
    const split = at({
      kind: "conversation_started",
      from: { conversation: 1, after: 4 },
      removed: [2, 3],
    });
    const record = [
      at({ kind: "context_item_removed", item: 2 }, 1),
      split,
      at({ kind: "context_item_restored", item: 2 }, split.id),
    ].reduce(applyEditEvent, EMPTY_EDIT_RECORD);

    expect(removedIn(record, split.id)).toEqual([3]);
    expect(removedIn(record, 1)).toEqual([2]);
    expect(editsIn(record, 1).removed).not.toBe(editsIn(record, split.id).removed);
    expect(NO_EDITS.removed.size).toBe(0);
  });
});

describe("selectContext, asked of another provider or model than wrote the reasoning", () => {
  const c = conversation();
  const one = c.turn("why?");
  const askedOf = (provider: string, model: string): Selection =>
    selectContext(historyOf(c.events), {
      ...editsIn(c.events.reduce(applyEditEvent, EMPTY_EDIT_RECORD), undefined),
      reasoning: "always",
      asked: { provider, model },
    });

  test("leaves out reasoning another provider or another model wrote, whatever the rule, and sends its text", () => {
    for (const asked of [askedOf("other", "m"), askedOf("test", "another")]) {
      expect(asked.sent).toEqual([one.prompt, one.text]);
      expect(asked.omitted).toEqual([{ id: one.thinking, reason: "other_model" }]);
    }
  });

  test("sends reasoning back to the provider and model that wrote it", () => {
    expect(askedOf("test", "m").sent).toEqual([one.prompt, one.thinking, one.text]);
  });
});

describe("selectContext, after the tools offered changed", () => {
  const tool = (name: string, description: string) => ({
    name,
    description,
    inputSchema: { type: "object" },
    readOnly: true,
  });

  test("sends reasoning back while the same tools are listed again, in any order", () => {
    const c = conversation();
    c.offer(tool("clock", "The time."), tool("timer", "Waits."));
    const one = c.turn("why?");
    c.offer(tool("timer", "Waits."), { ...tool("clock", "The time."), readOnly: false });

    expect(c.next().sent).toEqual([one.prompt, one.thinking, one.text]);
  });

  test("leaves out reasoning written when other tools were offered, and keeps the rest", () => {
    const c = conversation();
    c.offer(tool("run_command", "Ended after 120 s."));
    const one = c.turn("why?");
    c.offer(tool("run_command", "Ended after 300 s."));
    const two = c.turn("and now?");

    expect(c.next().sent).toEqual([one.prompt, one.text, two.prompt, two.thinking, two.text]);
    expect(c.next().omitted).toEqual([{ id: one.thinking, reason: "tools_changed" }]);
  });

  test("takes a log that never listed its tools to be unchanged", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.offer(tool("clock", "The time."));

    expect(c.next().sent).toEqual([one.prompt, one.thinking, one.text]);
  });
});

describe("selectContext: a call goes with its result", () => {
  const view = (removed: readonly number[] = []) => ({
    removed: new Set(removed),
    sentByCall: new Map(),
    reasoning: "while_unchanged" as const,
  });
  const calls = [
    {
      type: "tool_call",
      callId: "call_utc",
      name: "clock",
      input: '{"zone": "UTC"}',
      providerMetadata: undefined,
    },
    {
      type: "tool_call",
      callId: "call_tokyo",
      name: "clock",
      input: '{"zone": "Asia/Tokyo"}',
      providerMetadata: undefined,
    },
  ] as const;

  test("sends the calls, then their results as one message of role tool", () => {
    const selection = selectContext(lineOf(historyOf(toolRound()), 1), view());

    expect(selection.messages).toStrictEqual([
      { role: "user", blocks: [{ type: "text", text: "What time is it?" }] },
      { role: "assistant", blocks: calls },
      {
        role: "tool",
        blocks: [
          { type: "tool_result", callId: "call_utc", text: "12:00 in UTC", failed: false },
          { type: "tool_result", callId: "call_tokyo", text: "21:00 in Asia/Tokyo", failed: false },
        ],
      },
    ]);
    expect(selection.sent).toEqual([2, 5, 8, 14, 16]);
    expect(selection.omitted).toEqual([]);
  });

  test("sends a failed result marked as failed", () => {
    const failing = { kind: "failed", reason: "input_refused", text: "No." } as const;
    const selection = selectContext(
      lineOf(historyOf(toolRound([], [failing, DONE_UTC])), 1),
      view(),
    );

    expect(selection.messages[2]?.blocks[0]).toEqual({
      type: "tool_result",
      callId: "call_utc",
      text: "No.",
      failed: true,
    });
  });

  test("takes the call out with a result that was thrown away, and leaves the other pair", () => {
    const selection = selectContext(lineOf(historyOf(toolRound()), 1), view([14]));

    expect(selection.sent).toEqual([2, 8, 16]);
    expect(selection.omitted).toEqual([
      { id: 5, reason: "unanswered" },
      { id: 14, reason: "removed" },
    ]);
  });

  test("takes the result out with a call that was thrown away", () => {
    const selection = selectContext(lineOf(historyOf(toolRound()), 1), view([8]));

    expect(selection.sent).toEqual([2, 5, 14]);
    expect(selection.omitted).toEqual([
      { id: 8, reason: "removed" },
      { id: 16, reason: "unasked" },
    ]);
  });

  test("leaves out a round whose calls were all thrown away, the reply and its results emptied", () => {
    const selection = selectContext(lineOf(historyOf(toolRound()), 1), view([5, 8]));

    expect(selection.messages).toStrictEqual([
      { role: "user", blocks: [{ type: "text", text: "What time is it?" }] },
    ]);
    expect(selection.omitted).toEqual([
      { id: 5, reason: "removed" },
      { id: 8, reason: "removed" },
      { id: 4, reason: "empty" },
      // The results' message shares its id with its first result, as a prompt does with its block.
      { id: 14, reason: "unasked" },
      { id: 16, reason: "unasked" },
    ]);
  });
});

describe("selectContext, with items the user edited", () => {
  test("sends an edited prompt's text in its place, names its version, and leaves out the reasoning after it", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    const version = c.edit(two.prompt, "and again?");

    const selection = c.next();

    expect(selection.sent).toEqual([one.prompt, one.thinking, one.text, two.prompt, two.text]);
    expect(selection.edited).toEqual([{ item: two.prompt, version }]);
    expect(reasonsOf(selection)).toEqual({ [two.thinking]: "unbound" });
    expect(selection.messages[2]).toStrictEqual({
      role: "user",
      blocks: [{ type: "text", text: "and again?" }],
    });
  });

  test("keeps the reasoning before an edited text in the same reply", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.edit(one.text, "No.");

    const selection = c.next();

    expect(selection.sent).toEqual([one.prompt, one.thinking, one.text, two.prompt, two.text]);
    expect(reasonsOf(selection)).toEqual({ [two.thinking]: "unbound" });
    expect(selection.messages[1]?.blocks).toStrictEqual([
      { type: "thinking", text: "Hm.", providerMetadata: SIGNED },
      { type: "text", text: "No." },
    ]);
  });

  test("sends the newest of two edits", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.edit(one.text, "First.");
    const newest = c.edit(one.text, "Second.");

    const selection = c.next();

    expect(selection.edited).toEqual([{ item: one.text, version: newest }]);
    expect(selection.messages[1]?.blocks[1]).toEqual({ type: "text", text: "Second." });
  });

  test("puts the original back, and the reasoning written with it fits again", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.edit(one.text, "No.");
    c.revert(one.text);

    const selection = c.next();

    expect(selection.sent).toEqual([
      one.prompt,
      one.thinking,
      one.text,
      two.prompt,
      two.thinking,
      two.text,
    ]);
    expect(selection.edited).toEqual([]);
    expect(selection.messages[1]?.blocks[1]).toEqual({ type: "text", text: "Reply to why?" });
  });

  test("keeps reasoning written while an edit stood, and leaves it out once the original is back", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.edit(one.text, "No.");
    // Written with "No." in view, which its call recorded as a version.
    const two = c.turn("again");

    expect(c.next().sent).toContain(two.thinking);
    c.revert(one.text);
    expect(reasonsOf(c.next())).toEqual({ [two.thinking]: "unbound" });
  });

  test("an item thrown away and edited stays thrown away, and comes back as its newest version", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.remove(one.text);
    const version = c.edit(one.text, "No.");

    expect(reasonsOf(c.next())).toEqual({ [one.text]: "removed" });
    expect(c.next().edited).toEqual([]);
    c.restore(one.text);
    expect(c.next().edited).toEqual([{ item: one.text, version }]);
  });

  test("an edit counts as a change for reasoning whose origin the log does not record", () => {
    const history = historyOf(
      log(prompt("why?"), START, ...thinking(0, SIGNED), ...text(1, "Because."), END, completed),
    );
    const edited = new Map([[5, { id: 99, text: "No." }]]);

    expect(
      selectContext(history, { ...NO_EDITS, edited, reasoning: "while_unchanged" }).omitted,
    ).toEqual([{ id: 3, reason: "unbound" }]);
  });

  test("sends an edited tool result with its call, its failure mark kept", () => {
    const view = {
      ...NO_EDITS,
      edited: new Map([[14, { id: 99, text: "12:00" }]]),
      reasoning: "while_unchanged" as const,
    };
    const selection = selectContext(lineOf(historyOf(toolRound()), 1), view);

    expect(selection.sent).toEqual([2, 5, 8, 14, 16]);
    expect(selection.edited).toEqual([{ item: 14, version: 99 }]);
    expect(selection.messages[2]?.blocks[0]).toEqual({
      type: "tool_result",
      callId: "call_utc",
      text: "12:00",
      failed: false,
    });
  });
});

describe("applyEditEvent and textInForce, with edits", () => {
  const event = (id: number, body: EventBody, parent?: number): AgentEvent => ({
    ...body,
    id,
    time: 0,
    ...(parent === undefined ? {} : { parent }),
  });
  const inForce = (record: ReturnType<typeof applyEditEvent>, conversation?: number) => [
    ...(editsIn(record, conversation).edited ?? []),
  ];

  test("keeps an edit as a version in force in its conversation, until it is reverted", () => {
    const edited = [event(9, { kind: "context_item_edited", item: 5, text: "new" }, 1)].reduce(
      applyEditEvent,
      EMPTY_EDIT_RECORD,
    );
    const reverted = applyEditEvent(
      edited,
      event(10, { kind: "context_item_reverted", item: 5 }, 1),
    );

    expect(inForce(edited, 1)).toEqual([[5, { id: 9, text: "new" }]]);
    expect(inForce(edited, 2)).toEqual([]);
    expect(inForce(reverted, 1)).toEqual([]);
    // Reverting an item with no edit says nothing new.
    expect(applyEditEvent(reverted, event(11, { kind: "context_item_reverted", item: 5 }, 1))).toBe(
      reverted,
    );
  });

  test("starts a split with the versions its event lists, apart from its origin's", () => {
    const record = [
      event(9, { kind: "context_item_edited", item: 5, text: "new" }, 1),
      event(12, { kind: "conversation_started", from: { conversation: 1, after: 6 }, edited: [9] }),
      event(13, { kind: "context_item_reverted", item: 5 }, 1),
    ].reduce(applyEditEvent, EMPTY_EDIT_RECORD);

    expect(inForce(record, 12)).toEqual([[5, { id: 9, text: "new" }]]);
    expect(inForce(record, 1)).toEqual([]);
  });

  test("keeps the versions each call sent, by the call", () => {
    const chosen = event(
      4,
      { kind: "context_selected", sent: [1, 5], edited: [{ item: 5, version: 3 }], omitted: [] },
      2,
    );

    expect([...(applyEditEvent(EMPTY_EDIT_RECORD, chosen).versionsByCall.get(2) ?? [])]).toEqual([
      [5, 3],
    ]);
  });

  test("gives the text an item is sent with now, and nothing for what cannot be edited", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.edit(one.text, "No.");
    const history = historyOf(c.events);
    const edits = editsIn(c.events.reduce(applyEditEvent, EMPTY_EDIT_RECORD), undefined);

    expect(textInForce(history, edits, one.text)).toBe("No.");
    expect(textInForce(history, edits, one.prompt)).toBe("why?");
    expect(textInForce(history, edits, one.thinking)).toBeUndefined();
    expect(textInForce(history, edits, 999)).toBeUndefined();
  });
});
