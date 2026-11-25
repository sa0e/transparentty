import { describe, expect, test } from "bun:test";
import { MAX_NAME } from "../../src/core/command.ts";
import { nameKey, renameTo } from "./name-edit.ts";

describe("the box a name is edited in", () => {
  test("keeps the name on Enter and gives it up on Escape, but not while a word is being composed", () => {
    expect(nameKey("Enter", false)).toBe("keep");
    expect(nameKey("Escape", false)).toBe("cancel");
    expect(nameKey("Enter", true)).toBeUndefined();
    expect(nameKey("a", false)).toBeUndefined();
  });

  test("sends the name as the harness keeps it, the empty one to take it away, and nothing that changes nothing", () => {
    expect(renameTo("  Code \t review ", undefined, "reader")).toBe("Code review");
    expect(renameTo("reader", undefined, "reader")).toBeUndefined();
    expect(renameTo("Notes ", "Notes", "Notes")).toBeUndefined();
    expect(renameTo(" ", "Notes", "Notes")).toBe("");
    expect(renameTo("", undefined, "reader")).toBeUndefined();
  });

  test("sends a name that is too long as typed, for the harness to refuse and say why", () => {
    const long = "x".repeat(MAX_NAME + 1);

    expect(renameTo(long, undefined, "reader")).toBe(long);
  });
});
