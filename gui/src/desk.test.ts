import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import { conversation } from "../../test/fixtures/conversation.ts";
import {
  applyDeskEvent,
  type Desk,
  type DeskView,
  deskOf,
  EMPTY_DESK_VIEW,
  tileShape,
} from "./desk.ts";

function view(events: readonly AgentEvent[]): DeskView {
  return events.reduce(applyDeskEvent, EMPTY_DESK_VIEW);
}
function desk(events: readonly AgentEvent[]): Desk {
  const made = deskOf(view(events));
  if (made === undefined) throw new Error("There is no desk yet");
  return made;
}
/** The ids on the desk, by the pile they lie in. */
const pilesOf = ({ piles }: Desk): Record<string, number[]> =>
  Object.fromEntries(piles.map(({ kind, items }) => [kind, items.map(({ id }) => id)]));
const offReasons = ({ off }: Desk): Record<number, string> =>
  Object.fromEntries(off.map(({ id, reason }) => [id, reason]));

describe("deskOf", () => {
  test("has no desk before a model was asked, since there is no policy to apply", () => {
    expect(deskOf(EMPTY_DESK_VIEW)).toBeUndefined();
  });

  test("sorts what the next request will hold into piles by kind, each oldest first", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");

    const made = desk(c.events);

    expect(pilesOf(made)).toEqual({
      you: [one.prompt, two.prompt],
      reasoning: [one.thinking, two.thinking],
      reply: [one.text, two.text],
    });
    expect(made.piles.map(({ kind }) => kind)).toEqual(["you", "reasoning", "reply"]);
    expect(made.off).toEqual([]);
    expect(made.items).toBe(6);
  });

  test("holds exactly what the agent's own selection would send", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.turn("again");
    c.remove(one.text);

    const onDesk = Object.values(pilesOf(desk(c.events))).flat();

    expect(onDesk.toSorted((a, b) => a - b)).toEqual([...c.next().sent]);
  });

  test("adds up the text of each pile, and of the desk, and sizes each item by its own", () => {
    const c = conversation();
    c.turn("why?", { thought: "x".repeat(300), answer: "Because." });
    c.turn("again", { thought: "y".repeat(50), answer: "So." });

    const made = desk(c.events);

    expect(made.piles.map(({ kind, characters }) => [kind, characters])).toEqual([
      ["you", 4 + 5],
      ["reasoning", 350],
      ["reply", 8 + 3],
    ]);
    expect(made.characters).toBe(9 + 350 + 11);
    expect(made.piles[1]?.items.map(({ characters }) => characters)).toEqual([300, 50]);
  });

  test("puts what was thrown away off the desk, with the reasoning that went with it", () => {
    const c = conversation();
    const one = c.turn("why?");
    const two = c.turn("again");
    c.remove(one.text);

    const made = desk(c.events);

    expect(offReasons(made)).toEqual({ [one.text]: "removed", [two.thinking]: "unbound" });
    expect(pilesOf(made)).toEqual({
      you: [one.prompt, two.prompt],
      reasoning: [one.thinking],
      reply: [two.text],
    });
    expect(made.items).toBe(4);
  });

  test("has no pile for a kind with nothing on the desk", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.remove(one.thinking);

    const made = desk(c.events);

    expect(made.piles.map(({ kind }) => kind)).toEqual(["you", "reply"]);
    expect(made.off).toMatchObject([{ id: one.thinking, kind: "reasoning", reason: "removed" }]);
  });

  test("puts the blocks of a reply that failed off the desk, with the reply's reason", () => {
    const c = conversation();
    const failed = c.failedTurn("why?");

    const made = desk(c.events);

    expect(pilesOf(made)).toEqual({ you: [failed.prompt] });
    expect(made.off).toMatchObject([{ id: failed.text, kind: "reply", reason: "failed" }]);
  });

  test("puts an item back on the desk when it is restored, and the reasoning that went with it", () => {
    const c = conversation();
    const one = c.turn("why?");
    c.remove(one.prompt);
    expect(offReasons(desk(c.events))).toEqual({
      [one.prompt]: "removed",
      [one.thinking]: "unbound",
    });

    c.restore(one.prompt);

    expect(desk(c.events).off).toEqual([]);
  });
});

describe("applyDeskEvent", () => {
  test("takes the provider's policy from the newest model call", () => {
    const c = conversation("free");
    c.turn("why?");

    expect(view(c.events).reasoning).toBe("free");
  });

  test("returns the view it was given for an event that says nothing new", () => {
    const c = conversation();
    c.turn("why?");
    const before = view(c.events);
    const chunk: AgentEvent = { kind: "wire_response_chunk", text: "x", id: 99, time: 0 };

    expect(applyDeskEvent(before, chunk)).toBe(before);
  });
});

describe("tileShape", () => {
  test("makes a tile wider and taller the more text its item holds", () => {
    const [small, middle, large] = [14, 216, 1200].map(tileShape) as [
      ReturnType<typeof tileShape>,
      ReturnType<typeof tileShape>,
      ReturnType<typeof tileShape>,
    ];

    expect(small).toEqual({ basis: 146, lines: 2, fills: false });
    expect(middle.basis).toBeGreaterThan(small.basis);
    expect(large.basis).toBeGreaterThan(middle.basis);
    expect(large.lines).toBeGreaterThan(middle.lines);
  });

  test("stops growing at a limit, so one very long item does not cover the desk", () => {
    expect(tileShape(2500)).toEqual({ basis: 640, lines: 10, fills: true });
    expect(tileShape(9985)).toEqual(tileShape(2500));
  });

  test("gives an item with no text the smallest tile", () => {
    expect(tileShape(0)).toEqual({ basis: 140, lines: 2, fills: false });
  });
});
