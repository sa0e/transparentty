import { describe, expect, test } from "bun:test";
import { desktopOf } from "./desktop.ts";

describe("desktopOf", () => {
  const bridge = {
    minimize: () => {},
    toggleMaximize: () => {},
    close: () => {},
    chooseFolder: async () => undefined,
    onMaximized: () => () => {},
  };

  test("finds the shell's bridge in the desktop window", () => {
    expect(desktopOf({ desktop: bridge })).toBe(bridge);
  });

  test("finds none in a browser tab, or in anything that is not the whole bridge", () => {
    expect(desktopOf({})).toBeUndefined();
    expect(desktopOf({ desktop: "yes" })).toBeUndefined();
    expect(desktopOf({ desktop: { ...bridge, close: "no" } })).toBeUndefined();
  });
});
