import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { historyOf } from "../../src/core/history.ts";
import type { Preview } from "../../src/core/tool.ts";
import { toolRoundBodies } from "../../test/fixtures/tool-round.ts";
import { waitingAskIn } from "./asks.ts";
import { applyCallsEvent, NO_CALLS } from "./calls.ts";

describe("waitingAskIn", () => {
  // The round up to the reply's end: the calls are 5 and 8, under the model call 3, in conversation 1.
  const events = (more: readonly (EventBody & { parent?: number })[]) =>
    [...toolRoundBodies().slice(0, 12), ...more].map(
      (body, index) => ({ ...body, id: index + 1, time: 0 }) as AgentEvent,
    );
  const preview: Preview = { summary: "Sets the clock." };
  // The ask is event 13, about the call 8.
  const asked = [{ kind: "permission_asked", item: 8, name: "clock", preview, parent: 3 }] as const;
  const waitingIn = (all: readonly AgentEvent[], conversation: number) =>
    waitingAskIn(historyOf(all), conversation, all.reduce(applyCallsEvent, NO_CALLS));

  test("finds the ask an agent's call waits on, with the call's name, input and preview", () => {
    expect(waitingIn(events(asked), 1)).toEqual({
      id: 13,
      item: 8,
      name: "clock",
      input: '{"zone": "Asia/Tokyo"}',
      preview,
    });
  });

  test("finds none before an ask, in another agent, once answered, or once its run started", () => {
    expect(waitingIn(events([]), 1)).toBeUndefined();
    expect(waitingIn(events(asked), 99)).toBeUndefined();
    const answer = {
      kind: "permission_answered",
      answer: "deny",
      by: "client",
      parent: 13,
    } as const;
    expect(waitingIn(events([...asked, answer]), 1)).toBeUndefined();
    const ran = { kind: "tool_run_started", item: 8, name: "clock", parent: 3 } as const;
    expect(waitingIn(events([...asked, ran]), 1)).toBeUndefined();
  });
});
