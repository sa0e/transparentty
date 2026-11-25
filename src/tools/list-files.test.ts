import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LINKS, linkTest, posixTest } from "../../test/fixtures/system.ts";
import { NOTHING_SEEN, type RunContext, type Tool } from "../core/tool.ts";
import { openFolder } from "./folder.ts";
import { createListFiles, listing, MAX_PATHS } from "./list-files.ts";

let base: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-list-")));
  await mkdir(join(base, "src", "core"), { recursive: true });
  await mkdir(join(base, "node_modules", "x"), { recursive: true });
  for (const file of ["src/core/tool.ts", "src/core/turn.ts", "src/main.ts", ".env", "README.md"]) {
    await writeFile(join(base, file), "x\n");
  }
  await writeFile(join(base, "node_modules", "x", "i.ts"), "x\n");
  // Only the tests that need the link are skipped where the system makes none.
  if (LINKS) await symlink(join(base, "src"), join(base, "code"));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

async function list(
  input: unknown,
  context: RunContext = NOTHING_SEEN,
): Promise<{ text: string; failed: boolean }> {
  const tool: Tool = createListFiles(await openFolder(base), 30_000);
  return tool.run(input, new AbortController().signal, context);
}

describe("list_files", () => {
  const hiding = { ...NOTHING_SEEN, hiding: [{ rule: "no-core", path: "src/core" }] };

  test("leaves out what a deny rule covers, counted by its rule", async () => {
    expect((await list({ pattern: "**/*.ts" }, hiding)).text).toBe(
      [
        "src/main.ts",
        '1 path matches "**/*.ts".',
        "2 paths that match are left out by rule no-core.",
      ].join("\n"),
    );
    expect((await list({ pattern: "*", path: "src/core" }, hiding)).text).toBe(
      "2 paths that match are left out by rule no-core.",
    );
  });

  linkTest("leaves out what a deny rule covers through a link too", async () => {
    // `code` leads to `src`, so its `core` is the rule's.
    expect((await list({ pattern: "*", path: "code" }, hiding)).text).toBe(
      [
        "code/main.ts",
        '1 path matches "*".',
        "1 path that matches is left out by rule no-core.",
      ].join("\n"),
    );
  });

  linkTest("lists what a glob picks, sorted, a folder ending in / and a link marked", async () => {
    expect((await list({ pattern: "*" })).text).toBe(
      [".env", "README.md", "code (a link)", "src/", '4 paths match "*".'].join("\n"),
    );
  });

  test("goes across folders with **, never into node_modules, and keeps paths relative to the folder", async () => {
    expect((await list({ pattern: "**/*.ts" })).text).toBe(
      ["src/core/tool.ts", "src/core/turn.ts", "src/main.ts", '3 paths match "**/*.ts".'].join(
        "\n",
      ),
    );
    expect((await list({ pattern: "*", path: "src/core" })).text).toBe(
      ["src/core/tool.ts", "src/core/turn.ts", '2 paths match "*".'].join("\n"),
    );
  });

  test("says when nothing matches, and refuses a file, a path outside and a broken glob", async () => {
    expect(await list({ pattern: "*.py" })).toEqual({
      text: 'No path matches "*.py".',
      failed: false,
    });
    expect(await list({ pattern: "*", path: "src/main.ts" })).toEqual({
      text: "src/main.ts is a file; list_files lists a folder. Read it with read_file.",
      failed: true,
    });
    expect(await list({ pattern: "*", path: ".." })).toMatchObject({ failed: true });
    expect(await list({ pattern: "*.{ts" })).toEqual({
      text: 'The glob "*.{ts" opens a { it does not close.',
      failed: true,
    });
  });
});

describe("listing", () => {
  test(`gives at most ${MAX_PATHS} paths, and counts them all`, () => {
    const found = Array.from({ length: MAX_PATHS + 5 }, (_, n) => `f${n}.txt`);

    const { text } = listing(found, "*", 1_000_000);

    expect(text.split("\n")).toHaveLength(MAX_PATHS + 1);
    expect(text).toEndWith(
      '1,005 paths match "*". Only the first 1,000 are listed; narrow the pattern or the path.',
    );
  });

  test("stops under the cap of characters", () => {
    const found = Array.from({ length: 100 }, (_, n) => `${"x".repeat(40)}${n}.txt`);

    const { text } = listing(found, "*", 1_000);

    expect(text.length).toBeLessThanOrEqual(1_000);
    expect(text).toContain("100 paths match");
  });
});

describe("a named pipe as the path", () => {
  posixTest(
    "is refused, and the model is not sent to read_file, which refuses it too",
    async () => {
      execFileSync("mkfifo", [join(base, "pipe")]);

      expect(await list({ pattern: "*", path: "pipe" })).toEqual({
        text: "pipe is not a regular file; list_files lists a folder.",
        failed: true,
      });
    },
  );
});
