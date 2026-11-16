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
 */

import { spawn } from "node:child_process";
import { headOf, tailOf } from "../core/cut.ts";
import type { RunContext, Tool, ToolResult } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import type { Folder } from "./folder.ts";
import { s } from "./schema.ts";

/** How long a `SIGTERM` is given before the group is killed. */
export const GRACE_MS = 2000;

export type CommandNeeds = {
  readonly folder: Folder;
  /** The environment every command gets: the user's, without the program's own variables. */
  readonly env: Readonly<Record<string, string>>;
  /** How long a command runs unless it asks for more. */
  readonly defaultMs: number;
  /** The most any command may ask for, in seconds. */
  readonly maxSeconds: number;
  readonly resultChars: number;
};

export function createRunCommand(needs: CommandNeeds): Tool {
  const { folder, env, defaultMs, maxSeconds, resultChars } = needs;
  const limitOf = (asked: number | undefined): number =>
    asked === undefined ? defaultMs : asked * 1000;

  return defineTool({
    name: "run_command",
    description:
      "Runs a shell command with bash in the project folder, and gives its exit code and output, stdout and stderr together. " +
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
      const summary = `Runs ${JSON.stringify(command)} in the project folder, ended after ${seconds(limitOf(timeout_seconds))}.`;
      return { ok: true, preview: { summary } };
    },
    async run({ command, timeout_seconds }, signal, context) {
      if (command.trim() === "") return { text: "The command is empty.", failed: true };
      return run(command, limitOf(timeout_seconds), signal, context);
    },
  });

  function run(
    command: string,
    limitMs: number,
    signal: AbortSignal,
    context: RunContext,
  ): Promise<ToolResult> {
    signal.throwIfAborted();
    const began = Date.now();
    const output = createOutput(resultChars - 300);
    const child = spawn("bash", ["-c", command], {
      cwd: folder.root,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let ended: "limit" | "stopped" | undefined;
    let killer: ReturnType<typeof setTimeout> | undefined;
    // The negative pid names the group, so whatever the command started is ended with it.
    const signalGroup = (name: "SIGTERM" | "SIGKILL"): boolean => {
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
      if (!signalGroup("SIGTERM")) return;
      clearTimeout(killer);
      killer = setTimeout(() => signalGroup("SIGKILL"), GRACE_MS);
      // It outlives the run, for what ignores the SIGTERM, but never keeps the program going.
      killer.unref();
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
      // The killer stays armed: a child that ignores the SIGTERM and holds no output lets the run end first.
      const settle = (): void => {
        clearTimeout(timer);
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
  /** Whether output has gone past the head, which then takes no more, so the order stays as it came. */
  let headDone = false;
  return {
    add(text) {
      total += text.length;
      if (!headDone) {
        const piece = headOf(text, half - head.length);
        head += piece;
        text = text.slice(piece.length);
        headDone = text.length > 0;
      }
      if (text.length > 0) tail = tailOf(tail + text, half);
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
