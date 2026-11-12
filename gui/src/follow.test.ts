import { describe, expect, test } from "bun:test";
import { isAtEnd } from "./follow.ts";

describe("isAtEnd", () => {
  test("is true when the last line is in view", () => {
    expect(isAtEnd({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 })).toBe(true);
  });

  test("is true within a line of the end, where browsers round", () => {
    expect(isAtEnd({ scrollHeight: 1000, clientHeight: 400, scrollTop: 580 })).toBe(true);
  });

  test("is false once the reader has scrolled up", () => {
    expect(isAtEnd({ scrollHeight: 1000, clientHeight: 400, scrollTop: 500 })).toBe(false);
  });

  test("is true when everything fits and nothing scrolls", () => {
    expect(isAtEnd({ scrollHeight: 300, clientHeight: 400, scrollTop: 0 })).toBe(true);
  });
});
