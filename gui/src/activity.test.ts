import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { type Activity, applyActivityEvent, NO_ACTIVITY, statusOf } from "./activity.ts";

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
  under(prompt, { kind: "model_call_started", model: "m", maxTokens: 1, thinking: "omitted" });
const CANCEL: EventBody = { kind: "cancel_requested", source: "client" };
const COMPLETED: EventBody = {
  kind: "reply_completed",
  stopReason: "end_turn",
  usage: { inputTokens: 1, outputTokens: 1 },
};
const FAILED: EventBody = { kind: "reply_failed", error: { name: "NetworkError", message: "cut" } };
const CANCELLED: EventBody = { kind: "reply_cancelled", by: 3 };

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

  test("stays working while another call is open, and keeps the calls apart by their links", () => {
    const activity = after(PROMPT, call(1), call(1), under(3, COMPLETED));

    expect(statusOf(activity)).toBe("working");
    expect([...activity.open]).toEqual([2]);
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
    ];

    for (const body of others) {
      expect(applyActivityEvent(working, { ...body, id: 9, time: 0 })).toBe(working);
    }
    expect(applyActivityEvent(NO_ACTIVITY, { ...CANCEL, id: 1, time: 0 })).toBe(NO_ACTIVITY);
  });
});
