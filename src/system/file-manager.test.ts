/**
 * Showing a file: the attempts are checked as data, the order with a
 * stand-in runner, and `runAttempt` with real programs that touch nothing,
 * bash and a name that is not installed. No file manager is ever called.
 */

import { describe, expect, test } from "bun:test";
import { posixDescribe } from "../../test/fixtures/system.ts";
import type { ShowTry } from "../core/agent-event.ts";
import {
  type Attempt,
  attemptsFor,
  folderAttemptsFor,
  gvariantString,
  runAttempt,
  showFile,
  showFolder,
} from "./file-manager.ts";

const FILE = "/home/someone/.local/share/transparentty/sessions/demo/2026-11-16-ab12cd.jsonl";
const { PATH = "" } = process.env;

describe("attemptsFor", () => {
  test("on Linux, asks the file manager over the session bus, then opens the folder", () => {
    const [showItems, folder] = attemptsFor("linux", FILE);
    expect(showItems).toEqual({
      program: "gdbus",
      args: [
        "call",
        "--session",
        "--dest",
        "org.freedesktop.FileManager1",
        "--object-path",
        "/org/freedesktop/FileManager1",
        "--method",
        "org.freedesktop.FileManager1.ShowItems",
        `['file://${FILE}']`,
        "''",
      ],
      selects: true,
    });
    expect(folder).toEqual({
      program: "xdg-open",
      args: ["/home/someone/.local/share/transparentty/sessions/demo"],
      selects: false,
    });
  });

  test("the file's address is encoded, so a space or a quote cannot end its argument", () => {
    const [showItems] = attemptsFor("linux", "/tmp/it's a test/x.jsonl");
    expect(showItems?.args[8]).toBe(String.raw`['file:///tmp/it\'s%20a%20test/x.jsonl']`);
  });

  test("on macOS, Finder reveals it; on Windows, Explorer selects it whatever it exits with", () => {
    expect(attemptsFor("darwin", FILE)).toEqual([
      { program: "open", args: ["-R", FILE], selects: true },
    ]);
    expect(attemptsFor("win32", String.raw`C:\Users\me\x.jsonl`)).toEqual([
      {
        program: "explorer",
        args: [String.raw`/select,C:\Users\me\x.jsonl`],
        selects: true,
        anyExit: true,
      },
    ]);
  });

  test("any other system is treated as Linux", () => {
    expect(attemptsFor("freebsd", FILE).map(({ program }) => program)).toEqual([
      "gdbus",
      "xdg-open",
    ]);
  });
});

describe("folderAttemptsFor", () => {
  const FOLDER = "/home/someone/Projects/it's here";

  test("on Linux, asks the file manager to open the folder itself, then hands it to xdg-open", () => {
    const [showFolders, opener] = folderAttemptsFor("linux", FOLDER);
    expect(showFolders?.program).toBe("gdbus");
    expect(showFolders?.args.slice(7)).toEqual([
      "org.freedesktop.FileManager1.ShowFolders",
      String.raw`['file:///home/someone/Projects/it\'s%20here']`,
      "''",
    ]);
    expect(opener).toEqual({ program: "xdg-open", args: [FOLDER], selects: false });
  });

  test("on macOS, open; on Windows, Explorer whatever it exits with; anything else as Linux", () => {
    expect(folderAttemptsFor("darwin", FOLDER)).toEqual([
      { program: "open", args: [FOLDER], selects: false },
    ]);
    expect(folderAttemptsFor("win32", String.raw`C:\Users\me\work`)).toEqual([
      { program: "explorer", args: [String.raw`C:\Users\me\work`], selects: false, anyExit: true },
    ]);
    expect(folderAttemptsFor("freebsd", FOLDER).map(({ program }) => program)).toEqual([
      "gdbus",
      "xdg-open",
    ]);
  });
});

describe("gvariantString", () => {
  test("quotes the text and escapes backslashes and single quotes", () => {
    expect(gvariantString("")).toBe("''");
    expect(gvariantString("plain")).toBe("'plain'");
    expect(gvariantString(String.raw`a'b\c`)).toBe(String.raw`'a\'b\\c'`);
  });
});

/** A runner that answers each program as told, and records what it was asked to run. */
function standIn(answers: Readonly<Record<string, Omit<ShowTry, "program" | "args">>>) {
  const asked: Attempt[] = [];
  const run = async (attempt: Attempt): Promise<ShowTry> => {
    asked.push(attempt);
    return { program: attempt.program, args: attempt.args, ...answers[attempt.program] };
  };
  return { asked, run };
}

describe("showFile", () => {
  test("stops at the first attempt that works, the file selected", async () => {
    const { asked, run } = standIn({ gdbus: { exit: 0 } });
    const showing = await showFile(FILE, "linux", run);
    expect(showing.selected).toBe(true);
    expect(showing.tries.map(({ program }) => program)).toEqual(["gdbus"]);
    expect(asked).toHaveLength(1);
  });

  test("opens the folder when no file manager answers, and says the file is not selected", async () => {
    const problem = "Error: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: no such name";
    const { run } = standIn({ gdbus: { exit: 1, problem }, "xdg-open": { exit: 0 } });
    expect(await showFile(FILE, "linux", run)).toEqual({
      selected: false,
      tries: [
        { program: "gdbus", args: attemptsFor("linux", FILE)[0]?.args ?? [], exit: 1, problem },
        { program: "xdg-open", args: [FILE.slice(0, FILE.lastIndexOf("/"))], exit: 0 },
      ],
    });
  });

  test("gives every try and no selection when nothing works", async () => {
    const { run } = standIn({ gdbus: { problem: "ENOENT" }, "xdg-open": { exit: 4 } });
    const showing = await showFile(FILE, "linux", run);
    expect(showing.selected).toBeUndefined();
    expect(showing.tries.map(({ problem, exit }) => problem ?? exit)).toEqual(["ENOENT", 4]);
  });

  test("on Windows a non-zero exit counts as shown, but a program that never started does not", async () => {
    expect(
      (await showFile("C:\\x", "win32", standIn({ explorer: { exit: 1 } }).run)).selected,
    ).toBe(true);
    const missing = await showFile(
      "C:\\x",
      "win32",
      standIn({ explorer: { problem: "ENOENT" } }).run,
    );
    expect(missing.selected).toBeUndefined();
  });
});

posixDescribe("runAttempt", () => {
  const bash = (script: string): Attempt => ({
    program: "bash",
    args: ["-c", script],
    selects: true,
  });

  test("gives the exit code, and what the program wrote to its error output", async () => {
    expect(await runAttempt(bash("echo 'no such name' >&2; exit 3"), { PATH })).toEqual({
      program: "bash",
      args: ["-c", "echo 'no such name' >&2; exit 3"],
      exit: 3,
      problem: "no such name",
    });
  });

  test("a program that exits cleanly and quietly has no problem", async () => {
    expect(await runAttempt(bash("exit 0"), { PATH })).toEqual({
      program: "bash",
      args: ["-c", "exit 0"],
      exit: 0,
    });
  });

  test("a program that is not installed gives the system's code", async () => {
    const tried = await runAttempt(
      { program: "transparentty-no-such-program", args: [], selects: true },
      { PATH },
    );
    expect(tried).toEqual({
      program: "transparentty-no-such-program",
      args: [],
      problem: "ENOENT",
    });
  });

  test("a program that runs past the limit is ended, and says so", async () => {
    const tried = await runAttempt(bash("sleep 5"), { PATH }, 50);
    expect(tried.exit).toBeUndefined();
    expect(tried.problem).toBe("ended after 0.05 s");
  });

  test("is done when the program exits, even if a child of its own keeps the output open", async () => {
    const began = Date.now();
    const tried = await runAttempt(bash("sleep 3 >&2 & exit 0"), { PATH }, 2000);
    expect(tried.exit).toBe(0);
    expect(Date.now() - began).toBeLessThan(1500);
  });

  test("the program gets only the environment it is given", async () => {
    const tried = await runAttempt(bash('echo "[$ANTHROPIC_API_KEY][$GIVEN]" >&2'), {
      PATH,
      GIVEN: "yes",
    });
    expect(tried.problem).toBe("[][yes]");
  });
});

describe("showFolder", () => {
  test("stops at the first attempt that works", async () => {
    const { asked, run } = standIn({ gdbus: { exit: 0 } });
    const opening = await showFolder("/home/a", "linux", run);
    expect(opening.opened).toBe(true);
    expect(opening.tries.map(({ program }) => program)).toEqual(["gdbus"]);
    expect(asked).toHaveLength(1);
  });

  test("hands the folder to xdg-open when no file manager answers, and says when nothing took it", async () => {
    const fallback = standIn({
      gdbus: { exit: 1, problem: "ServiceUnknown" },
      "xdg-open": { exit: 0 },
    });
    const opened = await showFolder("/home/a", "linux", fallback.run);
    expect(opened.opened).toBe(true);
    expect(opened.tries.map(({ program, exit }) => [program, exit])).toEqual([
      ["gdbus", 1],
      ["xdg-open", 0],
    ]);
    const none = standIn({ gdbus: { problem: "ENOENT" }, "xdg-open": { problem: "ENOENT" } });
    const failed = await showFolder("/home/a", "linux", none.run);
    expect(failed.opened).toBe(false);
    expect(failed.tries.map(({ problem }) => problem)).toEqual(["ENOENT", "ENOENT"]);
  });
});
