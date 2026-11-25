/**
 * `run_command`: a shell command in the folder (ADR-0025, decision 8). It can
 * do anything the user can, so it asks first, and its preview says what will
 * run, where, and for how long.
 *
 * Each call is a fresh `bash -c` in a process group of its own, with nothing
 * on stdin and the environment `main.ts` hands it, the program's own
 * variables left out. A stop or the time limit ends the whole group, and a
 * `SIGKILL` follows a `SIGTERM` that is not heeded. Output goes to the run's
 * context as it arrives; the result keeps the start and the end of it, under
 * the result cap, and says how the command ended. A command that leaves its
 * group (`setsid`) is beyond this; the ask is where the user sees it.
 *
 * Windows has no process groups and no bash of its own (ADR-0058): there the
 * shell is Git Bash's, and a stop or the limit ends the command's tree with
 * `taskkill`, at once. What a command left running in the background after
 * bash ended has no parent left to find it by, so it outlives the call; its
 * hold on the output is let go of after `GRACE_MS`, so the call still ends.
 */

import { spawn } from "node:child_process";
import type { RunContext, Tool, ToolResult } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import type { Folder } from "./folder.ts";
import { s } from "./schema.ts";

/** How long a `SIGTERM` is given before the group is killed. */
export const GRACE_MS = 2000;

/** The shell commands run in, which `src/system/shell.ts` finds for the system (ADR-0058). */
export type CommandShell = {
  /** The program; `undefined` when the system has none, `missing` saying why. */
  readonly program: string | undefined;
  /** How the tool's description names it. */
  readonly name: string;
  readonly missing?: string;
  /** How a command is ended with all it started: its process group, or on Windows its tree. */
  readonly ends: "group" | "tree";
};

/** Linux's and macOS's shell. */
export const BASH: CommandShell = { program: "bash", name: "bash", ends: "group" };

export type CommandNeeds = {
  readonly folder: Folder;
  /** The environment every command gets: the user's, without the program's own variables. */
  readonly env: Readonly<Record<string, string>>;
  /** How long a command runs unless it asks for more. */
  readonly defaultMs: number;
  /** The most any command may ask for, in seconds. */
  readonly maxSeconds: number;
  readonly resultChars: number;
  /** Bash, unless the system's is another (ADR-0058). */
  readonly shell?: CommandShell;
  /** Ends a process and everything it started, on Windows; `taskkill` unless a test gives another. */
  readonly endTree?: (pid: number) => void;
};

export function createRunCommand(needs: CommandNeeds): Tool {
  const { folder, env, defaultMs, maxSeconds, resultChars } = needs;
  const { shell = BASH, endTree = taskkill } = needs;
  const limitOf = (asked: number | undefined): number =>
    asked === undefined ? defaultMs : asked * 1000;

  return defineTool({
    name: "run_command",
    description:
      `Runs a shell command with ${shell.name} in the project folder, and gives its exit code and output, stdout and stderr together. ` +
      "Each call is a fresh shell: cd and variables do not carry over, and nothing is read from stdin. " +
      `It is ended, with everything it started, after ${seconds(defaultMs)} unless timeout_seconds asks for more, up to ${maxSeconds}. ` +
      "A long output keeps its start and its end. Asks the user first.",
    input: s.object({
      command: s.string({ description: "The command, as bash -c would take it" }),
      timeout_seconds: s.optional(
        s.integer({
          minimum: 1,
          maximum: maxSeconds,
          description: "How long it may run, in seconds",
        }),
      ),
    }),
    readOnly: false,
    argument: "command",
    target: async ({ command }) => ({ command }),
    async preview({ command, timeout_seconds }) {
      if (command.trim() === "") return { ok: false, text: "The command is empty." };
      if (shell.program === undefined) return { ok: false, text: missingText(shell) };
      const summary = `Runs ${JSON.stringify(command)} in the project folder, ended after ${seconds(limitOf(timeout_seconds))}.`;
      return { ok: true, preview: { summary } };
    },
    async run({ command, timeout_seconds }, signal, context) {
      if (command.trim() === "") return { text: "The command is empty.", failed: true };
      if (shell.program === undefined) return { text: missingText(shell), failed: true };
      return run(shell.program, command, limitOf(timeout_seconds), signal, context);
    },
  });

  function run(
    program: string,
    command: string,
    limitMs: number,
    signal: AbortSignal,
    context: RunContext,
  ): Promise<ToolResult> {
    signal.throwIfAborted();
    const began = Date.now();
    const output = createOutput(resultChars - 300);
    const byGroup = shell.ends === "group";
    const child = spawn(program, ["-c", command], {
      cwd: folder.root,
      env,
      // A group of its own where there are groups; on Windows that would give it a console window of its own.
      detached: byGroup,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let ended: "limit" | "stopped" | undefined;
    let killer: ReturnType<typeof setTimeout> | undefined;
    // Windows: what is left holding the output once the tree is ended, or bash has, is let go of.
    const letGo = (): void => {
      child.stdout.destroy();
      child.stderr.destroy();
    };
    // The negative pid names the group, so whatever the command started is ended with it; 0 only asks whether it is there.
    const signalGroup = (name: "SIGTERM" | "SIGKILL" | 0): boolean => {
      if (child.pid === undefined) return false;
      try {
        process.kill(-child.pid, name);
        return true;
      } catch {
        return false;
      }
    };
    const endGroup = (why?: "limit" | "stopped"): void => {
      ended ??= why;
      if (!byGroup) {
        // Once bash has ended there is no tree left to name, and taskkill would only fail.
        const running = child.exitCode === null && child.signalCode === null;
        if (why !== undefined && running && child.pid !== undefined) endTree(child.pid);
        clearTimeout(killer);
        killer = setTimeout(letGo, GRACE_MS);
        return;
      }
      if (!signalGroup("SIGTERM")) return;
      clearTimeout(killer);
      killer = setTimeout(() => signalGroup("SIGKILL"), GRACE_MS);
    };
    const timer = setTimeout(() => endGroup("limit"), limitMs);
    // A fresh shell per call: when bash has ended, so does anything it left running, which would
    // otherwise hold the output open until the limit.
    child.once("exit", () => endGroup());
    const stop = (): void => endGroup("stopped");
    signal.addEventListener("abort", stop, { once: true });
    for (const stream of ["stdout", "stderr"] as const) {
      child[stream].setEncoding("utf8");
      child[stream].on("data", (text: string) => {
        output.add(text);
        context.output?.(text, stream);
      });
    }

    return new Promise((resolve, reject) => {
      const settle = (): void => {
        clearTimeout(timer);
        // The output can close while something left in the group ignores the SIGTERM: its SIGKILL is still due.
        if (!byGroup || !signalGroup(0)) clearTimeout(killer);
        signal.removeEventListener("abort", stop);
      };
      child.once("error", (error) => {
        settle();
        reject(error);
      });
      child.once("close", (code, killedBy) => {
        settle();
        if (ended === "stopped") {
          reject(signal.reason);
          return;
        }
        const took = seconds(Date.now() - began, 1);
        let status = `Exit code ${code} after ${took}.`;
        if (killedBy !== null) status = `Ended by ${killedBy} after ${took}.`;
        if (ended === "limit") {
          status = `Ended after its time limit of ${seconds(limitMs)}; its output until then is below.`;
        }
        resolve({
          text: `${status}\n${output.text()}`,
          failed: ended === "limit" || killedBy !== null || code !== 0,
        });
      });
    });
  }
}

/** Ends a process and its tree on Windows, at once; a tree already gone is no failure. */
function taskkill(pid: number): void {
  const child = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
    stdio: "ignore",
    windowsHide: true,
  });
  child.once("error", () => {});
}

function missingText(shell: CommandShell): string {
  return shell.missing ?? `There is no ${shell.name} on this system to run commands with.`;
}

/**
 * A command's output, bounded: its first half of `chars` as it came, and its
 * last half kept as more arrives, so a command that prints without end costs
 * no more than the cap.
 */
export function createOutput(chars: number): { add(text: string): void; text(): string } {
  const half = Math.floor(chars / 2);
  let head = "";
  let tail = "";
  let total = 0;
  return {
    add(text) {
      total += text.length;
      const room = half - head.length;
      if (room > 0) {
        head += text.slice(0, room);
        text = text.slice(room);
      }
      tail = (tail + text).slice(-half);
    },
    text() {
      if (total === 0) return "(no output)";
      const cut = total - head.length - tail.length;
      if (cut <= 0) return head + tail;
      return `${head}\n… ${cut.toLocaleString("en")} characters of output cut here …\n${tail}`;
    },
  };
}

function seconds(ms: number, digits = 0): string {
  const value = ms / 1000;
  const shown = digits === 0 ? value.toLocaleString("en") : value.toFixed(digits);
  return `${shown} ${value === 1 ? "second" : "seconds"}`;
}
