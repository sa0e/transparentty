import { describe, expect, test } from "bun:test";
import { sendsPrompt } from "./prompt-keys.ts";

describe("sendsPrompt", () => {
  test("Enter sends", () => {
    expect(sendsPrompt({ key: "Enter", shiftKey: false, isComposing: false })).toBe(true);
  });

  test("Shift+Enter starts a new line instead", () => {
    expect(sendsPrompt({ key: "Enter", shiftKey: true, isComposing: false })).toBe(false);
  });

  test("Enter that ends an input method's composing does not send", () => {
    expect(sendsPrompt({ key: "Enter", shiftKey: false, isComposing: true })).toBe(false);
  });

  test("no other key sends", () => {
    for (const key of ["a", "Tab", " ", "NumpadEnter", "ArrowDown"]) {
      expect(sendsPrompt({ key, shiftKey: false, isComposing: false })).toBe(false);
    }
  });
});
