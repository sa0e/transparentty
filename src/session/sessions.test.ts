import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFile, mkdtemp, readFile, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "../core/agent-event.ts";
import { createEventLog } from "../core/event-log.ts";
import { createSessionFile, sessionsFolderOf } from "./session-file.ts";
import { listSessions, loadSession, lockSession } from "./sessions.ts";

let base: string;
const PROJECT = "/p/app";

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-saved-")));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** Writes a session's events to its file, one a line, as a run would. */
function save(session: string, events: readonly AgentEvent[]): string {
  const log = createEventLog(() => 0, events);
  const file = createSessionFile(base, PROJECT, session, () => {});
  file.follow(log);
  file.close();
  return file.file;
}

const prompt = (id: number, text: string, time = 0): AgentEvent => ({
  id,
  time,
  kind: "prompt_submitted",
  text,
  source: "client",
});
const conversation = (id: number, time = 0): AgentEvent => ({
  id,
  time,
  kind: "conversation_started",
  provider: "p",
  model: "m",
});

describe("loadSession", () => {
  test("reads a session back, every line an event", () => {
    save("s1", [conversation(1), prompt(2, "hi")]);
    const loaded = loadSession(base, PROJECT, "s1");
    expect(loaded).toMatchObject({ lostLine: false });
    expect(typeof loaded === "string" ? [] : loaded.events.map(({ id }) => id)).toEqual([1, 2]);
  });

  test("leaves out a half-written last line, and keeps the bytes of the whole ones", async () => {
    const file = save("s1", [conversation(1)]);
    const whole = (await readFile(file)).length;
    await appendFile(file, '{"id":2,"time":0,"ki');
    expect(loadSession(base, PROJECT, "s1")).toMatchObject({ keep: whole, lostLine: true });
  });

  test("refuses a file with a broken line in its middle, or ids out of order, and names a missing one", async () => {
    const file = save("s1", [conversation(1)]);
    await appendFile(file, "not an event\n");
    expect(loadSession(base, PROJECT, "s1")).toBe("unreadable_session");
    const skipping = save("s2", [conversation(1)]);
    await appendFile(skipping, `${JSON.stringify(prompt(3, "skips an id"))}\n`);
    expect(loadSession(base, PROJECT, "s2")).toBe("unreadable_session");
    expect(loadSession(base, PROJECT, "nothing")).toBe("unknown_session");
  });
});

describe("createSessionFile, opened again", () => {
  test("cuts a half-written last line, then adds each event after the loaded ones", async () => {
    const file = save("s1", [conversation(1)]);
    await appendFile(file, '{"id":2,"time":0,"ki');
    const loaded = loadSession(base, PROJECT, "s1");
    if (typeof loaded === "string") throw new Error(loaded);
    const log = createEventLog(() => 0, loaded.events);
    const again = createSessionFile(base, PROJECT, "s1", () => {}, loaded.keep);
    again.follow(log, loaded.events.length);
    log.append({ kind: "prompt_submitted", text: "again", source: "client" }, 1);
    again.close();

    const reread = loadSession(base, PROJECT, "s1");
    expect(reread).toMatchObject({ lostLine: false });
    expect(typeof reread === "string" ? [] : reread.events.map(({ kind }) => kind)).toEqual([
      "conversation_started",
      "prompt_submitted",
    ]);
  });
});

describe("listSessions", () => {
  test("lists every session, most recently used first, the open one marked, an unreadable one kept", async () => {
    save("old", [conversation(1, 100), prompt(2, "The first", 200)]);
    save("new", [conversation(1, 300), prompt(2, "The second", 400)]);
    const broken = save("broken", [conversation(1)]);
    await appendFile(broken, "not an event\n");
    await utimes(broken, 0, 0);

    const listed = listSessions(base, PROJECT, "old");
    expect(listed.map(({ session, title, open }) => [session, title, open])).toEqual([
      ["new", "The second", false],
      ["old", "The first", true],
      ["broken", "", false],
    ]);
    expect(listed[2]).toMatchObject({ unreadable: true });
    expect(listed[0]?.bytes).toBeGreaterThan(0);
    expect(listSessions(base, "/no/sessions/yet", undefined)).toEqual([]);
  });
});

describe("lockSession", () => {
  test("keeps a second process off, takes over a lock whose process is gone, and gives it back", async () => {
    save("s1", [conversation(1)]);
    const lock = join(sessionsFolderOf(base, PROJECT), "s1.lock");
    const release = lockSession(base, PROJECT, "s1", 100, () => true);
    expect(release).toBeDefined();
    expect(await readFile(lock, "utf8")).toBe("100\n");

    expect(lockSession(base, PROJECT, "s1", 200, () => true)).toBeUndefined();
    const takenOver = lockSession(base, PROJECT, "s1", 200, () => false);
    expect(await readFile(lock, "utf8")).toBe("200\n");

    takenOver?.();
    await expect(readFile(lock, "utf8")).rejects.toThrow();
    await writeFile(lock, "300\n");
    expect(lockSession(base, PROJECT, "s1", 300, () => true)).toBeDefined();
  });
});
