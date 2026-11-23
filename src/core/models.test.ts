import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody, EventId } from "./agent-event.ts";
import { applyModelsEvent, listedModel, NO_MODEL_LISTS } from "./models.ts";

/** Folds bodies as the log would number and time them, each under the parent it names. */
function listsOf(...bodies: (EventBody & { readonly parent?: EventId })[]) {
  const events: AgentEvent[] = bodies.map((body, index) => ({
    ...body,
    id: index + 1,
    time: index,
  }));
  return events.reduce(applyModelsEvent, NO_MODEL_LISTS);
}

const ASKED: EventBody = { kind: "models_asked", provider: "p", why: "start" };
const MODELS = [{ id: "a", name: "A", reasons: false }, { id: "b" }];
const LISTED: EventBody = { kind: "models_listed", provider: "p", models: MODELS };
const TIMED_OUT: EventBody = {
  kind: "models_unlisted",
  provider: "p",
  error: { name: "TimeoutError", message: "The operation timed out." },
};
const UNAUTHORIZED: EventBody = {
  kind: "models_unlisted",
  provider: "p",
  error: { name: "ApiError", message: "Unauthorized", status: 401 },
};

describe("applyModelsEvent", () => {
  test("holds each provider's newest list, and keeps it while it is asked again", () => {
    expect(listsOf(ASKED).get("p")).toEqual({ asking: true, open: new Map([[1, "start"]]) });
    expect(listsOf(ASKED, LISTED).get("p")).toEqual({
      models: [{ id: "a", name: "A", reasons: false }, { id: "b" }],
      time: 1,
      asking: false,
    });
    expect(listsOf(ASKED, LISTED, { ...ASKED, why: "refresh" }).get("p")).toMatchObject({
      models: [{ id: "a" }, { id: "b" }],
      asking: true,
    });
  });

  test("replaces a list with the reason when the newest answer was none", () => {
    const lists = listsOf(ASKED, LISTED, ASKED, {
      kind: "models_unlisted",
      provider: "p",
      error: { name: "ApiError", message: "Not Found", status: 404 },
    });
    expect(lists.get("p")).toEqual({ problem: "Not Found", time: 3, asking: false });
  });

  test("reads a list again before a request without showing it asked, and keeps it if that fails (ADR-0044)", () => {
    const reread: EventBody = { ...ASKED, why: "request" };
    expect(listsOf(ASKED, LISTED, reread).get("p")).toMatchObject({
      models: [{ id: "a" }, { id: "b" }],
      asking: false,
      open: new Map([[3, "request"]]),
    });
    const failed = listsOf(ASKED, LISTED, reread, { ...TIMED_OUT, parent: 3 }).get("p");
    expect(failed).toEqual({ models: MODELS, time: 1, asking: false });
  });

  test("keeps the list when two reads before requests fail at once", () => {
    const reread: EventBody = { ...ASKED, why: "request" };
    const lists = listsOf(
      ASKED,
      { ...LISTED, parent: 1 },
      reread,
      reread,
      { ...TIMED_OUT, parent: 3 },
      { ...TIMED_OUT, parent: 4 },
    );
    expect(lists.get("p")).toEqual({ models: MODELS, time: 1, asking: false });
  });

  test("keeps the list when a read before a request fails after a refresh was answered", () => {
    const lists = listsOf(
      ASKED,
      { ...LISTED, parent: 1 },
      { ...ASKED, why: "request" },
      { ...ASKED, why: "refresh" },
      { ...LISTED, parent: 4 },
      { ...TIMED_OUT, parent: 3 },
    );
    expect(lists.get("p")).toEqual({ models: MODELS, time: 4, asking: false });
  });

  test("shows a refresh's failure while a read before a request waits, and asks no longer", () => {
    const lists = listsOf(
      ASKED,
      { ...LISTED, parent: 1 },
      { ...ASKED, why: "refresh" },
      { ...ASKED, why: "request" },
      { ...UNAUTHORIZED, parent: 3 },
    );
    expect(lists.get("p")).toEqual({
      problem: "Unauthorized",
      time: 4,
      asking: false,
      open: new Map([[4, "request"]]),
    });
  });

  test("keeps the list when a read before a request fails under no ask, as a log written by hand may have", () => {
    const lists = listsOf(ASKED, { ...LISTED, parent: 1 }, { ...ASKED, why: "request" }, TIMED_OUT);
    expect(lists.get("p")).toEqual({ models: MODELS, time: 1, asking: false });
  });

  test("drops the asks of an earlier run when its session is opened again", () => {
    const lists = listsOf(
      { ...ASKED, why: "refresh" },
      { kind: "session_started", session: "s", file: "s.jsonl", resumedAfter: 1 },
      ASKED,
      { ...LISTED, parent: 3 },
    );
    expect(lists.get("p")).toEqual({ models: MODELS, time: 3, asking: false });
  });
});

describe("listedModel", () => {
  test("finds a model in its provider's newest list, and nothing elsewhere", () => {
    const lists = listsOf(ASKED, LISTED);
    expect(listedModel(lists, "p", "a")).toEqual({ id: "a", name: "A", reasons: false });
    expect(listedModel(lists, "p", "c")).toBeUndefined();
    expect(listedModel(lists, "q", "a")).toBeUndefined();
  });
});
