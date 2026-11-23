import { describe, expect, test } from "bun:test";
import { sendsPrompt, takesSuggestion } from "./prompt-keys.ts";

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

describe("takesSuggestion", () => {
  const tab = { key: "Tab", shiftKey: false, isComposing: false };

  test("Tab in an empty box takes the suggestion", () => {
    expect(takesSuggestion(tab, "", "Run the tests")).toBe(true);
  });

  test("Tab moves on as usual when the box holds text, or there is no suggestion", () => {
    expect(takesSuggestion(tab, "my own words", "Run the tests")).toBe(false);
    expect(takesSuggestion(tab, "", undefined)).toBe(false);
  });

  test("Shift+Tab, composing, and other keys never take it", () => {
    expect(takesSuggestion({ ...tab, shiftKey: true }, "", "Run the tests")).toBe(false);
    expect(takesSuggestion({ ...tab, isComposing: true }, "", "Run the tests")).toBe(false);
    expect(takesSuggestion({ ...tab, key: "Enter" }, "", "Run the tests")).toBe(false);
  });
});
