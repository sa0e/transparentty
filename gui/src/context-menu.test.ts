import { describe, expect, test } from "bun:test";
import { itemAfterKey, menuOrigin, menuPlace, nextItem, underButton } from "./context-menu.ts";

const TAB = { left: 100, top: 10, right: 260, bottom: 50 };
const ROOM = { width: 800, height: 600 };
const SIZE = { width: 200, height: 90 };

describe("menuOrigin", () => {
  test("opens at the pointer when a right-click put it on the element", () => {
    expect(menuOrigin({ x: 150, y: 30 }, TAB)).toEqual({ x: 150, y: 30 });
  });

  test("opens under the element's left edge when the keyboard asked, the pointer elsewhere", () => {
    expect(menuOrigin({ x: 0, y: 0 }, TAB)).toEqual({ x: 100, y: 50 });
  });
});

describe("underButton", () => {
  test("starts a button's menu under it, at the edge it lines up with", () => {
    expect(underButton(TAB, "left")).toEqual({ x: 100, y: 50 });
    expect(underButton(TAB, "right")).toEqual({ x: 260, y: 50 });
  });
});

describe("menuPlace", () => {
  test("puts the menu's corner at the point when it fits", () => {
    expect(menuPlace({ x: 150, y: 30 }, SIZE, ROOM)).toEqual({ left: 150, top: 30 });
  });

  test("opens to the left near the right edge, and upwards near the bottom", () => {
    expect(menuPlace({ x: 700, y: 30 }, SIZE, ROOM)).toEqual({ left: 500, top: 30 });
    expect(menuPlace({ x: 150, y: 560 }, SIZE, ROOM)).toEqual({ left: 150, top: 470 });
  });

  test("never goes off the window's top or left, even in a window smaller than the menu", () => {
    expect(menuPlace({ x: 100, y: 50 }, SIZE, { width: 150, height: 80 })).toEqual({
      left: 4,
      top: 4,
    });
  });
});

describe("nextItem", () => {
  const items = [{}, { unavailable: "no file yet" }, {}, {}];

  test("moves down and up one item, going round at either end", () => {
    expect(nextItem(items, 2, 1)).toBe(3);
    expect(nextItem(items, 3, 1)).toBe(0);
    expect(nextItem(items, 0, -1)).toBe(3);
  });

  test("passes over an item that cannot be chosen", () => {
    expect(nextItem(items, 0, 1)).toBe(2);
    expect(nextItem(items, 2, -1)).toBe(0);
  });

  test("gives the first and the last that can be chosen, for Home and End", () => {
    expect(nextItem(items, -1, 1)).toBe(0);
    expect(nextItem(items, items.length, -1)).toBe(3);
    expect(nextItem([{ unavailable: "x" }, {}], -1, 1)).toBe(1);
  });

  test("stays put when nothing else can be chosen", () => {
    expect(nextItem([{ unavailable: "no file yet" }], -1, 1)).toBe(-1);
    expect(nextItem([{}], 0, 1)).toBe(0);
  });
});

describe("itemAfterKey", () => {
  const items = [{}, { unavailable: "no file yet" }, {}];

  test("the arrows move by one, Home and End go to the ends", () => {
    expect(itemAfterKey("ArrowDown", items, 0)).toBe(2);
    expect(itemAfterKey("ArrowUp", items, 0)).toBe(2);
    expect(itemAfterKey("Home", items, 2)).toBe(0);
    expect(itemAfterKey("End", items, 0)).toBe(2);
  });

  test("any other key moves nothing, so the browser keeps it", () => {
    expect(itemAfterKey("Enter", items, 0)).toBeUndefined();
    expect(itemAfterKey("a", items, 0)).toBeUndefined();
  });
});
