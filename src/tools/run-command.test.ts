/**
 * `run_command` with real bash, in a folder in the system's temp directory.
 * The limits are given in milliseconds here, so the slow cases take under a
 * second, but for the one that waits out `GRACE_MS`; the model asks in whole
 * seconds.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { posixDescribe, windowsDescribe } from "../../test/fixtures/system.ts";
import { NOTHING_SEEN, type RunContext, type Tool, type ToolResult } from "../core/tool.ts";
import { commandShell } from "../system/shell.ts";
import { openFolder } from "./folder.ts";
import {
  type CommandShell,
  createOutput,
  createRunCommand,
  GRACE_MS,
  groupOf,
} from "./run-command.ts";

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

/** Whether a process is gone within a few seconds, asked every tenth of one. */
async function gone(pid: number, withinMs = 3000): Promise<boolean> {
  const until = Date.now() + withinMs;
  while (alive(pid)) {
    if (Date.now() > until) return false;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return true;
}

posixDescribe("run_command", () => {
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

  test("kills what the shell left running that ignores the SIGTERM, once the grace has passed", async () => {
    const result = await run(await tool(), {
      // The child writes its pid once it ignores SIGTERM, and holds none of the output open.
      command:
        "(trap '' TERM; echo $BASHPID > child.pid; exec sleep 30) >/dev/null 2>&1 & " +
        "while [ ! -s child.pid ]; do sleep 0.01; done; echo done",
    });
    const child = Number(await readFile(join(base, "child.pid"), "utf8"));
    try {
      await new Promise((resolve) => setTimeout(resolve, GRACE_MS + 500));

      expect(result.text).toMatch(/^Exit code 0 after/);
      expect(alive(child)).toBe(false);
    } finally {
      if (alive(child)) process.kill(child, "SIGKILL");
    }
  }, 10_000);

  test("a stop ends the group, and the run is stopped with it", async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("stopped")), 200);

    await expect(
      run(await tool(), { command: "sleep 30" }, NOTHING_SEEN, stop.signal),
    ).rejects.toThrow("stopped");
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

/**
 * Windows' way, tried here with real bash: no group of its own, the tree
 * ended by `endTree`, which on Windows is taskkill and here kills bash alone,
 * and the Git Bash group only noted, since here bash is in the tests' own
 * group, which a kill would end with them. Linux keeps no `/proc/$$/pgid`, so
 * here bash names itself as the leader of its group.
 */
posixDescribe("run_command where the tree is ended, as on Windows", () => {
  const byTree: CommandShell = { program: "bash", name: "Git Bash (bash)", ends: "tree" };
  const ended: number[] = [];
  const groups: number[] = [];
  const needs = async (defaultMs = 10_000) => ({
    folder: await openFolder(base),
    env: { PATH },
    defaultMs,
    maxSeconds: 600,
    resultChars: 30_000,
    shell: byTree,
    endTree: (pid: number) => {
      ended.push(pid);
      process.kill(pid, "SIGKILL");
    },
    endGitBashGroup: (group: number) => {
      groups.push(group);
    },
    announcement: 'printf "%s %s\\n" "$$" "$$"; exec "$BASH" -c "$0"',
  });
  const treeTool = async (defaultMs = 10_000): Promise<Tool> =>
    createRunCommand(await needs(defaultMs));

  beforeEach(() => {
    ended.length = 0;
    groups.length = 0;
  });

  test("names the shell in its description", async () => {
    expect((await treeTool()).description).toStartWith(
      "Runs a shell command with Git Bash (bash) ",
    );
  });

  test("holds back the first line, which names the group, and ends the group once bash is done", async () => {
    const pieces: string[] = [];
    const context: RunContext = { ...NOTHING_SEEN, output: (text) => pieces.push(text) };
    const result = await run(await treeTool(), { command: "echo $$; echo two" }, context);
    const [status, pid, two] = result.text.split("\n");

    expect(status).toMatch(/^Exit code 0 after/);
    expect(two).toBe("two");
    expect(pieces.join("")).toBe(`${pid}\ntwo\n`);
    expect(groups).toEqual([Number(pid)]);
    expect(ended).toEqual([]);
  });

  test("ends the group, then the tree, at the time limit, the group once", async () => {
    const result = await run(await treeTool(200), { command: "echo before; exec sleep 30" });
    expect(result.text).toStartWith("Ended after its time limit of 0.2 seconds");
    expect(result.text).toContain("before");
    expect(ended).toHaveLength(1);
    expect(groups).toEqual(ended);
  });

  test("lets go of the output that something left running holds once bash is done, so the call ends", async () => {
    const began = Date.now();
    const result = await run(await treeTool(), { command: "sleep 5 & echo $!" });
    const left = Number(result.text.split("\n")[1]);
    expect(alive(left)).toBe(true);
    process.kill(left, "SIGKILL");
    expect(result.text).toStartWith("Exit code 0");
    expect(Date.now() - began).toBeLessThan(GRACE_MS + 1500);
    expect(ended).toEqual([]);
    expect(groups).toHaveLength(1);
  });

  test("ends the group once its line is read, when the limit came before it", async () => {
    const late = createRunCommand({
      ...(await needs(100)),
      announcement: 'sleep 0.5; printf "%s %s\\n" "$$" "$$"; exec "$BASH" -c "$0"',
      endTree: (pid: number) => {
        ended.push(pid);
      },
    });
    const result = await run(late, { command: "exit 0" });
    expect(result.text).toStartWith("Ended after its time limit of 0.1 seconds");
    expect(ended).toHaveLength(1);
    expect(groups).toEqual(ended);
  });

  test("keeps a first line that never ended as output, and ends no group it did not name", async () => {
    const tool = createRunCommand({ ...(await needs()), announcement: 'printf "no group"' });
    expect(await run(tool, { command: "echo unseen" })).toMatchObject({
      text: expect.stringMatching(/^Exit code 0 after [^\n]*\nno group$/),
    });
    expect(groups).toEqual([]);
  });

  test("says what is missing when the system has no shell, and runs nothing", async () => {
    const missing = createRunCommand({
      folder: await openFolder(base),
      env: { PATH },
      defaultMs: 10_000,
      maxSeconds: 600,
      resultChars: 30_000,
      shell: { program: undefined, name: "Git Bash", missing: "Install Git.", ends: "tree" },
    });
    expect(await run(missing, { command: "echo hi" })).toEqual({
      text: "Install Git.",
      failed: true,
    });
    expect(
      await missing.preview?.({ command: "echo hi" }, new AbortController().signal, NOTHING_SEEN),
    ).toEqual({ ok: false, text: "Install Git." });
  });
});

describe("groupOf", () => {
  test("is the group a command's bash leads, and none for another's, a line without one, or anything else", () => {
    expect(groupOf("4242 4242")).toBe(4242);
    expect(groupOf("4242 4242\r")).toBe(4242);
    for (const line of ["4242 17", "4242 ", "4242", "0 0", "-1 -1", "a a", "1 1 1", ""]) {
      expect(groupOf(line)).toBeUndefined();
    }
  });
});

/**
 * Windows itself, with the Git Bash this system has, its own `kill` and the
 * real taskkill: what the tests above imitate. The command keeps the
 * environment the program gives it, everything but the program's own
 * settings. Git Bash keeps each program's Windows pid under `/proc`, where a
 * test can read it.
 */
windowsDescribe("run_command on Windows itself, with Git Bash and taskkill", () => {
  const shell = commandShell(process.platform, process.env);
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !/^(ANTHROPIC_|OPENAI_|GEMINI_|TRANSPARENTTY_)/i.test(name)) {
      env[name] = value;
    }
  }
  const windowsTool = async (defaultMs = 10_000): Promise<Tool> =>
    createRunCommand({
      folder: await openFolder(base),
      env,
      defaultMs,
      maxSeconds: 600,
      resultChars: 30_000,
      shell,
    });

  test("finds Git Bash, and not WSL's bash in the system's folder", () => {
    expect(shell.program).toBeDefined();
    expect(shell.name).toStartWith("Git Bash (");
    expect(shell.program?.toLowerCase()).not.toContain("system32");
  });

  test("runs a command in Git Bash, in the folder, the group's line held back", async () => {
    const result = await run(await windowsTool(), { command: "echo hello; uname -s; pwd -W" });
    expect(result.text).toMatch(/^Exit code 0 after [^\n]*\nhello\n/);
    expect(result.text).toMatch(/\n(MINGW|MSYS)/);
    expect(result.text.toLowerCase()).toContain(base.replaceAll("\\", "/").toLowerCase());
  });

  test("runs each command in a Git Bash group it leads", async () => {
    const result = await run(await windowsTool(), { command: 'cat "/proc/$$/pgid"; echo $$' });
    const [, group, pid] = result.text.split("\n");
    expect(group).toMatch(/^[1-9]\d*$/);
    expect(group).toBe(pid);
  });

  test("ends the group and the tree at the time limit, the command started in the background with them", async () => {
    const began = Date.now();
    const result = await run(await windowsTool(500), {
      command: "sleep 30 & cat /proc/$!/winpid > child.pid; echo before; wait",
    });
    const child = Number(await readFile(join(base, "child.pid"), "utf8"));

    expect(child).toBeGreaterThan(0);
    expect(result.text).toStartWith("Ended after its time limit of 0.5 seconds");
    expect(result.text).toContain("before");
    expect(Date.now() - began).toBeLessThan(GRACE_MS + 2500);
    expect(await gone(child)).toBe(true);
  }, 10_000);

  test("a stop ends the tree, and the run is stopped with it", async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("stopped")), 300);
    const began = Date.now();

    await expect(
      run(await windowsTool(), { command: "sleep 30" }, NOTHING_SEEN, stop.signal),
    ).rejects.toThrow("stopped");
    expect(Date.now() - began).toBeLessThan(GRACE_MS + 2500);
  });

  test("ends what bash left running in the background once bash is done, as on Linux", async () => {
    const began = Date.now();
    const result = await run(await windowsTool(), {
      command: "sleep 30 & cat /proc/$!/winpid > child.pid; echo started",
    });
    const child = Number(await readFile(join(base, "child.pid"), "utf8"));

    expect(child).toBeGreaterThan(0);
    expect(result.text).toMatch(/^Exit code 0 after/);
    expect(result.text).toContain("started");
    expect(Date.now() - began).toBeLessThan(GRACE_MS + 1500);
    expect(await gone(child)).toBe(true);
  }, 10_000);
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
});
