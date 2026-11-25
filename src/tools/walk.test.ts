import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LINKS, linkTest } from "../../test/fixtures/system.ts";
import { belowStart, type Entry, walk } from "./walk.ts";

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
  // Only the tests that need the link are skipped where the system makes none.
  if (LINKS) await symlink(join(base, "src"), join(base, "loop"));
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
  linkTest(
    "goes depth first in the order of names, skipping .git and node_modules, and lists a link without entering it",
    async () => {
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
    },
  );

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

describe("belowStart", () => {
  test("names a path the walk found from its start, with / whatever the system", () => {
    expect(belowStart("src", "src/core/tool.ts")).toBe("core/tool.ts");
    expect(belowStart(".", "src/main.ts")).toBe("src/main.ts");
  });
});
