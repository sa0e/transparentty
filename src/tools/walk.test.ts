import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Entry, globToRegExp, walk } from "./walk.ts";

let base: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-walk-")));
  for (const folder of ["src/core", ".git/objects", "node_modules/x", "b"]) {
    await mkdir(join(base, folder), { recursive: true });
  }
  for (const file of [
    "src/core/tool.ts",
    "src/main.ts",
    ".git/HEAD",
    "node_modules/x/i.js",
    "b/z.md",
    "a.md",
  ]) {
    await writeFile(join(base, file), "x\n");
  }
  await symlink(join(base, "src"), join(base, "loop"));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

async function all(start = "."): Promise<Entry[]> {
  const entries: Entry[] = [];
  for await (const entry of walk(base, start)) entries.push(entry);
  return entries;
}

describe("walk", () => {
  test("goes depth first in the order of names, skipping .git and node_modules, and lists a link without entering it", async () => {
    expect((await all()).map(({ path, kind }) => `${path} ${kind}`)).toEqual([
      "a.md file",
      "b folder",
      "b/z.md file",
      "loop link",
      "src folder",
      "src/core folder",
      "src/core/tool.ts file",
      "src/main.ts file",
    ]);
  });

  test("starts in a folder below, with paths still relative to the root", async () => {
    expect((await all("src")).map(({ path }) => path)).toEqual([
      "src/core",
      "src/core/tool.ts",
      "src/main.ts",
    ]);
  });

  test("passes over a folder it cannot read, and stops when asked", async () => {
    expect(await all("missing")).toEqual([]);
    const stop = new AbortController();
    stop.abort();
    await expect(walk(base, ".", stop.signal).next()).rejects.toThrow();
  });
});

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
