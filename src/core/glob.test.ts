import { describe, expect, test } from "bun:test";
import { globToRegExp } from "./glob.ts";

describe("globToRegExp", () => {
  test.each([
    ["*.md", "a.md", true],
    ["*.md", "b/z.md", false],
    ["**/*.ts", "main.ts", true],
    ["**/*.ts", "src/core/tool.ts", true],
    ["src/**", "src/core/tool.ts", true],
    ["src/*", "src/core", true],
    ["src/*", "src/core/tool.ts", false],
    ["?.md", "a.md", true],
    ["?.md", "ab.md", false],
    ["**/*.{ts,tsx}", "gui/src/app.tsx", true],
    ["**/*.{ts,tsx}", "gui/src/app.css", false],
    ["a.md", "aXmd", false],
    ["(x)+[y].md", "(x)+[y].md", true],
  ])("%p against %p is %p", (glob, path, matches) => {
    expect(globToRegExp(glob).test(path)).toBe(matches);
  });

  test("refuses a { that is not closed", () => {
    expect(() => globToRegExp("*.{ts")).toThrow('The glob "*.{ts" opens a { it does not close.');
  });
});
