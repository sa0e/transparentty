import { describe, expect, test } from "bun:test";
import { type KeyInput, shortcutOf } from "./shortcuts.ts";

const press = (key: string, held: Partial<KeyInput> = {}): KeyInput => ({
  type: "keyDown",
  key,
  control: false,
  shift: false,
  alt: false,
  meta: false,
  ...held,
});

describe("shortcutOf", () => {
  test("knows the keys the window's lost menu held", () => {
    expect(shortcutOf(press("r", { control: true }))).toBe("reload");
    expect(shortcutOf(press("I", { control: true, shift: true }))).toBe("devtools");
    expect(shortcutOf(press("F12"))).toBe("devtools");
    expect(shortcutOf(press("o", { control: true }))).toBe("open-folder");
  });

  test("leaves every other key, and a key let go, to the page", () => {
    expect(shortcutOf(press("r"))).toBeUndefined();
    expect(shortcutOf(press("c", { control: true }))).toBeUndefined();
    expect(shortcutOf(press("r", { control: true, alt: true }))).toBeUndefined();
    expect(shortcutOf(press("R", { control: true, shift: true }))).toBeUndefined();
    expect(shortcutOf({ ...press("r", { control: true }), type: "keyUp" })).toBeUndefined();
  });
});
