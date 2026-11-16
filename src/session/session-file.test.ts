import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEventLog } from "../core/event-log.ts";
import {
  createSessionFile,
  lineWriter,
  newSessionId,
  projectFolderName,
  type WriteFailure,
} from "./session-file.ts";

let base: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-sessions-")));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const lines = async (file: string) =>
  (await readFile(file, "utf8"))
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));

describe("newSessionId", () => {
  test("is the time in UTC, safe in a file name, and four random characters", () => {
    const random = Buffer.from([0x01, 0x02, 0x03]);
    expect(newSessionId(new Date("2026-11-15T14:05:09.123Z"), random)).toBe(
      "2026-11-15T14-05-09Z-1eyr",
    );
    expect(newSessionId(new Date("2026-11-15T14:05:09Z"), Buffer.from([0, 0, 0]))).toBe(
      "2026-11-15T14-05-09Z-0000",
    );
  });
});

describe("projectFolderName", () => {
  test("is the folder's name and six characters of a hash of its path", () => {
    expect(projectFolderName("/home/me/Projects/transparentty")).toMatch(
      /^transparentty-[0-9a-f]{6}$/,
    );
    expect(projectFolderName("/a/app")).not.toBe(projectFolderName("/b/app"));
    expect(projectFolderName("/home/me/my project")).toMatch(/^my_project-[0-9a-f]{6}$/);
    expect(projectFolderName("/")).toMatch(/^root-[0-9a-f]{6}$/);
  });
});

describe("createSessionFile", () => {
  test("writes the events already in the log, then each as it is appended, one to a line", async () => {
    const log = createEventLog(() => 5);
    log.append({ kind: "server_started", host: "h", port: 1 });
    const opened = createSessionFile(base, "/p/app", "s1", () => {});
    opened.follow(log);
    log.append({ kind: "session_started", session: "s1", file: opened.file });

    expect(opened.file).toBe(join(base, projectFolderName("/p/app"), "s1.jsonl"));
    expect(await lines(opened.file)).toEqual([
      { id: 1, time: 5, kind: "server_started", host: "h", port: 1 },
      { id: 2, time: 5, kind: "session_started", session: "s1", file: opened.file },
    ]);
  });

  test("keeps the folder and the file to their owner", async () => {
    const opened = createSessionFile(base, "/p/app", "s1", () => {});
    const folder = join(base, projectFolderName("/p/app"));

    expect((await stat(folder)).mode & 0o777).toBe(0o700);
    expect((await stat(opened.file)).mode & 0o777).toBe(0o600);
  });

  test("never writes into a file that is there already", () => {
    createSessionFile(base, "/p/app", "s1", () => {});
    expect(() => createSessionFile(base, "/p/app", "s1", () => {})).toThrow("EEXIST");
  });

  test("closes its file once after a write fails, since the system soon reuses the number", async () => {
    const closes = spyOn(fs, "closeSync");
    const writes = spyOn(fs, "writeSync").mockImplementation(() => {
      throw Object.assign(new Error("full"), { code: "ENOSPC" });
    });
    try {
      const log = createEventLog(() => 0);
      const failures: WriteFailure[] = [];
      const opened = createSessionFile(base, "/p/app", "s1", (failure) => failures.push(failure));
      opened.follow(log);
      log.append({ kind: "server_started", host: "h", port: 1 });
      await Promise.resolve();
      opened.close();

      expect(failures).toEqual([{ code: "ENOSPC", after: 0 }]);
      expect(closes).toHaveBeenCalledTimes(1);
    } finally {
      writes.mockRestore();
      closes.mockRestore();
    }
  });
});

describe("lineWriter", () => {
  test("stops at the first write that fails, and says so once, after the append", async () => {
    const log = createEventLog(() => 0);
    const written: string[] = [];
    const failures: WriteFailure[] = [];
    const write = lineWriter(
      (line) => {
        if (written.length === 1) throw Object.assign(new Error("full"), { code: "ENOSPC" });
        written.push(line);
      },
      (failure) => failures.push(failure),
    );
    log.subscribe(write);
    log.append({ kind: "server_started", host: "h", port: 1 });
    log.append({ kind: "server_started", host: "h", port: 2 });
    log.append({ kind: "server_started", host: "h", port: 3 });

    expect(failures).toEqual([]);
    await Promise.resolve();
    expect(failures).toEqual([{ code: "ENOSPC", after: 1 }]);
    expect(written).toHaveLength(1);
  });
});
