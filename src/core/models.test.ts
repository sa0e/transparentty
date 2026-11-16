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
    expect(listsOf(ASKED).get("p")).toEqual({ asking: true, asked: 1 });
    expect(listsOf(ASKED, LISTED).get("p")).toEqual({
      models: [{ id: "a", name: "A", reasons: false }, { id: "b" }],
      time: 1,
      asking: false,
      asked: 1,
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
    expect(lists.get("p")).toEqual({ problem: "Not Found", time: 3, asking: false, asked: 3 });
  });
});

describe("applyModelsEvent, with askings that overlap", () => {
  // A Refresh while the start's asking still waits: asked 1, then asked 2, and their answers.
  const askedFirst: AgentEvent = {
    kind: "models_asked",
    provider: "p",
    why: "start",
    id: 1,
    time: 1,
  };
  const askedAgain: AgentEvent = {
    kind: "models_asked",
    provider: "p",
    why: "refresh",
    id: 2,
    time: 2,
  };
  const listedAgain: AgentEvent = {
    kind: "models_listed",
    provider: "p",
    models: [{ id: "new" }],
    id: 3,
    time: 3,
    parent: 2,
  };
  const firstFailed: AgentEvent = {
    kind: "models_unlisted",
    provider: "p",
    error: { name: "TimeoutError", message: "The list took too long" },
    id: 4,
    time: 4,
    parent: 1,
  };
  const fold = (events: AgentEvent[]) => events.reduce(applyModelsEvent, NO_MODEL_LISTS);

  test("keeps the newer asking's list when an older asking fails after it", () => {
    const lists = fold([askedFirst, askedAgain, listedAgain, firstFailed]);

    expect(listedModel(lists, "p", "new")).toEqual({ id: "new" });
    expect(lists.get("p")).toMatchObject({ asking: false, answered: 2 });
    expect(lists.get("p")?.problem).toBeUndefined();
  });

  test("shows an older asking's answer, still asking, until the newer one answers", () => {
    expect(fold([askedFirst, askedAgain, firstFailed]).get("p")).toMatchObject({
      problem: "The list took too long",
      asking: true,
    });
    expect(fold([askedFirst, askedAgain, firstFailed, listedAgain]).get("p")).toMatchObject({
      models: [{ id: "new" }],
      asking: false,
    });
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
