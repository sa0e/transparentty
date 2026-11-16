/**
 * `run_command` with real bash, in a folder in the system's temp directory.
 * The limits are given in milliseconds here, so the slow cases take under a
 * second; the model asks in whole seconds.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOTHING_SEEN, type RunContext, type Tool, type ToolResult } from "../core/tool.ts";
import { openFolder } from "./folder.ts";
import { createOutput, createRunCommand, GRACE_MS } from "./run-command.ts";

let base: string;
const { PATH = "" } = process.env;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-run-")));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

async function tool(defaultMs = 10_000, resultChars = 30_000): Promise<Tool> {
  return createRunCommand({
    folder: await openFolder(base),
    env: { PATH, GIVEN: "yes" },
    defaultMs,
    maxSeconds: 600,
    resultChars,
  });
}

const run = (
  tool: Tool,
  input: unknown,
  context: RunContext = NOTHING_SEEN,
  signal = new AbortController().signal,
): Promise<ToolResult> => tool.run(input, signal, context);

/** Whether a process is still there, by its pid. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("run_command", () => {
  test("runs in the folder, with the environment it was given and nothing on stdin, and says how it ended", async () => {
    const result = await run(await tool(), {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: bash's own default, not a template.
      command: 'pwd; echo "given=$GIVEN home=${HOME:-none}"; read line; echo "stdin=[$line]"',
    });

    expect(result.failed).toBe(false);
    expect(result.text).toMatch(/^Exit code 0 after \d+\.\d seconds\.\n/);
    expect(result.text).toContain(`${base}\ngiven=yes home=none\nstdin=[]`);
  });

  test("is marked failed when the exit code is not 0, and keeps stderr with stdout in the order they came", async () => {
    const result = await run(await tool(), {
      command: "echo one; echo two >&2; sleep 0.05; echo three; exit 3",
    });

    expect(result.failed).toBe(true);
    expect(result.text).toMatch(/^Exit code 3 after/);
    expect(result.text.split("\n").slice(1)).toEqual(["one", "two", "three", ""]);
  });

  test("reports each piece of output to its context as it arrives, by stream", async () => {
    const pieces: string[] = [];
    const context: RunContext = {
      ...NOTHING_SEEN,
      output: (text, stream) => pieces.push(`${stream}:${text}`),
    };

    await run(await tool(), { command: "echo out; echo err >&2" }, context);

    expect(pieces.sort()).toEqual(["stderr:err\n", "stdout:out\n"]);
  });

  test("ends the whole group at the time limit, keeping the output until then", async () => {
    const result = await run(await tool(400), {
      command: "sleep 30 & echo $! > child.pid; echo begun; wait",
    });
    const child = Number(await readFile(join(base, "child.pid"), "utf8"));
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(result.failed).toBe(true);
    expect(result.text).toBe(
      "Ended after its time limit of 0.4 seconds; its output until then is below.\nbegun\n",
    );
    expect(alive(child)).toBe(false);
  });

  test("ends what the shell left running once the shell is done", async () => {
    const began = Date.now();
    const result = await run(await tool(), {
      command: "sleep 30 & echo $! > child.pid; echo done",
    });
    const child = Number(await readFile(join(base, "child.pid"), "utf8"));
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(Date.now() - began).toBeLessThan(3_000);
    expect(result.text).toMatch(/^Exit code 0 after/);
    expect(alive(child)).toBe(false);
  });

  test("a stop ends the group, and the run is stopped with it", async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("stopped")), 200);

    await expect(
      run(await tool(), { command: "sleep 30" }, NOTHING_SEEN, stop.signal),
    ).rejects.toThrow("stopped");
  });

  test("kills what ignores the SIGTERM, after the shell is done or a stop, though it holds no output", async () => {
    const stubborn = (file: string) =>
      `(trap '' TERM; exec sleep 30) >/dev/null 2>&1 & echo $! > ${file}; echo begun`;
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("stopped")), 200);
    const [done, stopped] = await Promise.allSettled([
      run(await tool(), { command: stubborn("done.pid") }),
      run(
        await tool(),
        { command: `${stubborn("stopped.pid")}; sleep 30` },
        NOTHING_SEEN,
        stop.signal,
      ),
    ]);
    const children = await Promise.all(
      ["done.pid", "stopped.pid"].map(async (file) =>
        Number(await readFile(join(base, file), "utf8")),
      ),
    );
    try {
      expect(done.status).toBe("fulfilled");
      expect(stopped.status).toBe("rejected");
      await new Promise((resolve) => setTimeout(resolve, GRACE_MS + 300));
      expect(children.map(alive)).toEqual([false, false]);
    } finally {
      for (const child of children) if (alive(child)) process.kill(child, "SIGKILL");
    }
  });

  test("keeps the start and the end of a long output, and says how much was cut", async () => {
    const { text } = await run(await tool(10_000, 1_300), {
      command: "for i in $(seq 1 2000); do echo line $i; done",
    });

    expect(text).toContain("\nline 1\nline 2\n");
    expect(text).toMatch(/characters of output cut here/);
    expect(text).toEndWith("line 2000\n");
    expect(text.length).toBeLessThan(1_300);
  });

  test("previews what will run, where and for how long, and refuses an empty command", async () => {
    const runner = await tool(120_000);
    const preview = (input: unknown) =>
      runner.preview?.(input, new AbortController().signal, NOTHING_SEEN);

    expect(await preview({ command: "bun test src/core" })).toEqual({
      ok: true,
      preview: {
        summary: 'Runs "bun test src/core" in the project folder, ended after 120 seconds.',
      },
    });
    expect(await preview({ command: "make", timeout_seconds: 300 })).toMatchObject({
      preview: { summary: 'Runs "make" in the project folder, ended after 300 seconds.' },
    });
    expect(await preview({ command: "  " })).toEqual({ ok: false, text: "The command is empty." });
    expect(runner.readOnly).toBe(false);
    expect(runner.check({ command: "x", timeout_seconds: 601 })).toMatchObject({ ok: false });
  });
});

describe("createOutput", () => {
  test("says when there was none, and keeps a short output whole", () => {
    const none = createOutput(100);
    const short = createOutput(100);
    short.add("a\n");
    short.add("b\n");

    expect(none.text()).toBe("(no output)");
    expect(short.text()).toBe("a\nb\n");
  });

  test("keeps the first and the last half of the room, whatever arrives between", () => {
    const output = createOutput(20);
    for (const piece of ["0123456789", "abcdefghij", "ABCDEFGHIJ", "klmnopqrst"]) output.add(piece);

    expect(output.text()).toBe("0123456789\n… 20 characters of output cut here …\nklmnopqrst");
  });

  test("cuts beside a character of two units, never through it, and keeps the order it came in", () => {
    const head = createOutput(20);
    head.add(`123456789🎉${"x".repeat(40)}`);
    head.add("y");
    const tail = createOutput(20);
    tail.add(`${"x".repeat(40)}🎉123456789`);

    expect(head.text()).toBe("123456789\n… 33 characters of output cut here …\nxxxxxxxxxy");
    expect(tail.text()).toBe("xxxxxxxxxx\n… 32 characters of output cut here …\n123456789");
  });
});
