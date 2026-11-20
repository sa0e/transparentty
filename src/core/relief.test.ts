import { describe, expect, test } from "bun:test";
import {
  ceilingOf,
  charactersOf,
  fittedOutput,
  LEAST_OUTPUT,
  reckonRequest,
  tokensOf,
  withAfter,
} from "./relief.ts";

describe("ceilingOf", () => {
  test("keeps opencode's room free, but never more than half a small window (ADR-0044)", () => {
    expect([8448, 65_536, 200_000, 1_000_000].map(ceilingOf)).toEqual([
      4224, 49_536, 170_000, 850_000,
    ]);
  });
});

describe("fittedOutput", () => {
  test("asks for the limit or the room left, whichever is less, and never too little", () => {
    expect(fittedOutput(16_000, 8448, 3000)).toBe(5448);
    expect(fittedOutput(128_000, 1_000_000, 850_000)).toBe(128_000);
    expect(fittedOutput(16_000, 8448, 8000)).toBe(LEAST_OUTPUT);
    expect(fittedOutput(16_000, undefined, 3000)).toBe(16_000);
  });
});

describe("reckoning", () => {
  test("counts a block's text, or a call's name and input, at three characters a token, rounded up", () => {
    expect(charactersOf({ type: "text", text: "abcd" })).toBe(4);
    expect(charactersOf({ type: "tool_call", name: "clock", input: "{}" })).toBe(7);
    expect(tokensOf(7)).toBe(3);
    const offer = { name: "t", description: "d", inputSchema: {} };
    const whole = "abc".length + JSON.stringify(offer).length + "abcdef".length;
    expect(
      reckonRequest(
        ["abc"],
        [offer],
        [{ role: "user", blocks: [{ type: "text", text: "abcdef" }] }],
      ),
    ).toBe(tokensOf(whole));
  });
});

describe("withAfter", () => {
  test("adds a text at the end of the last message, the others as they were", () => {
    const messages = [
      { role: "user" as const, blocks: [{ type: "text" as const, text: "Go" }] },
      {
        role: "tool" as const,
        blocks: [{ type: "tool_result" as const, callId: "c", text: "noon", failed: false }],
      },
    ];
    const added = withAfter(messages, "Summarize.");
    expect(added[0]).toBe(messages[0]);
    expect(added[1]?.blocks.at(-1)).toEqual({ type: "text", text: "Summarize." });
    expect(messages[1]?.blocks).toHaveLength(1);
  });
});
