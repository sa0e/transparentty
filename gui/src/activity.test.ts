import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { createEventLog } from "../../src/core/event-log.ts";
import { closeUnfinished } from "../../src/core/session.ts";
import type { StreamEvent } from "../../src/core/stream-event.ts";
import {
  type Activity,
  activityOf,
  applyActivityEvent,
  NO_ACTIVITY,
  statusOf,
} from "./activity.ts";

/** A body, and the parent its event is to name when it names one. */
type Linked = EventBody & { parent?: number };
const under = (parent: number, body: EventBody): Linked => ({ ...body, parent });

/** Folds bodies into an activity, numbering them as a log would: ids from 1, in order. */
function after(...bodies: Linked[]): Activity {
  return bodies
    .map((body, index): AgentEvent => ({ ...body, id: index + 1, time: 0 }))
    .reduce(applyActivityEvent, NO_ACTIVITY);
}

const PROMPT: EventBody = { kind: "prompt_submitted", text: "hi", source: "client" };
const call = (prompt: number): Linked =>
  under(prompt, {
    kind: "model_call_started",
    model: "m",
    maxTokens: 1,
    provider: "test",
    settings: {},
    reasoning: "while_unchanged",
  });
const CANCEL: EventBody = { kind: "cancel_requested", source: "client" };
const COMPLETED: EventBody = {
  kind: "reply_completed",
  stop: "end",
  stopReason: "end_turn",
  model: "m",
  usage: { inputTokens: 1, outputTokens: 1 },
};
const FAILED: EventBody = { kind: "reply_failed", error: { name: "NetworkError", message: "cut" } };
const CANCELLED: EventBody = { kind: "reply_cancelled", by: 3 };
const REQUEST: EventBody = {
  kind: "wire_request_sent",
  request: { method: "POST", url: "https://api.example/v1/messages", headers: {}, body: "{}" },
};
const RETRY: EventBody = {
  kind: "retry_scheduled",
  attempt: 2,
  maxAttempts: 3,
  waitMs: 1000,
  waitFrom: "backoff",
  error: { name: "NetworkError", message: "refused" },
};

describe("statusOf", () => {
  test("is idle before anything happened, and after a prompt alone", () => {
    expect(statusOf(NO_ACTIVITY)).toBe("idle");
    expect(statusOf(after(PROMPT))).toBe("idle");
  });

  test("is working from the start of a model call, before any of its reply arrived", () => {
    expect(statusOf(after(PROMPT, call(1)))).toBe("working");
  });

  test.each([
    ["completed", COMPLETED],
    ["failed", FAILED],
    ["cancelled", CANCELLED],
  ])("is idle again once the call's reply has %s", (_how, outcome) => {
    expect(statusOf(after(PROMPT, call(1), under(2, outcome)))).toBe("idle");
  });

  test("is stopping from the request to stop until the call has its outcome", () => {
    expect(statusOf(after(PROMPT, call(1), under(1, CANCEL)))).toBe("stopping");
    expect(statusOf(after(PROMPT, call(1), under(1, CANCEL), under(2, CANCELLED)))).toBe("idle");
  });

  test("is working, not stopping, for the call after one that was stopped", () => {
    const activity = after(PROMPT, call(1), under(1, CANCEL), under(2, CANCELLED), PROMPT, call(5));

    expect(statusOf(activity)).toBe("working");
  });

  test("is retrying while a call waits to be sent again, and working once the next attempt is sent", () => {
    const waiting = [PROMPT, call(1), under(2, REQUEST), under(2, RETRY)];

    expect(statusOf(after(...waiting))).toBe("retrying");
    expect(statusOf(after(...waiting, under(2, REQUEST)))).toBe("working");
  });

  test.each([
    ["failed", FAILED],
    ["cancelled", CANCELLED],
  ])("is idle once a call that was waiting has %s", (_how, outcome) => {
    const activity = after(PROMPT, call(1), under(2, RETRY), under(2, outcome));

    expect(statusOf(activity)).toBe("idle");
    expect(activity.waiting.size).toBe(0);
  });

  test("is stopping, not retrying, once a waiting call was asked to stop", () => {
    expect(statusOf(after(PROMPT, call(1), under(2, RETRY), under(1, CANCEL)))).toBe("stopping");
  });

  // Two calls open at once answer two prompts, in two conversations: a prompt's own calls are rounds, one after another.
  test("is working while one of two open calls is on the wire and the other waits", () => {
    expect(statusOf(after(PROMPT, PROMPT, call(1), call(2), under(4, RETRY)))).toBe("working");
  });

  test("stays working while another call is open, and keeps the calls apart by their links", () => {
    const activity = after(PROMPT, PROMPT, call(1), call(2), under(4, COMPLETED));

    expect(statusOf(activity)).toBe("working");
    expect([...activity.open]).toEqual([3]);
  });
});

describe("applyActivityEvent", () => {
  test("returns the activity it was given for an event that says nothing new", () => {
    const working = after(PROMPT, call(1));
    const others: Linked[] = [
      PROMPT,
      { kind: "wire_response_ended" },
      // An outcome that names no call, and one that names a call that is not open.
      COMPLETED,
      under(9, FAILED),
      // A request and a retry of a call that is not waiting, or not open.
      under(2, REQUEST),
      under(9, RETRY),
      RETRY,
    ];

    for (const body of others) {
      expect(applyActivityEvent(working, { ...body, id: 9, time: 0 })).toBe(working);
    }
    expect(applyActivityEvent(NO_ACTIVITY, { ...CANCEL, id: 1, time: 0 })).toBe(NO_ACTIVITY);
  });
});

describe("statusOf, with calls in more than one conversation", () => {
  test("is stopping only for the call whose prompt was asked to stop", () => {
    // Two prompts, a call each; the second prompt is asked to stop.
    const activity = after(PROMPT, call(1), PROMPT, call(3), under(3, CANCEL));

    expect([...activity.stopping]).toEqual([4]);
    expect(statusOf(activity)).toBe("working");
    expect(statusOf(activityOf(activity, (id) => id === 4))).toBe("stopping");
    expect(statusOf(activityOf(activity, (id) => id === 2))).toBe("working");
  });

  test("is stopping for every open call when the request to stop names no prompt", () => {
    expect(statusOf(after(PROMPT, call(1), PROMPT, call(3), CANCEL))).toBe("stopping");
  });

  test("keeps only the calls asked for, and is idle with none", () => {
    const activity = after(PROMPT, call(1), under(2, RETRY));

    expect(statusOf(activityOf(activity, () => false))).toBe("idle");
    expect(statusOf(activityOf(activity, () => true))).toBe("retrying");
  });
});

describe("statusOf, while tools run", () => {
  const ASKS: EventBody = {
    kind: "reply",
    event: {
      type: "block_start",
      index: 0,
      block: { type: "tool_call", callId: "c", name: "timer", input: "" },
    },
  };
  const ASKED: EventBody = { ...COMPLETED, stop: "tool", stopReason: "tool_use" };
  const run = (call: number): Linked =>
    under(call, { kind: "tool_run_started", item: 3, name: "timer" });
  const ran = (
    run: number,
    outcome: { kind: "cancelled" } | { kind: "done"; text: string },
  ): Linked => under(run, { kind: "tool_run_finished", outcome });

  test("stays working from a reply that asks for tools, through their runs, to the next round", () => {
    const events = [
      PROMPT,
      call(1),
      under(2, ASKS),
      under(2, ASKED),
      run(2),
      ran(5, { kind: "done", text: "ok" }),
    ];

    expect(statusOf(after(...events))).toBe("working");
    const next = after(...events, call(1));
    expect([...next.open]).toEqual([7]);
    expect(statusOf(after(...events, call(1), under(7, COMPLETED)))).toBe("idle");
  });

  test("closes a call whose reply stopped for tools but asked for none", () => {
    expect(statusOf(after(PROMPT, call(1), under(2, ASKED)))).toBe("idle");
  });

  test("is stopping while a stopped run winds down, and idle once it has ended", () => {
    const events = [PROMPT, call(1), under(2, ASKS), under(2, ASKED), run(2), under(1, CANCEL)];

    expect(statusOf(after(...events))).toBe("stopping");
    expect(statusOf(after(...events, ran(5, { kind: "cancelled" })))).toBe("idle");
  });

  test("is idle once a call is skipped or the prompt reaches its limit of rounds", () => {
    const asked = [PROMPT, call(1), under(2, ASKS), under(2, ASKED)];
    const skipped = under(2, {
      kind: "tool_run_skipped",
      item: 3,
      name: "timer",
      reason: "round_limit",
      rounds: 1,
    });

    expect(statusOf(after(...asked, skipped))).toBe("idle");
    expect(statusOf(after(...asked, under(1, { kind: "round_limit_reached", rounds: 1 })))).toBe(
      "idle",
    );
  });

  test("stays working after a call is denied, since the loop goes on to the next round", () => {
    const asked = [PROMPT, call(1), under(2, ASKS), under(2, ASKED)];
    const denied = (reason: "denied" | "nobody_to_ask") =>
      under(2, { kind: "tool_run_skipped", item: 3, name: "writer", reason, rounds: 1 });

    expect(statusOf(after(...asked, denied("denied")))).toBe("working");
    expect(statusOf(after(...asked, denied("nobody_to_ask")))).toBe("working");
  });

  test("is waiting while a call waits for the user, and working again once it is answered or stopped", () => {
    const asked = [PROMPT, call(1), under(2, ASKS), under(2, ASKED)];
    const ask = under(2, { kind: "permission_asked", item: 3, name: "writer" });
    const waiting = after(...asked, ask);
    const askId = [...waiting.asks.keys()][0] ?? 0;

    expect(statusOf(waiting)).toBe("waiting");
    expect(
      statusOf(
        after(
          ...asked,
          ask,
          under(askId, { kind: "permission_answered", answer: "allow", by: "client" }),
        ),
      ),
    ).toBe("working");
    expect(
      statusOf(
        after(
          ...asked,
          ask,
          under(2, {
            kind: "tool_run_skipped",
            item: 3,
            name: "writer",
            reason: "stopped",
            rounds: 1,
          }),
        ),
      ),
    ).toBe("idle");
  });
});

describe("statusOf, after a session is opened again", () => {
  test("is idle once the run its last run left going has been ended", () => {
    const log = createEventLog(() => 0);
    const prompt = log.append(PROMPT).id;
    const { parent: _, ...started } = call(prompt);
    const model = log.append(started, prompt).id;
    const reply = (event: StreamEvent): EventBody => ({ kind: "reply", event });
    log.append(reply({ type: "message_start", id: "m", model: "m", usage: {} }), model);
    const item = log.append(
      reply({
        type: "block_start",
        index: 0,
        block: { type: "tool_call", callId: "c0", name: "writer", input: "{}" },
      }),
      model,
    ).id;
    log.append(reply({ type: "block_stop", index: 0 }), model);
    log.append({ ...COMPLETED, stop: "tool", stopReason: "tool_use" }, model);
    log.append({ kind: "tool_run_started", item, name: "writer" }, model);

    closeUnfinished(log);

    expect(statusOf(log.since().reduce(applyActivityEvent, NO_ACTIVITY))).toBe("idle");
  });
});
