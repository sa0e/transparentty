import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody, UsageReport } from "../../src/core/agent-event.ts";
import { historyOf } from "../../src/core/history.ts";
import type { Omission } from "../../src/core/selection.ts";
import type { StreamEvent } from "../../src/core/stream-event.ts";
import {
  applyHistoryViewEvent,
  EMPTY_HISTORY_VIEW,
  type HistoryView,
  markOf,
  markOfEmpty,
  shownLineOf,
  shownOf,
  tallyOf,
} from "./history.ts";

const USAGE: UsageReport = { inputTokens: 1, outputTokens: 1 };

/** Numbers bodies as the log would: ids from 1, in order. */
function log(...bodies: Linked[]): AgentEvent[] {
  return bodies.map((body, index) => ({ ...body, id: index + 1, time: 0 }));
}

/** A body, and the parent its event is to name when it names one. */
type Linked = EventBody & { parent?: number };
const under = (parent: number, body: EventBody): Linked => ({ ...body, parent });
const call = (prompt: number): Linked =>
  under(prompt, {
    kind: "model_call_started",
    model: "m",
    maxTokens: 1,
    provider: "test",
    settings: {},
    reasoning: "while_unchanged",
  });

function fold(...bodies: Linked[]): HistoryView {
  return log(...bodies).reduce(applyHistoryViewEvent, EMPTY_HISTORY_VIEW);
}

const prompt = (text: string): EventBody => ({ kind: "prompt_submitted", text, source: "client" });
const chose = (sent: number[], omitted: Omission[] = []): EventBody => ({
  kind: "context_selected",
  sent,
  omitted,
});
const REQUEST: EventBody = {
  kind: "wire_request_sent",
  request: { method: "POST", url: "https://api.example/v1/messages", headers: {}, body: "{}" },
};
const reply = (event: StreamEvent): EventBody => ({ kind: "reply", event });
const START = reply({ type: "message_start", id: "msg_1", model: "m", usage: {} });
const TEXT = reply({ type: "block_start", index: 0, block: { type: "text", text: "Bec" } });
const completed: EventBody = {
  kind: "reply_completed",
  stop: "end",
  stopReason: "end_turn",
  model: "m",
  usage: USAGE,
};
const failed: EventBody = { kind: "reply_failed", error: { name: "NetworkError", message: "cut" } };

/** A prompt whose reply was cut off, then a second prompt and the request built for it. */
const AFTER_A_FAILURE: Linked[] = [
  prompt("why?"), // 1
  call(1), // 2
  under(2, chose([1])), // 3
  under(2, REQUEST), // 4
  under(2, START), // 5, the reply's id
  under(2, TEXT), // 6
  under(2, failed), // 7
  prompt("again"), // 8
  call(8), // 9
  under(9, chose([1, 8], [{ id: 5, reason: "failed" }])), // 10
  under(9, REQUEST), // 11
];

function marks(view: HistoryView, chosen?: number): Array<string | undefined> {
  const { choice } = shownOf(view, chosen);
  return view.history.messages.flatMap((message) =>
    message.blocks.map((block) => {
      const mark = markOf(choice, message, block);
      return mark?.status === "omitted" ? `omitted: ${mark.reason}` : mark?.status;
    }),
  );
}

describe("applyHistoryViewEvent", () => {
  test("holds the history core works out from the same events", () => {
    const events = log(...AFTER_A_FAILURE);

    const view = events.reduce(applyHistoryViewEvent, EMPTY_HISTORY_VIEW);

    expect(view.history).toEqual(historyOf(events));
  });

  test("keeps every choice and every request, each with the call it names", () => {
    const view = fold(...AFTER_A_FAILURE);

    expect(view.choices.map(({ id, call }) => [id, call])).toEqual([
      [3, 2],
      [10, 9],
    ]);
    expect(view.requests).toEqual([
      { id: 4, call: 2 },
      { id: 11, call: 9 },
    ]);
    expect(view.choices[1]?.omitted.get(5)).toBe("failed");
  });

  test("returns the view it was given for an event that says nothing new", () => {
    const view = fold(prompt("why?"));
    const chunk: AgentEvent = { kind: "wire_response_chunk", text: "x", id: 2, time: 0 };

    expect(applyHistoryViewEvent(view, chunk)).toBe(view);
  });
});

describe("shownOf", () => {
  test("shows the newest choice and the request that carried it when none is chosen", () => {
    const shown = shownOf(fold(...AFTER_A_FAILURE), undefined);

    expect(shown.choice?.id).toBe(10);
    expect(shown).toMatchObject({ request: 11, position: 2, total: 2, previous: 4 });
    expect(shown.next).toBeUndefined();
  });

  test("pairs a chosen request with the choice of the same model call", () => {
    const shown = shownOf(fold(...AFTER_A_FAILURE), 4);

    expect(shown.choice?.id).toBe(3);
    expect(shown).toMatchObject({ request: 4, position: 1, total: 2, next: 11 });
    expect(shown.previous).toBeUndefined();
  });

  test("gives a choice no request while none has carried it, and steps back to the newest request", () => {
    const more = [prompt("more"), call(12), under(13, chose([1, 8, 12]))];
    const shown = shownOf(fold(...AFTER_A_FAILURE, ...more), undefined);

    expect(shown.choice?.id).toBe(14);
    expect(shown).toMatchObject({ position: 0, total: 2, previous: 11 });
    expect(shown.request).toBeUndefined();
  });

  test("pairs a call sent twice with its one choice both times, and shows the later request", () => {
    const view = fold(
      prompt("why?"),
      call(1),
      under(2, chose([1])),
      under(2, REQUEST),
      under(2, REQUEST),
    );

    expect(shownOf(view, 4).choice?.id).toBe(3);
    expect(shownOf(view, 5).choice?.id).toBe(3);
    expect(shownOf(view, undefined).request).toBe(5);
  });

  test("pairs by the call and not by order when two calls are mixed", () => {
    const view = fold(
      prompt("why?"), // 1
      call(1), // 2
      call(1), // 3
      under(2, chose([1])), // 4
      under(3, chose([])), // 5
      under(3, REQUEST), // 6
      under(2, REQUEST), // 7
    );

    expect(shownOf(view, 7).choice?.id).toBe(4);
    expect(shownOf(view, 6).choice?.id).toBe(5);
    expect(shownOf(view, undefined)).toMatchObject({ request: 6 });
  });

  test("has no choice for a request that names no call", () => {
    const shown = shownOf(fold(prompt("why?"), chose([1]), REQUEST), 3);

    expect(shown.choice).toBeUndefined();
    expect(shown).toMatchObject({ request: 3, position: 1 });
  });

  test("has no choice before any was made", () => {
    const shown = shownOf(fold(prompt("why?")), undefined);

    expect(shown.choice).toBeUndefined();
    expect(shown.request).toBeUndefined();
  });
});

describe("markOf", () => {
  test("marks a prompt as sent and a failed reply's block with its message's reason", () => {
    expect(marks(fold(...AFTER_A_FAILURE))).toEqual(["sent", "omitted: failed", "sent"]);
  });

  test("marks a cancelled reply's block with its message's reason", () => {
    const view = fold(
      prompt("why?"), // 1
      call(1), // 2
      under(2, START), // 3, the reply's id
      under(2, TEXT), // 4
      under(1, { kind: "cancel_requested", source: "client" }), // 5
      under(2, { kind: "reply_cancelled", by: 5 }),
      prompt("again"), // 7
      call(7), // 8
      under(8, chose([1, 7], [{ id: 3, reason: "cancelled" }])),
    );

    expect(marks(view)).toEqual(["sent", "omitted: cancelled", "sent"]);
  });

  test("marks what entered the history after the choice as newer", () => {
    expect(marks(fold(...AFTER_A_FAILURE), 4)).toEqual(["sent", "newer", "newer"]);
  });

  test("prefers a block's own reason to its message's", () => {
    const view = fold(
      START, // 1
      TEXT, // 2
      completed,
      chose(
        [],
        [
          { id: 2, reason: "unmodelled" },
          { id: 1, reason: "empty" },
        ],
      ),
    );

    expect(marks(view)).toEqual(["omitted: unmodelled"]);
  });

  test("says so when a choice does not mention something that was there", () => {
    expect(marks(fold(prompt("why?"), chose([])))).toEqual(["unrecorded"]);
  });

  test("gives no mark when there is no choice to read it from", () => {
    expect(marks(fold(prompt("why?")))).toEqual([undefined]);
  });
});

describe("markOfEmpty", () => {
  test("marks a reply that failed before anything arrived", () => {
    const view = fold(prompt("why?"), failed, chose([1], [{ id: 2, reason: "failed" }]));
    const [, empty] = view.history.messages;
    if (empty === undefined) throw new Error("The reply is missing");

    expect(markOfEmpty(shownOf(view, undefined).choice, empty)).toEqual({
      status: "omitted",
      reason: "failed",
    });
    expect(markOfEmpty(undefined, empty)).toBeUndefined();
  });
});

describe("tallyOf", () => {
  test("counts the blocks by mark", () => {
    const view = fold(...AFTER_A_FAILURE, START, TEXT);

    expect(tallyOf(view.history, shownOf(view, undefined).choice)).toEqual({
      items: 4,
      sent: 2,
      omitted: 1,
      newer: 1,
    });
  });

  test("counts a message with no blocks as one item, with its own mark", () => {
    const view = fold(prompt("why?"), failed, chose([1], [{ id: 2, reason: "failed" }]));

    expect(tallyOf(view.history, shownOf(view, undefined).choice)).toEqual({
      items: 2,
      sent: 1,
      omitted: 1,
      newer: 0,
    });
  });

  test("counts items only when there is no choice", () => {
    const view = fold(prompt("why?"));

    expect(tallyOf(view.history, undefined)).toEqual({ items: 1, sent: 0, omitted: 0, newer: 0 });
  });
});

describe("shownOf, with more than one conversation", () => {
  const started: EventBody = { kind: "conversation_started" };
  /** A request in the first conversation, a split of it, and a request in the split. */
  const TWO = [
    started, // 1
    under(1, prompt("one")), // 2
    call(2), // 3
    under(3, chose([2])), // 4
    under(3, REQUEST), // 5
    { kind: "conversation_started", from: { conversation: 1, after: 2 }, removed: [] } as Linked, // 6
    under(6, prompt("two")), // 7
    call(7), // 8
    under(8, chose([2, 7])), // 9
    under(8, REQUEST), // 10
  ];

  test("marks against the newest request of the conversation shown, and counts only its requests", () => {
    const view = fold(...TWO);

    expect(shownOf(view, undefined, 1)).toMatchObject({ request: 5, position: 1, total: 1 });
    expect(shownOf(view, undefined, 6)).toMatchObject({ request: 10, position: 1, total: 1 });
    expect(shownOf(view, undefined, 6).choice?.id).toBe(9);
    expect(shownOf(view, undefined).total).toBe(2);
  });

  test("lists the line of the conversation shown", () => {
    const view = fold(...TWO);

    expect(shownLineOf(view, 6).messages.map(({ id }) => id)).toEqual([2, 7]);
    expect(shownLineOf(view).messages.map(({ id }) => id)).toEqual([2]);
  });
});

describe("the history panel, with items edited", () => {
  test("keeps which items a choice sent as a version, and every version's text", () => {
    const view = fold(
      prompt("why?"),
      under(1, { kind: "context_item_edited", item: 1, text: "how?" }),
      under(2, {
        kind: "context_selected",
        sent: [1],
        edited: [{ item: 1, version: 2 }],
        omitted: [],
      }),
    );
    const choice = view.choices[0];
    const said = view.history.messages[0];
    const block = said?.blocks[0];
    if (choice === undefined || said === undefined || block === undefined)
      throw new Error("nothing folded");

    expect(view.versions.get(2)).toBe("how?");
    expect(markOf(choice, said, block)).toEqual({ status: "sent", version: 2 });
  });
});
