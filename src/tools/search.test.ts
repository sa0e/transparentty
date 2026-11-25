/**
 * `search` with its real worker, over real folders in the system's temp
 * directory. The slow cases use the pattern `^(a+)+$`, on which Bun's engine
 * takes about 250 ms for a line of 60 "a"s and a "b".
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LINKS, posixTest } from "../../test/fixtures/system.ts";
import { NOTHING_SEEN, type RunContext, type ToolResult } from "../core/tool.ts";
import { openFolder } from "./folder.ts";
import { createSearch, report } from "./search.ts";

let base: string;
const RUNAWAY = `${"a".repeat(60)}b`;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-search-")));
  await mkdir(join(base, "src", "core"), { recursive: true });
  await writeFile(
    join(base, "src", "core", "tool.ts"),
    'export type A = "not_read_only";\nconst readOnly = true;\n',
  );
  await writeFile(join(base, "src", "main.ts"), "// ReadOnly here too\n");
  await writeFile(join(base, "notes.md"), "readOnly in prose\n");
  await writeFile(join(base, ".env"), "readOnly=secret\n");
  await writeFile(join(base, "logo.png"), new Uint8Array([0xff, 0xfe, 0x00]));
  // Where the system makes no link, the test that a link is never read has none to pass over.
  if (LINKS) await symlink(join(base, "notes.md"), join(base, "also.md"));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

async function search(
  input: unknown,
  limitMs = 10_000,
  signal = new AbortController().signal,
  context: RunContext = NOTHING_SEEN,
): Promise<ToolResult> {
  return createSearch(await openFolder(base), 30_000, limitMs).run(input, signal, context);
}

describe("search", () => {
  test("reads no file a deny rule covers, and counts each by its rule", async () => {
    const going = new AbortController().signal;
    const hiding = { ...NOTHING_SEEN, hiding: [{ rule: "no-src", path: "src/**" }] };
    expect((await search({ pattern: "readOnly" }, 10_000, going, hiding)).text).toBe(
      [
        "notes.md:1: readOnly in prose",
        "1 match in 1 file, of 1 file searched, 1 file passed over as not text or over 10 MiB.",
        "2 files were left out by rule no-src.",
      ].join("\n"),
    );
    expect((await search({ pattern: ".", path: "src/main.ts" }, 10_000, going, hiding)).text).toBe(
      ["No line matches /./ in the 0 files searched.", "1 file was left out by rule no-src."].join(
        "\n",
      ),
    );
  });

  test("gives each matching line as path:line: text, in the walk's order, and counts them", async () => {
    expect((await search({ pattern: "readOnly" })).text).toBe(
      [
        "notes.md:1: readOnly in prose",
        "src/core/tool.ts:2: const readOnly = true;",
        "2 matches in 2 files, of 3 files searched, 1 file passed over as not text or over 10 MiB.",
      ].join("\n"),
    );
  });

  test("never reads .env or a link, ignores case when asked, and narrows by path and glob", async () => {
    const ignoring = await search({ pattern: "readonly", ignore_case: true });
    expect(ignoring.text).not.toContain(".env");
    expect(ignoring.text).not.toContain("also.md");
    expect(ignoring.text).toContain("src/main.ts:1: // ReadOnly here too");

    expect((await search({ pattern: "read", path: "src", glob: "core/*.ts" })).text).toBe(
      'src/core/tool.ts:1: export type A = "not_read_only";\nsrc/core/tool.ts:2: const readOnly = true;\n2 matches in 1 file, of 1 file searched.',
    );
    expect((await search({ pattern: "prose", path: "notes.md" })).text).toStartWith(
      "notes.md:1: readOnly in prose",
    );
  });

  test("says when nothing matches, and refuses a broken pattern, a broken glob and a path outside", async () => {
    expect((await search({ pattern: "nowhere" })).text).toStartWith(
      "No line matches /nowhere/ in the 3 files searched",
    );
    expect(await search({ pattern: "(" })).toMatchObject({ failed: true });
    expect((await search({ pattern: "(" })).text).toStartWith(
      "The pattern or the glob cannot be used: ",
    );
    expect(await search({ pattern: "x", glob: "*.{ts" })).toMatchObject({ failed: true });
    expect(await search({ pattern: "x", path: "../" })).toMatchObject({ failed: true });
  });

  test("reports a line that took too long to match, since the engine may have given up on it", async () => {
    await writeFile(join(base, "slow.txt"), `${RUNAWAY}\n`);

    const { text } = await search({ pattern: "^(a+)+$", path: "slow.txt" });

    expect(text).toEndWith(
      "1 line took too long to match, and any match on it was missed; the first is slow.txt:1.",
    );
  });

  test("ends the worker when the time limit passes, and keeps what it found by then", async () => {
    await writeFile(join(base, "a-first.txt"), `${"a".repeat(10)}\n`);
    await writeFile(join(base, "b-slow.txt"), `${RUNAWAY}\n`.repeat(20));

    const began = Date.now();
    const { text, failed } = await search({ pattern: "^(a+)+$", glob: "*.txt" }, 600);

    expect(Date.now() - began).toBeLessThan(3_000);
    expect(failed).toBe(false);
    expect(text).toStartWith(`a-first.txt:1: ${"a".repeat(10)}`);
    expect(text).toContain("The search took longer than 0.6 seconds and was ended");
  });

  test("ends the worker when the turn is stopped, and the run is stopped with it", async () => {
    await writeFile(join(base, "b-slow.txt"), `${RUNAWAY}\n`.repeat(20));
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("stopped")), 100);

    await expect(
      search({ pattern: "^(a+)+$", glob: "*.txt" }, 10_000, stop.signal),
    ).rejects.toThrow("stopped");
  });
});

describe("report", () => {
  test("stops the matches under the cap and says so", () => {
    const matches = Array.from({ length: 50 }, (_, n) => ({
      path: "a.txt",
      line: n + 1,
      text: "x".repeat(60),
    }));

    const { text } = report(
      { files: 1, skipped: 0, matches, slow: [], left: new Map(), end: "done" },
      "/x/",
      10_000,
      2_000,
    );

    expect(text.length).toBeLessThanOrEqual(2_000);
    expect(text).toContain("50 matches in 1 file, of 1 file searched.");
    expect(text).toContain("fit in one result; narrow the pattern or the path.");
  });
});

describe("a named pipe as the path", () => {
  posixTest("is refused, not walked as a folder that holds nothing", async () => {
    execFileSync("mkfifo", [join(base, "pipe")]);

    expect(await search({ pattern: "x", path: "pipe" })).toEqual({
      text: "pipe is not a regular file; search reads a file or a folder.",
      failed: true,
    });
  });
});
