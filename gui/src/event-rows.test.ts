import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { applyRowEvent, eventById, isPiece, NO_ROWS, rowId, rowsOf } from "./event-rows.ts";

/** Gives each body the id of its position, counted from 1, and a time of 100 per id. */
function events(...bodies: EventBody[]): AgentEvent[] {
  return bodies.map(
    (body, index) => ({ ...body, id: index + 1, time: (index + 1) * 100 }) as AgentEvent,
  );
}

const THINKING: EventBody = {
  kind: "reply",
  event: { type: "thinking_delta", index: 0, text: "h" },
};
const CHUNK: EventBody = { kind: "wire_response_chunk", text: "data: {}\n\n" };
const STOP: EventBody = { kind: "reply", event: { type: "block_stop", index: 0 } };
const PROMPT: EventBody = { kind: "prompt_submitted", text: "hi", source: "client" };

describe("the Events panel's rows", () => {
  test("knows a piece: a reply's delta, a response's chunk, a command's output", () => {
    const [thinking, chunk, stop, prompt] = events(THINKING, CHUNK, STOP, PROMPT);
    const output = { id: 9, time: 0, kind: "tool_run_output", stream: "stdout", text: "x" };

    expect([thinking, chunk, stop, prompt].map((event) => isPiece(event as AgentEvent))).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(isPiece(output as AgentEvent)).toBe(true);
  });

  test("folds a run of pieces into one row that counts each kind, and ends it at the next event", () => {
    const rows = events(PROMPT, THINKING, CHUNK, THINKING, CHUNK, STOP).reduce(
      applyRowEvent,
      NO_ROWS,
    );

    expect(rowsOf(rows)).toEqual([
      { kind: "event", id: 1 },
      {
        kind: "pieces",
        first: 2,
        last: 5,
        firstTime: 200,
        lastTime: 500,
        count: 4,
        kinds: { "reply · thinking_delta": 2, wire_response_chunk: 2 },
      },
      { kind: "event", id: 6 },
    ]);
    expect(rows.lastId).toBe(6);
  });

  test("keeps a run open while pieces arrive, and the rows before it as the very same objects", () => {
    const before = events(PROMPT, THINKING).reduce(applyRowEvent, NO_ROWS);
    const after = applyRowEvent(before, { id: 3, time: 300, ...CHUNK } as AgentEvent);

    expect(after.closed).toBe(before.closed);
    expect(after.open).toMatchObject({ first: 2, last: 3, count: 2 });
    expect(rowsOf(after).map(rowId)).toEqual([1, 2]);
  });

  test("makes two runs of pieces an event apart two rows", () => {
    const rows = events(THINKING, CHUNK, STOP, THINKING, CHUNK).reduce(applyRowEvent, NO_ROWS);

    expect(rowsOf(rows).map((row) => row.kind)).toEqual(["pieces", "event", "pieces"]);
  });

  test("leaves a piece standing alone as a row of its own, open or ended", () => {
    const rows = events(PROMPT, CHUNK, STOP, CHUNK).reduce(applyRowEvent, NO_ROWS);

    expect(rowsOf(rows)).toEqual([1, 2, 3, 4].map((id) => ({ kind: "event", id })));
  });

  test("finds an event by its id where the id says, and looks for it when it is elsewhere", () => {
    const held = events(PROMPT, STOP, PROMPT);

    expect(eventById(held, 2)).toBe(held[1]);
    expect(eventById(held.slice(1), 3)).toBe(held[2]);
    expect(eventById(held, 7)).toBeUndefined();
    expect(eventById(held, undefined)).toBeUndefined();
  });
});
