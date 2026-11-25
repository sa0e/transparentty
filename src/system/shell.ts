/**
 * The shell `run_command` runs commands in, found once when the harness
 * starts (ADR-0058). Linux and macOS have bash. Windows has none of its own:
 * there it is Git for Windows' bash, found from `git.exe` on the `PATH` or
 * where Git's installer puts it, and never `System32\bash.exe`, which starts
 * WSL's Linux, a system of its own, instead of running a command here.
 */

import { existsSync } from "node:fs";
import { win32 } from "node:path";
import { BASH, type CommandShell } from "../tools/run-command.ts";

type Environment = Readonly<Record<string, string | undefined>>;

/** What the model is told when Windows has no Git Bash, so it can tell the user. */
export const NO_GIT_BASH =
  "Commands run in Git Bash on Windows, and Git Bash was not found: install Git for Windows " +
  "(https://git-scm.com/download/win), then start transparentty again.";

/** The shell for a system, as `process.platform` names it. */
export function commandShell(
  platform: string,
  env: Environment,
  exists: (file: string) => boolean = existsSync,
): CommandShell {
  if (platform !== "win32") return BASH;
  const program = findGitBash(env, exists);
  return program === undefined
    ? { program: undefined, name: "Git Bash", missing: NO_GIT_BASH, ends: "tree" }
    : { program, name: `Git Bash (${program})`, ends: "tree" };
}

/** Git Bash's `bash.exe`: beside the `git.exe` on the `PATH`, else where Git installs; `undefined` when none is there. */
export function findGitBash(
  env: Environment,
  exists: (file: string) => boolean,
): string | undefined {
  const { join } = win32;
  // Git puts `git.exe` in `cmd`, `bin` or `mingw64\bin`; its bash is in `bin`.
  const besideGit = (variable(env, "PATH") ?? "")
    .split(win32.delimiter)
    .filter((folder) => folder !== "" && exists(join(folder, "git.exe")))
    .flatMap((folder) => [
      join(folder, "bash.exe"),
      join(folder, "..", "bin", "bash.exe"),
      join(folder, "..", "..", "bin", "bash.exe"),
    ]);
  const installed = ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"].flatMap((name) => {
    const folder = variable(env, name);
    return folder === undefined ? [] : [join(folder, "Git", "bin", "bash.exe")];
  });
  const local = variable(env, "LOCALAPPDATA");
  const forTheUser = local === undefined ? [] : [join(local, "Programs", "Git", "bin", "bash.exe")];
  const system = `${(variable(env, "SystemRoot") ?? "C:\\Windows").toLowerCase()}\\`;
  return [...besideGit, ...installed, ...forTheUser].find(
    (file) => !file.toLowerCase().startsWith(system) && exists(file),
  );
}

/** A variable by its name in any case, as Windows reads them: its `PATH` is often `Path`. */
function variable(env: Environment, name: string): string | undefined {
  const wanted = name.toLowerCase();
  const found = Object.entries(env).find(([key]) => key.toLowerCase() === wanted)?.[1];
  return found === undefined || found.trim() === "" ? undefined : found;
}
