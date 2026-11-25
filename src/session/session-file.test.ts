import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { closeSync, openSync, writeSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expectMode } from "../../test/fixtures/system.ts";
import type { AgentEvent } from "../core/agent-event.ts";
import { createEventLog } from "../core/event-log.ts";
import {
  createSessionFile,
  lineWriter,
  newSessionId,
  projectFolderName,
  sessionsFolderOf,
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

    await expectMode(folder, 0o700);
    await expectMode(opened.file, 0o600);
  });

  test("never writes into a file that is there already", () => {
    createSessionFile(base, "/p/app", "s1", () => {});
    expect(() => createSessionFile(base, "/p/app", "s1", () => {})).toThrow("EEXIST");
  });

  test("closes its file once, so closing after a failed write leaves the next file opened alone", async () => {
    const failures: WriteFailure[] = [];
    const opened = createSessionFile(base, "/p/app", "s1", (failure) => failures.push(failure));
    // A number JSON cannot write makes the first write fail.
    const unwritable = { id: 1, time: 0, kind: "server_started", host: "h", port: 1n };
    opened.follow(createEventLog(() => 0, [unwritable as unknown as AgentEvent]));
    await Promise.resolve();
    expect(failures).toHaveLength(1);

    // The system hands the next file the lowest free number: the one the failure closed.
    const other = openSync(join(base, "other"), "w");
    opened.close();
    expect(() => writeSync(other, "still open")).not.toThrow();
    closeSync(other);
  });

  test("keeps a chat, with no project, under chats/ (ADR-0054)", () => {
    expect(sessionsFolderOf(base, undefined)).toBe(join(base, "chats"));
    expect(createSessionFile(base, undefined, "c1", () => {}).file).toBe(
      join(base, "chats", "c1.jsonl"),
    );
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
