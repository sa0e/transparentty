import { describe, expect, test } from "bun:test";
import type { Preferences } from "./layout.ts";
import {
  DEFAULT_LIMITS,
  firstOf,
  newestOf,
  savedLimit,
  savedRecording,
  saveLimit,
  saveRecording,
} from "./panel-prefs.ts";

function preferences(initial: Record<string, string> = {}): Preferences {
  const held = new Map(Object.entries(initial));
  return {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
  };
}

const BROKEN: Preferences = {
  getItem: () => {
    throw new Error("storage is off");
  },
  setItem: () => {
    throw new Error("storage is off");
  },
  removeItem: () => {},
};

describe("a panel's kept choices", () => {
  test("start at each list's default limit, recording", () => {
    const kept = preferences();

    expect(savedLimit(kept, "events")).toBe(DEFAULT_LIMITS.events);
    expect(savedLimit(kept, "inspector")).toBe(50);
    expect(savedRecording(kept, "monitor")).toBe(true);
  });

  test("keep a limit and a switch per panel, each without touching the other", () => {
    const kept = preferences();
    saveLimit(kept, "events", "all");
    saveRecording(kept, "events", false);
    saveLimit(kept, "calls", 100);

    expect(savedLimit(kept, "events")).toBe("all");
    expect(savedRecording(kept, "events")).toBe(false);
    expect(savedLimit(kept, "calls")).toBe(100);
    expect(savedRecording(kept, "calls")).toBe(true);
  });

  test("take a limit the list does not offer, or damaged storage, as the default", () => {
    expect(
      savedLimit(preferences({ "transparentty.panels.1": '{"events":{"limit":7}}' }), "events"),
    ).toBe(1000);
    expect(savedLimit(preferences({ "transparentty.panels.1": "{" }), "events")).toBe(1000);
    expect(savedRecording(preferences({ "transparentty.panels.1": "[1]" }), "events")).toBe(true);
  });

  test("let storage that is switched off go, the page working without it", () => {
    expect(() => saveRecording(BROKEN, "inspector", false)).not.toThrow();
    expect(savedRecording(BROKEN, "inspector")).toBe(true);
    expect(savedLimit(BROKEN, "inspector")).toBe(50);
  });
});

describe("the newest rows of a list", () => {
  test("are its end when kept oldest first, its start when kept newest first, with a count of the rest", () => {
    expect(newestOf([1, 2, 3, 4], 2)).toEqual({ rows: [3, 4], older: 2 });
    expect(firstOf([4, 3, 2, 1], 2)).toEqual({ rows: [4, 3], older: 2 });
  });

  test("are the whole list within the limit, or for All", () => {
    const rows = [1, 2];

    expect(newestOf(rows, 5).rows).toBe(rows);
    expect(newestOf(rows, "all")).toEqual({ rows, older: 0 });
    expect(firstOf(rows, "all")).toEqual({ rows, older: 0 });
  });
});
