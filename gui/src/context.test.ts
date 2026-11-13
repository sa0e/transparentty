import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody, UsageReport } from "../../src/core/agent-event.ts";
import {
  applyContextEvent,
  type Contexts,
  contextOf,
  EMPTY_CONTEXTS,
  placeOf,
  type SentContext,
} from "./context.ts";

const USAGE: UsageReport = { inputTokens: 15, outputTokens: 26 };

/** Folds bodies as the log would number them: ids from 1, the time ten times the id. */
function fold(...bodies: Array<EventBody & { parent?: number }>): Contexts {
  return bodies
    .map((body, index): AgentEvent => ({ ...body, id: index + 1, time: (index + 1) * 10 }))
    .reduce(applyContextEvent, EMPTY_CONTEXTS);
}

const REQUEST: EventBody = {
  kind: "wire_request_sent",
  request: { method: "POST", url: "https://api.example/v1/messages", headers: {}, body: "{}" },
};

function outline(parent: number, ...texts: string[]): EventBody & { parent: number } {
  return {
    kind: "context_sent",
    parent,
    settings: [{ name: "model", value: '"m"' }],
    items: texts.map((text) => ({ role: "user", kind: "text", text })),
  };
}

const completed: EventBody = {
  kind: "reply_completed",
  stop: "end",
  stopReason: "end_turn",
  model: "m",
  usage: USAGE,
};

function at(contexts: Contexts, index: number): SentContext {
  const context = contexts.list[index];
  if (context === undefined) throw new Error(`No context at ${index}`);
  return context;
}

describe("applyContextEvent", () => {
  test("lists what a request held under the request's id, with the characters of its items", () => {
    const contexts = fold(REQUEST, outline(1, "hello", "you"));

    expect(contexts.list).toStrictEqual([
      {
        request: 1,
        call: undefined,
        sentAt: 20,
        settings: [{ name: "model", value: '"m"' }],
        items: [
          { role: "user", kind: "text", text: "hello" },
          { role: "user", kind: "text", text: "you" },
        ],
        unread: undefined,
        characters: 8,
        usage: undefined,
      },
    ]);
  });

  test("keeps the reason when the agent could not read a request", () => {
    const contexts = fold(REQUEST, {
      kind: "context_sent",
      parent: 1,
      settings: [],
      items: [],
      unread: "The request body is not JSON.",
    });

    expect(at(contexts, 0).unread).toBe("The request body is not JSON.");
    expect(at(contexts, 0).characters).toBe(0);
  });

  test("gives the provider's count to the newest request when its reply completes", () => {
    const contexts = fold(REQUEST, outline(1, "a"), completed, REQUEST, outline(4, "b"));

    expect(at(contexts, 0).usage).toStrictEqual(USAGE);
    expect(at(contexts, 1).usage).toBeUndefined();
  });

  test("leaves a request without a count when its reply never completed", () => {
    const failed: EventBody = { kind: "reply_failed", error: { name: "E", message: "cut" } };
    const contexts = fold(REQUEST, outline(1, "a"), failed, REQUEST, outline(4, "b"), completed);

    expect(at(contexts, 0).usage).toBeUndefined();
    expect(at(contexts, 1).usage).toStrictEqual(USAGE);
  });

  test("keeps the first count when a second reply completes with no request between", () => {
    const later: EventBody = { ...completed, usage: { inputTokens: 99, outputTokens: 1 } };
    const contexts = fold(REQUEST, outline(1, "a"), completed, later);

    expect(at(contexts, 0).usage).toStrictEqual(USAGE);
  });

  test("ignores a completed reply when no request was outlined, and every other kind", () => {
    const before = fold(REQUEST, outline(1, "a"));

    expect(fold(completed)).toBe(EMPTY_CONTEXTS);
    expect(applyContextEvent(before, { ...REQUEST, id: 9, time: 0 })).toBe(before);
  });

  test("gives the count to the request of the reply's own call, not to the newest", () => {
    const contexts = fold(
      { ...REQUEST, parent: 100 }, // 1
      outline(1, "a"),
      { ...REQUEST, parent: 200 }, // 3
      outline(3, "b"),
      { ...completed, parent: 100 },
    );

    expect(contexts.list.map(({ call }) => call)).toEqual([100, 200]);
    expect(at(contexts, 0).usage).toStrictEqual(USAGE);
    expect(at(contexts, 1).usage).toBeUndefined();
  });

  test("gives the count to the last request of a call that was sent twice", () => {
    const contexts = fold(
      { ...REQUEST, parent: 100 },
      outline(1, "a"),
      { ...REQUEST, parent: 100 },
      outline(3, "a"),
      { ...completed, parent: 100 },
    );

    expect(at(contexts, 0).usage).toBeUndefined();
    expect(at(contexts, 1).usage).toStrictEqual(USAGE);
  });

  test("gives no request the count of a reply whose call sent none", () => {
    const before = fold({ ...REQUEST, parent: 100 }, outline(1, "a"));

    expect(applyContextEvent(before, { ...completed, id: 9, time: 0, parent: 200 })).toBe(before);
  });

  test("lets an outline without a parent stand for itself", () => {
    const { parent: _, ...orphan } = outline(1, "a");

    expect(at(fold(orphan), 0).request).toBe(1);
  });
});

describe("contextOf", () => {
  const contexts = fold(REQUEST, outline(1, "a"), REQUEST, outline(3, "b"));

  test("is the newest when no request is chosen", () => {
    expect(contextOf(contexts, undefined)).toBe(at(contexts, 1));
    expect(contextOf(EMPTY_CONTEXTS, undefined)).toBeUndefined();
  });

  test("is the chosen request's, and nothing when that request has no outline", () => {
    expect(contextOf(contexts, 1)).toBe(at(contexts, 0));
    expect(contextOf(contexts, 2)).toBeUndefined();
  });
});

describe("placeOf", () => {
  const contexts = fold(REQUEST, outline(1, "a"), REQUEST, outline(3, "b"), REQUEST, outline(5));

  test("names the requests on either side", () => {
    expect(placeOf(contexts, at(contexts, 1))).toStrictEqual({
      position: 2,
      total: 3,
      previous: 1,
      next: 5,
    });
  });

  test("has nothing before the first and nothing after the last", () => {
    expect(placeOf(contexts, at(contexts, 0)).previous).toBeUndefined();
    expect(placeOf(contexts, at(contexts, 2)).next).toBeUndefined();
  });
});
