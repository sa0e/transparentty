import { describe, expect, test } from "bun:test";
import { headOf, tailOf } from "./cut.ts";

// "🎉" is two units, a surrogate pair.
const text = "ab🎉cd";

describe("headOf", () => {
  test("cuts at the length asked, or one unit sooner rather than inside a character", () => {
    expect(headOf(text, 2)).toBe("ab");
    expect(headOf(text, 3)).toBe("ab");
    expect(headOf(text, 4)).toBe("ab🎉");
    expect(headOf(text, 99)).toBe(text);
    expect(headOf(text, 0)).toBe("");
  });
});

describe("tailOf", () => {
  test("keeps the length asked from the end, or one unit less rather than half a character", () => {
    expect(tailOf(text, 2)).toBe("cd");
    expect(tailOf(text, 3)).toBe("cd");
    expect(tailOf(text, 4)).toBe("🎉cd");
    expect(tailOf(text, 99)).toBe(text);
    expect(tailOf(text, 0)).toBe("");
  });
});
