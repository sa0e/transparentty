/**
 * The agent as the window starts it (ADR-0033, decision 3): as it is, its
 * own process under Bun, in the folder the owner chose, with a token and a
 * port in its environment and never on its command line. The window keeps
 * what it prints, waits until it answers, and stops it when it closes.
 */

import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { join, posix, win32 } from "node:path";

/** A program to run: what, with which arguments, where, and with what environment. */
export type AgentSpec = {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
};

/**
 * How the agent is started: its own `main.ts` with `--serve`, reading the
 * repository's `.env` by name, so the folder it works in never lends it a
 * `.env` of its own; the shell names that file and never reads it. The token
 * and the port win over anything the file says. `--until-stdin-ends` has it
 * end when the window closes its stdin, the one way to ask that works on
 * Windows too, and when the window crashes (ADR-0058).
 */
export function agentSpec(where: {
  readonly repo: string;
  readonly folder: string;
  readonly port: number;
  readonly token: string;
  readonly bun: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}): AgentSpec {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(where.env)) if (value !== undefined) env[name] = value;
  return {
    program: where.bun,
    args: [
      `--env-file=${join(where.repo, ".env")}`,
      join(where.repo, "src", "main.ts"),
      "--serve",
      "--until-stdin-ends",
    ],
    cwd: where.folder,
    env: {
      ...env,
      TRANSPARENTTY_SERVER_TOKEN: where.token,
      TRANSPARENTTY_SERVER_PORT: String(where.port),
    },
  };
}

/**
 * Bun, from the `PATH`, else where its installer puts it, under the home
 * folder; `undefined` when neither has it. On Windows it is `bun.exe`, its
 * `PATH` may be spelled `Path`, and its home folder is `USERPROFILE`.
 */
export function findBun(
  env: Readonly<Record<string, string | undefined>>,
  runnable: (file: string) => boolean = isRunnable,
  platform: string = process.platform,
): string | undefined {
  const windows = platform === "win32";
  const paths = windows ? win32 : posix;
  const { PATH, Path, HOME, USERPROFILE } = env;
  const path = PATH ?? (windows ? Path : undefined) ?? "";
  const home = HOME ?? (windows ? USERPROFILE : undefined);
  const places = path.split(paths.delimiter).filter((folder) => folder !== "");
  if (home !== undefined) places.push(paths.join(home, ".bun", "bin"));
  return places.map((folder) => paths.join(folder, windows ? "bun.exe" : "bun")).find(runnable);
}

function isRunnable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The last `limit` lines of what a program printed, each cut at 2,000 characters. */
export function lastLines(limit: number) {
  const lines: string[] = [];
  let open = "";
  return {
    add(text: string): void {
      const parts = (open + text).split("\n");
      open = parts.pop() ?? "";
      lines.push(...parts.map((line) => line.slice(0, 2000)));
      lines.splice(0, Math.max(0, lines.length - limit));
    },
    lines(): string[] {
      return open === "" ? [...lines] : [...lines, open.slice(0, 2000)].slice(-limit);
    },
  };
}

/** Why a try to reach the agent failed, in a word where the system gives one: `ECONNREFUSED`, `TimeoutError`. */
export function failureOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const { cause } = error;
  if (cause instanceof Error && "code" in cause && typeof cause.code === "string")
    return cause.code;
  return error.name === "Error" || error.name === "TypeError" ? error.message : error.name;
}

/** How waiting for the agent ended. */
export type Readiness = "ready" | "exited" | "timeout";

/** Asks again and again until the agent answers, it is gone, or the limit passes. */
export async function untilAnswered(
  ask: () => Promise<boolean>,
  gone: () => boolean,
  limitMs: number,
  everyMs: number,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<Readiness> {
  const began = Date.now();
  while (Date.now() - began < limitMs) {
    if (gone()) return "exited";
    if (await ask()) return gone() ? "exited" : "ready";
    await sleep(everyMs);
  }
  return gone() ? "exited" : "timeout";
}

/** How the agent ended: its exit code or signal, or the system's code when it never started. */
export type Ended = { readonly code?: number; readonly signal?: string; readonly problem?: string };

export type RunningAgent = {
  readonly ready: Promise<Readiness>;
  readonly ended: Promise<Ended>;
  lines(): string[];
  /**
   * Asks it to end by closing its stdin, as SIGTERM would, giving its
   * session's lock back, and kills it after `graceMs` if it has not ended.
   */
  stop(graceMs?: number): Promise<Ended>;
};

/** Starts the agent and watches it; `ask` says whether it answers yet. */
export function startAgent(
  spec: AgentSpec,
  ask: () => Promise<boolean>,
  waitMs = 20_000,
): RunningAgent {
  const output = lastLines(200);
  const child = spawn(spec.program, [...spec.args], {
    cwd: spec.cwd,
    env: spec.env,
    // Its stdin stays open until the window asks it to end; nothing is written to it.
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.on("error", () => {});
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding("utf8").on("data", output.add);
  let over: Ended | undefined;
  const ended = new Promise<Ended>((resolve) => {
    const end = (how: Ended): void => {
      over ??= how;
      resolve(over);
    };
    child.once("error", (error: NodeJS.ErrnoException) =>
      end({ problem: error.code ?? error.message }),
    );
    // `close` comes once its output is all read, so its last words are kept.
    child.once("close", (code, signal) =>
      end({ ...(code === null ? {} : { code }), ...(signal === null ? {} : { signal }) }),
    );
  });
  const ready = untilAnswered(ask, () => over !== undefined, waitMs, 100);
  return {
    ready,
    ended,
    lines: output.lines,
    stop(graceMs = 3000) {
      if (over !== undefined) return ended;
      child.stdin.end();
      const killer = setTimeout(() => child.kill("SIGKILL"), graceMs);
      return ended.finally(() => clearTimeout(killer));
    },
  };
}
