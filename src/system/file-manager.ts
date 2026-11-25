/**
 * Shows a file in the system's file manager (ADR-0033), the one place the
 * agent asks the desktop for something itself, and opens the open session's
 * folder there (decision 5). Each system has a list of
 * attempts, run in turn until one works. Each is a program run without a
 * shell and without the agent's keys, and the caller records every one.
 */

import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import type { ShowTry } from "../core/agent-event.ts";

/** A program to run, and what it does when it works. */
export type Attempt = {
  readonly program: string;
  readonly args: readonly string[];
  /** Whether the file manager then shows the file itself, selected, not only its folder. */
  readonly selects: boolean;
  /** Set when the program's exit code says nothing: Explorer ends with 1 even when it worked. */
  readonly anyExit?: true;
};

/** How showing a file ended: every try, and whether the file was selected when one worked. */
export type Showing = { readonly tries: readonly ShowTry[]; readonly selected?: boolean };

/** Runs one attempt and says how it ended; it never throws. */
export type AttemptRunner = (attempt: Attempt) => Promise<ShowTry>;

/** Long enough for the session bus to start the file manager first. */
export const SHOW_LIMIT_MS = 10_000;

/** The freedesktop.org name a file manager answers to on the session bus, and its object. */
const FILE_MANAGER = "org.freedesktop.FileManager1";
const FILE_MANAGER_PATH = "/org/freedesktop/FileManager1";

/** The attempts for a file on a system, as `process.platform` names it, in the order they are tried. */
export function attemptsFor(platform: string, file: string): Attempt[] {
  switch (platform) {
    case "darwin":
      return [{ program: "open", args: ["-R", file], selects: true }];
    case "win32":
      return [{ program: "explorer", args: [`/select,${file}`], selects: true, anyExit: true }];
    default:
      return [
        { program: "gdbus", args: fileManagerCall("ShowItems", file), selects: true },
        { program: "xdg-open", args: [dirname(file)], selects: false },
      ];
  }
}

/**
 * The attempts to open a folder itself, its contents shown, in the order they
 * are tried. The folder is an absolute path, so no program reads it as an option.
 */
export function folderAttemptsFor(platform: string, folder: string): Attempt[] {
  switch (platform) {
    case "darwin":
      return [{ program: "open", args: [folder], selects: false }];
    case "win32":
      return [{ program: "explorer", args: [folder], selects: false, anyExit: true }];
    default:
      // The file manager first: `xdg-open` hands a folder to whatever claims folders, at times an editor.
      return [
        { program: "gdbus", args: fileManagerCall("ShowFolders", folder), selects: false },
        { program: "xdg-open", args: [folder], selects: false },
      ];
  }
}

/** The arguments of `gdbus` for a method of the file manager that takes one path: its `file:` address and no startup id. */
function fileManagerCall(method: "ShowItems" | "ShowFolders", path: string): string[] {
  return [
    "call",
    "--session",
    "--dest",
    FILE_MANAGER,
    "--object-path",
    FILE_MANAGER_PATH,
    "--method",
    `${FILE_MANAGER}.${method}`,
    // A freedesktop file manager's path is a POSIX one, so it is read by POSIX's rules on any system;
    // Windows' would put the drive the tests run from in front of it.
    `[${gvariantString(pathToFileURL(path, { windows: false }).href)}]`,
    gvariantString(""),
  ];
}

/** A string written as GVariant text, which is how `gdbus` reads each argument: quoted, `\` and `'` escaped. */
export function gvariantString(text: string): string {
  return `'${text.replace(/[\\']/g, (character) => `\\${character}`)}'`;
}

/** Runs the attempts for a file in turn, until one works. */
export function showFile(file: string, platform: string, run: AttemptRunner): Promise<Showing> {
  return inTurn(attemptsFor(platform, file), run);
}

/** Opens a folder; `opened` is false when no program took it, and `tries` says how each ended. */
export async function showFolder(
  folder: string,
  platform: string,
  run: AttemptRunner,
): Promise<{ readonly opened: boolean; readonly tries: readonly ShowTry[] }> {
  const { tries, selected } = await inTurn(folderAttemptsFor(platform, folder), run);
  return { opened: selected !== undefined, tries };
}

/** Runs attempts in turn until one works: every try, and whether the one that worked selects. */
export async function inTurn(attempts: readonly Attempt[], run: AttemptRunner): Promise<Showing> {
  const tries: ShowTry[] = [];
  for (const attempt of attempts) {
    const tried = await run(attempt);
    tries.push(tried);
    const worked = tried.exit === 0 || (attempt.anyExit === true && tried.exit !== undefined);
    if (worked) return { tries, selected: attempt.selects };
  }
  return { tries };
}

/**
 * Runs one attempt as a child process, with `env` as its whole environment,
 * and keeps the first 2,000 characters of what it writes to its error output.
 * It is done when the program exits: a file manager it started may keep the
 * output open long after.
 */
export function runAttempt(
  attempt: Attempt,
  env: Readonly<Record<string, string>>,
  limitMs: number = SHOW_LIMIT_MS,
): Promise<ShowTry> {
  const { program } = attempt;
  const args = [...attempt.args];
  return new Promise((resolve) => {
    let said = "";
    let ended = false;
    const end = (tried: ShowTry): void => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      child.stderr?.destroy();
      resolve(tried);
    };
    const child = spawn(program, args, { env, stdio: ["ignore", "ignore", "pipe"] });
    child.stderr?.setEncoding("utf8").on("data", (piece: string) => {
      said = (said + piece).slice(0, 2000);
    });
    const timer = setTimeout(() => {
      child.kill();
      end({ program, args, problem: `ended after ${limitMs / 1000} s` });
    }, limitMs);
    child.once("error", (error: NodeJS.ErrnoException) =>
      end({ program, args, problem: error.code ?? error.message }),
    );
    child.once("exit", (code) => {
      const finish = (): void => {
        const problem = said.trim();
        end({
          program,
          args,
          ...(code === null ? {} : { exit: code }),
          ...(problem === "" ? {} : { problem }),
        });
      };
      // What it wrote last may still be on its way; a child of its own holding the output open is not waited for.
      const grace = setTimeout(finish, 200);
      child.stderr?.once("end", () => {
        clearTimeout(grace);
        finish();
      });
    });
  });
}
