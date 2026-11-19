import { describe, expect, test } from "bun:test";
import { runToolCall } from "../core/tool.ts";
import { createUpdatePlan, planLine } from "./update-plan.ts";

const going = new AbortController().signal;

async function call(value: unknown) {
  return runToolCall(
    [createUpdatePlan()],
    { name: "update_plan", parsed: { ok: true, value } },
    going,
  );
}

describe("planLine", () => {
  test("counts the plan's items by state, and names the ones in progress", () => {
    expect(
      planLine([
        { text: "Read index.html", state: "done" },
        { text: "Fix card dragging", state: "in_progress" },
        { text: "Fix the foundation moves", state: "pending" },
        { text: "Syntax-check the script", state: "pending" },
      ]),
    ).toBe(
      'Plan updated: 1 of 4 done, 1 in progress, 2 pending. In progress: "Fix card dragging".',
    );
  });

  test("counts a dropped item, and leaves out a state no item is in", () => {
    expect(
      planLine([
        { text: "a", state: "done" },
        { text: "b", state: "dropped" },
      ]),
    ).toBe("Plan updated: 1 of 2 done, 1 dropped.");
  });

  test("says an empty plan clears it", () => {
    expect(planLine([])).toBe("Plan cleared.");
  });
});

describe("update_plan", () => {
  test("only reads, and answers with the plan's line", async () => {
    expect(createUpdatePlan().readOnly).toBe(true);
    expect(await call({ items: [{ text: "Fix it", state: "in_progress" }] })).toEqual({
      kind: "done",
      text: 'Plan updated: 0 of 1 done, 1 in progress. In progress: "Fix it".',
    });
  });

  test("refuses a state it does not know, and a plan of more than fifty items", async () => {
    expect(await call({ items: [{ text: "x", state: "started" }] })).toMatchObject({
      kind: "failed",
      reason: "input_refused",
    });
    const many = Array.from({ length: 51 }, (_, index) => ({ text: `${index}`, state: "pending" }));
    expect(await call({ items: many })).toMatchObject({ kind: "failed", reason: "input_refused" });
  });
});
