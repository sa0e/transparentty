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
  shownOf,
  tallyOf,
} from "./history.ts";

const USAGE: UsageReport = { inputTokens: 1, outputTokens: 1 };

/** Numbers bodies as the log would: ids from 1, in order. */
function log(...bodies: EventBody[]): AgentEvent[] {
  return bodies.map((body, index) => ({ ...body, id: index + 1, time: 0 }));
}

function fold(...bodies: EventBody[]): HistoryView {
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
const completed: EventBody = { kind: "reply_completed", stopReason: "end_turn", usage: USAGE };
const failed: EventBody = { kind: "reply_failed", error: { name: "NetworkError", message: "cut" } };

/** A prompt whose reply was cut off, then a second prompt and the request built for it. */
const AFTER_A_FAILURE: EventBody[] = [
  prompt("why?"), // 1
  chose([1]), // 2
  REQUEST, // 3
  START, // 4, the reply's id
  TEXT, // 5
  failed, // 6
  prompt("again"), // 7
  chose([1, 7], [{ id: 4, reason: "failed" }]), // 8
  REQUEST, // 9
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

  test("keeps every choice and the id of every request", () => {
    const view = fold(...AFTER_A_FAILURE);

    expect(view.choices.map((choice) => choice.id)).toEqual([2, 8]);
    expect(view.requests).toEqual([3, 9]);
    expect(view.choices[1]?.omitted.get(4)).toBe("failed");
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

    expect(shown.choice?.id).toBe(8);
    expect(shown).toMatchObject({ request: 9, position: 2, total: 2, previous: 3 });
    expect(shown.next).toBeUndefined();
  });

  test("pairs a chosen request with the last choice recorded before it", () => {
    const shown = shownOf(fold(...AFTER_A_FAILURE), 3);

    expect(shown.choice?.id).toBe(2);
    expect(shown).toMatchObject({ request: 3, position: 1, total: 2, next: 9 });
    expect(shown.previous).toBeUndefined();
  });

  test("gives a choice no request while none has carried it, and steps back to the newest request", () => {
    const shown = shownOf(fold(...AFTER_A_FAILURE, prompt("more"), chose([1, 7, 10])), undefined);

    expect(shown.choice?.id).toBe(11);
    expect(shown).toMatchObject({ position: 0, total: 2, previous: 9 });
    expect(shown.request).toBeUndefined();
  });

  test("pairs a request sent twice for one choice with that choice both times", () => {
    const view = fold(prompt("why?"), chose([1]), REQUEST, REQUEST);

    expect(shownOf(view, 3).choice?.id).toBe(2);
    expect(shownOf(view, 4).choice?.id).toBe(2);
    expect(shownOf(view, undefined).request).toBe(4);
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

  test("marks what entered the history after the choice as newer", () => {
    expect(marks(fold(...AFTER_A_FAILURE), 3)).toEqual(["sent", "newer", "newer"]);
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
