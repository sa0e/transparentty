import { describe, expect, test } from "bun:test";
import { turnsSpan } from "./summary.ts";

describe("turnsSpan", () => {
  // Two turns, the first with a tool round, then a third prompt not yet answered.
  const messages = [
    { id: 1, role: "user" },
    { id: 2, role: "assistant" },
    { id: 3, role: "tool" },
    { id: 4, role: "assistant" },
    { id: 5, role: "user" },
    { id: 6, role: "assistant" },
    { id: 7, role: "user" },
  ];

  test("runs from a prompt up to the next prompt after the last turn's", () => {
    expect(turnsSpan(messages, 1, 1)).toEqual({ start: 0, end: 4 });
    expect(turnsSpan(messages, 1, 5)).toEqual({ start: 0, end: 6 });
    expect(turnsSpan(messages, 7, 7)).toEqual({ start: 6, end: 7 });
  });

  test("has no span for an item that is not a prompt, or turns given the wrong way round", () => {
    expect(turnsSpan(messages, 2, 5)).toBeUndefined();
    expect(turnsSpan(messages, 5, 1)).toBeUndefined();
    expect(turnsSpan(messages, 9, 9)).toBeUndefined();
  });
});
