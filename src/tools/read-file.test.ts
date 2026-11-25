import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { posixTest } from "../../test/fixtures/system.ts";
import { NOTHING_SEEN, type Tool } from "../core/tool.ts";
import { sha256Of } from "./file-check.ts";
import { openFolder } from "./folder.ts";
import { createReadFile, MAX_FILE_BYTES, MAX_LINE_CHARS, numbered } from "./read-file.ts";

let base: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-read-")));
  await mkdir(join(base, "src"));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

async function readTool(resultChars = 30_000): Promise<Tool> {
  return createReadFile(await openFolder(base), resultChars);
}

const run = (tool: Tool, input: unknown) =>
  tool.run(input, new AbortController().signal, NOTHING_SEEN);

describe("read_file", () => {
  test("gives a file's lines numbered, under a heading that says which they are", async () => {
    await writeFile(join(base, "src", "a.ts"), "one\ntwo\nthree\n");

    expect(await run(await readTool(), { path: "src/a.ts" })).toEqual({
      text: "src/a.ts, lines 1–3 of 3:\n     1\tone\n     2\ttwo\n     3\tthree",
      failed: false,
      // The file as read, for the edit check: its path past any link, and the hash of its bytes.
      seen: { path: "src/a.ts", sha256: sha256Of(new TextEncoder().encode("one\ntwo\nthree\n")) },
    });
  });

  test("reads from an offset, as many lines as asked, and says how to read on", async () => {
    await writeFile(join(base, "a.txt"), "1\n2\n3\n4\n5");

    expect((await run(await readTool(), { path: "a.txt", offset: 2, limit: 2 })).text).toBe(
      "a.txt, lines 2–3 of 5:\n     2\t2\n     3\t3\nMore remains: read on with offset 4.",
    );
  });

  test("is refused, with the reason, for what the folder refuses", async () => {
    await writeFile(join(base, ".env"), "KEY=1\n");
    const tool = await readTool();

    expect(await run(tool, { path: ".env" })).toEqual({
      text: '".env" is on the deny list: no tool reads or writes it.',
      failed: true,
    });
    expect(await run(tool, { path: "../x" })).toMatchObject({ failed: true });
  });

  posixTest("refuses a named pipe, whose read would wait for a writer for good", async () => {
    execFileSync("mkfifo", [join(base, "pipe")]);

    expect(await run(await readTool(), { path: "pipe" })).toEqual({
      text: "pipe is not a regular file.",
      failed: true,
    });
  });

  test("says when the path is a folder, the file is empty, or the offset is past its end", async () => {
    await writeFile(join(base, "empty.txt"), "");
    await writeFile(join(base, "two.txt"), "a\nb\n");
    const tool = await readTool();

    expect(await run(tool, { path: "src" })).toEqual({
      text: "src is a folder, not a file.",
      failed: true,
    });
    expect(await run(tool, { path: "empty.txt" })).toMatchObject({
      text: "empty.txt is empty.",
      failed: false,
    });
    expect(await run(tool, { path: "two.txt", offset: 3 })).toEqual({
      text: "two.txt has 2 lines; offset 3 is past its end.",
      failed: true,
    });
  });

  test("refuses a file that is not UTF-8 text, one with NUL characters, and one over 10 MiB", async () => {
    await writeFile(join(base, "logo.png"), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]));
    await writeFile(join(base, "nul.bin"), "a\u0000b");
    await writeFile(join(base, "huge.log"), "");
    await truncate(join(base, "huge.log"), MAX_FILE_BYTES + 1);
    const tool = await readTool();

    expect((await run(tool, { path: "logo.png" })).text).toBe(
      "logo.png is not a text file: it is not valid UTF-8.",
    );
    expect((await run(tool, { path: "nul.bin" })).text).toBe(
      "nul.bin is not a text file: it holds NUL characters.",
    );
    expect((await run(tool, { path: "huge.log" })).text).toBe(
      "huge.log is 10.0 MiB; read_file reads files of up to 10 MiB.",
    );
  });

  test("offers a limit of lines its check enforces", async () => {
    const tool = await readTool();

    expect(tool.check({ path: "a", limit: 2001 })).toMatchObject({ ok: false });
    expect(tool.check({ path: "a", offset: 0 })).toMatchObject({ ok: false });
    expect(tool.inputSchema).toMatchObject({ required: ["path"] });
  });
});

describe("numbered", () => {
  test("stops before the line that would pass the cap, and says why more remains", () => {
    const text = Array.from({ length: 100 }, (_, n) => `line ${n + 1} ${"x".repeat(80)}`).join(
      "\n",
    );

    const { text: result } = numbered("big.txt", text, 1, 2000, 1_000);

    expect(result).toStartWith("big.txt, lines 1–8 of 100:\n");
    expect(result).toEndWith(
      "More remains, since one read gives at most 1,000 characters: read on with offset 9.",
    );
    expect(result.length).toBeLessThanOrEqual(1_000);
  });

  test("cuts a line longer than the most a line may be, and says how much is left out", () => {
    const { text } = numbered("min.js", "x".repeat(MAX_LINE_CHARS + 5), 1, 10, 30_000);

    expect(text).toEndWith("… (5 more characters on this line)");
  });

  test("names one line as a line, and keeps a carriage return as the file has it", () => {
    expect(numbered("a.txt", "only\r\n", 1, 10, 30_000).text).toBe(
      "a.txt, line 1 of 1:\n     1\tonly\r",
    );
  });
});
