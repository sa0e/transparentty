import { describe, expect, test } from "bun:test";
import type { EventId } from "../../src/core/agent-event.ts";
import { EMPTY_HISTORY, type History, type Message } from "../../src/core/history.ts";
import type { PlanItem } from "../../src/core/plan.ts";
import { finished, plansOf, stripPlan } from "./plan.ts";

type Ended = "done" | "failed" | "denied";

/** A reply asking for `update_plan` with these items, as call `id`, and the result that answers it. */
function planCall(id: EventId, items: unknown, ended: Ended = "done"): Message[] {
  const input = JSON.stringify({ items });
  return [
    {
      role: "assistant",
      id,
      blocks: [{ id, type: "tool_call", callId: `c${id}`, name: "update_plan", input }],
      outcome: { status: "arriving" },
    },
    {
      role: "tool",
      id: id + 1,
      call: id,
      blocks: [
        {
          id: id + 1,
          type: "tool_result",
          answers: id,
          callId: `c${id}`,
          name: "update_plan",
          text: "",
          failed: ended !== "done",
          ended,
        },
      ],
    },
  ];
}

function lineOf(...messages: Message[][]): History {
  return { ...EMPTY_HISTORY, messages: messages.flat() };
}

const FIRST: PlanItem[] = [
  { text: "Read index.html", state: "in_progress" },
  { text: "Fix card dragging", state: "pending" },
  { text: "Add a deal button", state: "pending" },
];

describe("plansOf", () => {
  test("has no plan before the first call", () => {
    expect(plansOf(lineOf())).toEqual({ calls: new Map() });
  });

  test("takes the newest call that was done, and gives the first its whole plan", () => {
    const plans = plansOf(lineOf(planCall(10, FIRST)));
    expect(plans.newest).toEqual({ call: 10, items: FIRST, prompted: false });
    expect(plans.calls.get(10)).toMatchObject({ items: FIRST, first: true });
  });

  test("gives a later call each item it added, moved to another state or left out", () => {
    const second: PlanItem[] = [
      { text: "Read index.html", state: "done" },
      { text: "Fix card dragging", state: "in_progress" },
      { text: "Check the script", state: "pending" },
    ];
    const plans = plansOf(lineOf(planCall(10, FIRST), planCall(20, second)));
    expect(plans.newest).toEqual({ call: 20, items: second, prompted: false });
    expect(plans.calls.get(20)).toEqual({
      items: second,
      first: false,
      changes: [
        { text: "Read index.html", state: "done", added: false },
        { text: "Fix card dragging", state: "in_progress", added: false },
        { text: "Check the script", state: "pending", added: true },
        { text: "Add a deal button", state: "removed", added: false },
      ],
    });
  });

  test("lets a refused or denied call change nothing", () => {
    const later = [{ text: "Something else", state: "pending" }];
    const plans = plansOf(
      lineOf(planCall(10, FIRST), planCall(20, later, "failed"), planCall(30, later, "denied")),
    );
    expect(plans.newest?.call).toBe(10);
    expect([...plans.calls.keys()]).toEqual([10]);
  });

  test("skips an input it cannot read as a plan", () => {
    const plans = plansOf(lineOf(planCall(10, [{ text: "x", state: "started" }])));
    expect(plans.newest).toBeUndefined();
  });

  test("keeps an empty plan as the newest, which clears the strip", () => {
    const plans = plansOf(lineOf(planCall(10, FIRST), planCall(20, [])));
    expect(plans.newest).toEqual({ call: 20, items: [], prompted: false });
    expect(stripPlan(plans)).toBeUndefined();
  });
});

describe("stripPlan", () => {
  const DONE: PlanItem[] = FIRST.map(({ text }) => ({ text, state: "done" }));
  const said = (id: EventId, source: "client" | "harness" = "client"): Message[] => [
    { role: "user", id, blocks: [{ id, type: "text", text: "Next" }], source },
  ];

  test("keeps a finished plan until the user's next prompt, then shows nothing until the model sends a plan again", () => {
    expect(stripPlan(plansOf(lineOf(planCall(10, DONE))))).toEqual(DONE);
    const prompted = plansOf(lineOf(planCall(10, DONE), said(30)));
    expect(prompted.newest?.prompted).toBe(true);
    expect(stripPlan(prompted)).toBeUndefined();
    // A message the harness added is not the user's turn.
    expect(stripPlan(plansOf(lineOf(planCall(10, DONE), said(30, "harness"))))).toEqual(DONE);
    // The model's next plan, even a finished one, brings the strip back.
    expect(stripPlan(plansOf(lineOf(planCall(10, DONE), said(30), planCall(40, DONE))))).toEqual(
      DONE,
    );
  });

  test("keeps an unfinished plan through the user's prompts", () => {
    expect(stripPlan(plansOf(lineOf(planCall(10, FIRST), said(30))))).toEqual(FIRST);
    expect(stripPlan(plansOf(lineOf()))).toBeUndefined();
  });
});

describe("finished", () => {
  test("is true once every item is done or dropped", () => {
    expect(finished(FIRST)).toBe(false);
    expect(
      finished([
        { text: "a", state: "done" },
        { text: "b", state: "dropped" },
      ]),
    ).toBe(true);
  });
});
