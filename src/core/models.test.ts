import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "./agent-event.ts";
import { applyModelsEvent, listedModel, NO_MODEL_LISTS } from "./models.ts";

/** Folds bodies as the log would number and time them. */
function listsOf(...bodies: EventBody[]) {
  const events: AgentEvent[] = bodies.map((body, index) => ({
    ...body,
    id: index + 1,
    time: index,
  }));
  return events.reduce(applyModelsEvent, NO_MODEL_LISTS);
}

const ASKED: EventBody = { kind: "models_asked", provider: "p", why: "start" };
const LISTED: EventBody = {
  kind: "models_listed",
  provider: "p",
  models: [{ id: "a", name: "A", reasons: false }, { id: "b" }],
};

describe("applyModelsEvent", () => {
  test("holds each provider's newest list, and keeps it while it is asked again", () => {
    expect(listsOf(ASKED).get("p")).toEqual({ asking: true });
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
      rereading: true,
    });
    const failed = listsOf(ASKED, LISTED, reread, {
      kind: "models_unlisted",
      provider: "p",
      error: { name: "TimeoutError", message: "The operation timed out." },
    }).get("p");
    expect(failed).toMatchObject({ models: [{ id: "a" }, { id: "b" }], asking: false });
    expect(failed?.problem).toBeUndefined();
    expect(failed?.rereading).toBe(false);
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
