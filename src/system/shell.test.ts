import { describe, expect, test } from "bun:test";
import { BASH } from "../tools/run-command.ts";
import { commandShell, findGitBash, NO_GIT_BASH } from "./shell.ts";

/** A stand-in for the disk: only these files exist, in any case, as on Windows. */
const only =
  (...files: string[]) =>
  (file: string): boolean =>
    files.some((each) => each.toLowerCase() === file.toLowerCase());

describe("commandShell", () => {
  test("is bash on Linux and macOS, ended by its process group", () => {
    expect(commandShell("linux", {})).toBe(BASH);
    expect(commandShell("darwin", {})).toBe(BASH);
  });

  test("is Git Bash on Windows, named with its path, ended by its tree", () => {
    const bash = "C:\\Program Files\\Git\\bin\\bash.exe";
    expect(commandShell("win32", { ProgramFiles: "C:\\Program Files" }, only(bash))).toEqual({
      program: bash,
      name: `Git Bash (${bash})`,
      ends: "tree",
    });
  });

  test("says what to install when Windows has no Git Bash", () => {
    expect(commandShell("win32", {}, only())).toEqual({
      program: undefined,
      name: "Git Bash",
      missing: NO_GIT_BASH,
      ends: "tree",
    });
  });
});

describe("findGitBash", () => {
  test("finds bash in the bin folder beside the cmd folder that holds git.exe on the Path", () => {
    const git = "D:\\Tools\\Git\\cmd\\git.exe";
    const bash = "D:\\Tools\\Git\\bin\\bash.exe";
    expect(
      findGitBash({ Path: "C:\\Windows\\System32;D:\\Tools\\Git\\cmd" }, only(git, bash)),
    ).toBe(bash);
  });

  test("finds it where Git's installer puts it, for everyone or for the user", () => {
    const everyone = "C:\\Program Files\\Git\\bin\\bash.exe";
    expect(findGitBash({ ProgramFiles: "C:\\Program Files" }, only(everyone))).toBe(everyone);
    const user = "C:\\Users\\o\\AppData\\Local\\Programs\\Git\\bin\\bash.exe";
    expect(findGitBash({ LOCALAPPDATA: "C:\\Users\\o\\AppData\\Local" }, only(user))).toBe(user);
  });

  test("never takes WSL's bash.exe in the system's own folder", () => {
    const wsl = "C:\\Windows\\System32\\bash.exe";
    const env = { PATH: "C:\\Windows\\System32", SystemRoot: "C:\\Windows" };
    expect(findGitBash(env, only("C:\\Windows\\System32\\git.exe", wsl))).toBeUndefined();
  });
});
