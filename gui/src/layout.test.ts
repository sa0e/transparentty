import { describe, expect, test } from "bun:test";
import { forgetLayout, PANELS, type Preferences, savedLayout, saveLayout } from "./layout.ts";

function preferences(
  initial: Record<string, string> = {},
): Preferences & { held: Map<string, string> } {
  const held = new Map(Object.entries(initial));
  return {
    held,
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
  };
}

const BROKEN: Preferences = {
  getItem: () => {
    throw new Error("storage is switched off");
  },
  setItem: () => {
    throw new Error("storage is full");
  },
  removeItem: () => {
    throw new Error("storage is switched off");
  },
};

describe("the saved layout", () => {
  test("comes back as it was saved", () => {
    const store = preferences();
    const layout = { grid: { root: { size: 640 } }, panels: { inspector: {} } };

    saveLayout(store, layout);

    expect(savedLayout(store)).toEqual(layout);
  });

  test("is absent before anything was saved", () => {
    expect(savedLayout(preferences())).toBeUndefined();
  });

  test("is absent after it was forgotten", () => {
    const store = preferences();
    saveLayout(store, { grid: {} });

    forgetLayout(store);

    expect(savedLayout(store)).toBeUndefined();
    expect(store.held.size).toBe(0);
  });

  test("is absent when what was stored is not JSON", () => {
    const store = preferences();
    saveLayout(store, {});
    for (const key of store.held.keys()) store.held.set(key, "{ damaged");

    expect(savedLayout(store)).toBeUndefined();
  });

  test("does without storage that fails", () => {
    expect(savedLayout(BROKEN)).toBeUndefined();
    expect(() => saveLayout(BROKEN, {})).not.toThrow();
    expect(() => forgetLayout(BROKEN)).not.toThrow();
  });
});

describe("PANELS", () => {
  test("opens every panel beside one that is opened before it", () => {
    const opened: string[] = [];
    for (const panel of PANELS) {
      if (panel.opensAt !== undefined) expect(opened).toContain(panel.opensAt.beside);
      opened.push(panel.id);
    }
    expect(new Set(opened).size).toBe(PANELS.length);
  });
});
