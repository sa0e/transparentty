import { describe, expect, test } from "bun:test";
import type { Preferences } from "./layout.ts";
import {
  CLOSED_RAIL,
  SHARED,
  SHEET_WIDTH,
  savedRail,
  saveRail,
  sharedOn,
  toggled,
  widthWithin,
} from "./rail.ts";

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

describe("the rail", () => {
  test("opens a panel's sheet, opens another in its place, and closes the one open, keeping the width", () => {
    const rules = toggled({ width: 500 }, "rules");

    expect(rules).toEqual({ open: "rules", width: 500 });
    expect(toggled(rules, "tools")).toEqual({ open: "tools", width: 500 });
    expect(toggled(rules, "rules")).toEqual({ width: 500 });
    expect(toggled(rules, "settings")).toEqual({ open: "settings", width: 500 });
  });

  test("keeps a width within the sheet's limits, in whole pixels", () => {
    expect(widthWithin(100)).toBe(SHEET_WIDTH.least);
    expect(widthWithin(5000)).toBe(SHEET_WIDTH.most);
    expect(widthWithin(401.6)).toBe(402);
    expect(widthWithin(Number.NaN)).toBe(SHEET_WIDTH.first);
  });

  test("is saved and read back, and starts closed from nothing, damage or storage that fails", () => {
    const kept = preferences();
    saveRail(kept, { open: "prompts", width: 520 });

    expect(savedRail(kept)).toEqual({ open: "prompts", width: 520 });
    const settings = preferences({ "transparentty.rail.1": '{"open":"settings","width":400}' });
    expect(savedRail(settings)).toEqual({ open: "settings", width: 400 });
    expect(savedRail(preferences())).toEqual(CLOSED_RAIL);
    expect(savedRail(preferences({ "transparentty.rail.1": "{not json" }))).toEqual(CLOSED_RAIL);
    expect(
      savedRail(preferences({ "transparentty.rail.1": '{"open":"agents","width":9000}' })),
    ).toEqual({
      width: SHEET_WIDTH.most,
    });
    expect(savedRail(BROKEN)).toEqual(CLOSED_RAIL);
    expect(() => saveRail(BROKEN, CLOSED_RAIL)).not.toThrow();
  });
});

describe("sharedOn (ADR-0053)", () => {
  test("lists every shared panel on the Code side, and none a chat cannot use on the Chat side", () => {
    expect(sharedOn(false)).toBe(SHARED);
    expect(sharedOn(true).map(({ id }) => id)).toEqual(["profiles", "prompts"]);
  });
});
