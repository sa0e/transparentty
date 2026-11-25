import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { posixTest } from "../../test/fixtures/system.ts";
import { NOTHING_SEEN, type RunContext, type Tool, type ToolResult } from "../core/tool.ts";
import { createEditFile } from "./edit-file.ts";
import { sha256Of } from "./file-check.ts";
import { openFolder } from "./folder.ts";
import { createWriteFile } from "./write-file.ts";

let base: string;
const ORIGINAL = "export const MAX = 2000;\nconst limit = 10;\nexport function check() {}\n";

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-edit-")));
  await mkdir(join(base, "src"));
  await writeFile(join(base, "src", "a.ts"), ORIGINAL);
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** A context that has seen the files given, as they are now. */
async function seeing(...paths: string[]): Promise<RunContext> {
  const seen = new Map<string, string>();
  for (const path of paths) seen.set(path, sha256Of(await readFile(join(base, path))));
  return { seen: (path) => seen.get(path) };
}

async function tool(make: typeof createEditFile | typeof createWriteFile): Promise<Tool> {
  return make(await openFolder(base));
}

const run = (tool: Tool, input: unknown, context: RunContext): Promise<ToolResult> =>
  tool.run(input, new AbortController().signal, context);

const onDisk = (path: string) => readFile(join(base, path), "utf8");

describe("edit_file", () => {
  test("replaces the one place the text is, says where, and records the file as it now is and the diff", async () => {
    const edit = await tool(createEditFile);

    const result = await run(
      edit,
      {
        path: "src/a.ts",
        old_text: "const limit = 10;",
        new_text: "const limit = 20;\nconst floor = 1;",
      },
      await seeing("src/a.ts"),
    );

    expect(result.text).toBe("Edited src/a.ts at line 2: 1 line removed, 2 added.");
    expect(await onDisk("src/a.ts")).toBe(
      "export const MAX = 2000;\nconst limit = 20;\nconst floor = 1;\nexport function check() {}\n",
    );
    expect(result.seen).toEqual({
      path: "src/a.ts",
      sha256: sha256Of(await readFile(join(base, "src/a.ts"))),
    });
    expect(result.change).toMatchObject({
      path: "src/a.ts",
      before: sha256Of(new TextEncoder().encode(ORIGINAL)),
    });
    expect(result.change?.diff).toContain(
      "-const limit = 10;\n+const limit = 20;\n+const floor = 1;",
    );
  });

  test("refuses a file this conversation has not read, or that changed since it did", async () => {
    const edit = await tool(createEditFile);
    const input = { path: "src/a.ts", old_text: "10", new_text: "20" };
    const before = await seeing("src/a.ts");
    await writeFile(join(base, "src", "a.ts"), `${ORIGINAL}// changed in an editor\n`);

    expect(await run(edit, input, NOTHING_SEEN)).toEqual({
      text: "src/a.ts has not been read in this conversation. Read it with read_file before changing it.",
      failed: true,
    });
    expect(await run(edit, input, before)).toEqual({
      text: "src/a.ts changed since you last read it. Read it again before changing it.",
      failed: true,
    });
    expect(await onDisk("src/a.ts")).toContain("changed in an editor");
  });

  test("refuses text that is not there or appears more than once, unless replace_all is set", async () => {
    const edit = await tool(createEditFile);
    const context = await seeing("src/a.ts");

    expect(
      (await run(edit, { path: "src/a.ts", old_text: "nowhere", new_text: "x" }, context)).text,
    ).toBe("The text to replace is not in src/a.ts.");
    expect(
      (await run(edit, { path: "src/a.ts", old_text: "export", new_text: "x" }, context)).text,
    ).toBe(
      "The text to replace appears 2 times in src/a.ts. Give more of the text around it, so that it appears once, or set replace_all.",
    );
    const all = await run(
      edit,
      { path: "src/a.ts", old_text: "export ", new_text: "", replace_all: true },
      context,
    );
    expect(all.text).toBe(
      "Edited src/a.ts in 2 places, the first at line 1: 2 lines removed, 2 added.",
    );
    expect(await onDisk("src/a.ts")).toBe(
      "const MAX = 2000;\nconst limit = 10;\nfunction check() {}\n",
    );
  });

  test("says why a text is not found when it carries read_file's line numbers", async () => {
    const edit = await tool(createEditFile);
    const context = await seeing("src/a.ts");

    expect(
      (
        await run(
          edit,
          { path: "src/a.ts", old_text: "     2\tconst limit", new_text: "x" },
          context,
        )
      ).text,
    ).toEndWith("Leave out the line numbers read_file shows.");
  });

  test("edits a file that ends its lines with \\r\\n from text with \\n alone, keeping its endings, and says so", async () => {
    await writeFile(join(base, "crlf.txt"), "one\r\ntwo\r\nthree\r\n");
    const edit = await tool(createEditFile);

    const result = await run(
      edit,
      { path: "crlf.txt", old_text: "one\ntwo", new_text: "one\nand\ntwo" },
      await seeing("crlf.txt"),
    );
    expect(result.text).toBe(
      "Edited crlf.txt at line 1: 0 lines removed, 1 added. It keeps the file's \\r\\n line endings.",
    );
    expect(await onDisk("crlf.txt")).toBe("one\r\nand\r\ntwo\r\nthree\r\n");
  });

  test("keeps the endings of a file that has both where the model's text is found as given", async () => {
    await writeFile(join(base, "both.txt"), "a\r\nb\nc\n");
    const edit = await tool(createEditFile);

    const result = await run(
      edit,
      { path: "both.txt", old_text: "b\nc", new_text: "B\nC" },
      await seeing("both.txt"),
    );
    expect(result.text).toBe("Edited both.txt at line 2: 2 lines removed, 2 added.");
    expect(await onDisk("both.txt")).toBe("a\r\nB\nC\n");
  });

  test("refuses an empty old_text, no change, a missing file, and a path it may not write", async () => {
    const edit = await tool(createEditFile);
    const context = await seeing("src/a.ts");

    expect(
      (await run(edit, { path: "src/a.ts", old_text: "", new_text: "x" }, context)).text,
    ).toStartWith("old_text is empty");
    expect(
      (await run(edit, { path: "src/a.ts", old_text: "10", new_text: "10" }, context)).text,
    ).toStartWith("old_text and new_text are the same");
    expect(
      (await run(edit, { path: "src/b.ts", old_text: "a", new_text: "b" }, context)).text,
    ).toBe("There is nothing at src/b.ts. write_file makes a new file.");
    expect(
      (await run(edit, { path: ".git/config", old_text: "a", new_text: "b" }, context)).failed,
    ).toBe(true);
  });

  posixTest("refuses a named pipe, whose text it would wait for good", async () => {
    execFileSync("mkfifo", [join(base, "pipe")]);
    const edit = await tool(createEditFile);

    expect(
      (await run(edit, { path: "pipe", old_text: "a", new_text: "b" }, NOTHING_SEEN)).text,
    ).toBe("pipe is not a regular file.");
  });

  test("asks first: it does not only read", async () => {
    expect((await tool(createEditFile)).readOnly).toBe(false);
  });
});

describe("write_file", () => {
  test("makes a new file and its folders without a read, and says how long it is", async () => {
    const write = await tool(createWriteFile);

    const result = await run(write, { path: "src/new/b.ts", text: "one\ntwo\n" }, NOTHING_SEEN);

    expect(result.text).toBe("Wrote src/new/b.ts: a new file of 2 lines.");
    expect(await onDisk("src/new/b.ts")).toBe("one\ntwo\n");
    expect(result.change).toMatchObject({
      path: "src/new/b.ts",
      diff: "--- /dev/null\n+++ b/src/new/b.ts\n@@ -0,0 +1,2 @@\n+one\n+two",
    });
    expect(result.change).not.toHaveProperty("before");
  });

  test("replaces a file the conversation read as it is, and refuses one it has not", async () => {
    const write = await tool(createWriteFile);

    expect((await run(write, { path: "src/a.ts", text: "x\n" }, NOTHING_SEEN)).text).toStartWith(
      "src/a.ts has not been read in this conversation.",
    );
    const result = await run(write, { path: "src/a.ts", text: "x\n" }, await seeing("src/a.ts"));

    expect(result.text).toBe("Wrote src/a.ts: 1 line, where there were 3 lines.");
    expect(await onDisk("src/a.ts")).toBe("x\n");
  });

  test("writes over a file that ends its lines with \\r\\n in its own endings, and says so", async () => {
    await writeFile(join(base, "crlf.txt"), "one\r\ntwo\r\n");
    const write = await tool(createWriteFile);

    const result = await run(
      write,
      { path: "crlf.txt", text: "one\ntwo\nthree\n" },
      await seeing("crlf.txt"),
    );
    expect(result.text).toBe(
      "Wrote crlf.txt: 3 lines, where there were 2 lines. It keeps the file's \\r\\n line endings.",
    );
    expect(await onDisk("crlf.txt")).toBe("one\r\ntwo\r\nthree\r\n");
  });

  posixTest(
    "refuses to write over a named pipe, whose old text it would wait for good",
    async () => {
      execFileSync("mkfifo", [join(base, "pipe")]);
      const write = await tool(createWriteFile);

      expect((await run(write, { path: "pipe", text: "x" }, NOTHING_SEEN)).text).toBe(
        "pipe is not a regular file.",
      );
    },
  );

  test("refuses a folder, a path under .git and .env", async () => {
    const write = await tool(createWriteFile);

    expect((await run(write, { path: "src", text: "x" }, NOTHING_SEEN)).text).toBe(
      "src is a folder, not a file.",
    );
    expect(
      (await run(write, { path: ".git/hooks/pre-commit", text: "x" }, NOTHING_SEEN)).failed,
    ).toBe(true);
    expect((await run(write, { path: ".env", text: "KEY=1" }, NOTHING_SEEN)).failed).toBe(true);
  });
});

describe("the previews", () => {
  const preview = (tool: Tool, input: unknown, context: RunContext) => {
    if (tool.preview === undefined) throw new Error(`${tool.name} has no preview`);
    return tool.preview(input, new AbortController().signal, context);
  };

  test("edit_file says what it would do and gives the diff, and writes nothing", async () => {
    const edit = await tool(createEditFile);
    const input = {
      path: "src/a.ts",
      old_text: "const limit = 10;",
      new_text: "const limit = 20;",
    };

    const result = await preview(edit, input, await seeing("src/a.ts"));

    expect(result).toMatchObject({
      ok: true,
      preview: { summary: "Edits src/a.ts at line 2: 1 line removed, 1 added." },
    });
    expect(result.ok && result.preview.change?.diff).toContain(
      "-const limit = 10;\n+const limit = 20;",
    );
    expect(await onDisk("src/a.ts")).toBe(ORIGINAL);
  });

  test("edit_file's preview refuses what its run refuses, in the same words", async () => {
    const edit = await tool(createEditFile);
    const input = { path: "src/a.ts", old_text: "export", new_text: "x" };
    const context = await seeing("src/a.ts");

    const refused = await preview(edit, input, context);
    const ran = await run(edit, input, context);

    expect(refused).toEqual({ ok: false, text: ran.text });
    expect(await preview(edit, input, NOTHING_SEEN)).toMatchObject({ ok: false });
  });

  test("write_file's preview says what it would write, and makes neither the file nor its folder", async () => {
    const write = await tool(createWriteFile);

    const result = await preview(write, { path: "src/new/b.ts", text: "one\n" }, NOTHING_SEEN);

    expect(result).toMatchObject({
      ok: true,
      preview: { summary: "Writes src/new/b.ts: a new file of 1 line." },
    });
    await expect(readFile(join(base, "src", "new"))).rejects.toThrow();
  });
});
