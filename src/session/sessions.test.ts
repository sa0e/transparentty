import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFile,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "../core/agent-event.ts";
import { createEventLog } from "../core/event-log.ts";
import { createSessionFile, sessionsFolderOf } from "./session-file.ts";
import { listSessions, loadSession, lockSession, trySessions } from "./sessions.ts";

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

  test("lists a link that leads nowhere, and lines that lack what a summary reads, as unreadable", async () => {
    save("good", [conversation(1), prompt(2, "Kept")]);
    const folder = sessionsFolderOf(base, PROJECT);
    await symlink(join(base, "moved-away.jsonl"), join(folder, "gone.jsonl"));
    await writeFile(
      join(folder, "edited.jsonl"),
      '{"id":1,"time":0,"kind":"prompt_submitted","source":"client"}\n',
    );

    const listed = listSessions(base, PROJECT, undefined);
    expect(listed.map(({ session, unreadable }) => [session, unreadable === true]).sort()).toEqual([
      ["edited", true],
      ["gone", true],
      ["good", false],
    ]);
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

  test("locks a project's first session, before its folder exists", async () => {
    const release = lockSession(base, "/p/first", "s1", 100, () => true);

    expect(release).toBeDefined();
    expect(await readFile(join(sessionsFolderOf(base, "/p/first"), "s1.lock"), "utf8")).toBe(
      "100\n",
    );
  });

  test("takes over an empty lock, though a signal to process 0 always answers", async () => {
    save("s1", [conversation(1)]);
    const lock = join(sessionsFolderOf(base, PROJECT), "s1.lock");
    await writeFile(lock, "");
    // As the system answers: `kill(0, 0)` reaches the caller's own process group.
    const alive = (pid: number): boolean => pid === 0;

    expect(lockSession(base, PROJECT, "s1", 100, alive)).toBeDefined();
    expect(await readFile(lock, "utf8")).toBe("100\n");
  });
});

describe("trySessions", () => {
  test("tries every saved session that holds a call, counts what differs, and skips one that cannot be read", async () => {
    const call = (id: number, parent: number): AgentEvent => ({
      id,
      time: 0,
      kind: "model_call_started",
      provider: "p",
      model: "m",
      maxTokens: 1,
      settings: {},
      reasoning: "never",
      parent,
    });
    const reply = (id: number, event: object): AgentEvent =>
      ({ id, time: 0, kind: "reply", event, parent: 3 }) as AgentEvent;
    save("with-call", [
      {
        id: 1,
        time: 0,
        kind: "tools_available",
        tools: [
          {
            name: "read_file",
            description: "r",
            inputSchema: {},
            readOnly: true,
            argument: "path",
          },
        ],
        folder: "/work",
        resultChars: 1,
        searchSeconds: 1,
        commandSeconds: 1,
        withheldFromCommands: [],
        secretsMasked: [],
      },
      prompt(2, "Read it"),
      call(3, 2),
      reply(4, { type: "message_start", id: "m", model: "m", usage: {} }),
      reply(5, {
        type: "block_start",
        index: 0,
        block: { type: "tool_call", callId: "c", name: "read_file", input: "" },
      }),
      reply(6, { type: "tool_input_delta", index: 0, text: '{"path": ".env.local"}' }),
      reply(7, { type: "block_stop", index: 0 }),
      reply(8, { type: "message_end" }),
      {
        id: 9,
        time: 0,
        kind: "reply_completed",
        stop: "tool",
        stopReason: "tool_use",
        model: "m",
        usage: {},
        parent: 3,
      },
      { id: 10, time: 0, kind: "tool_run_started", item: 5, name: "read_file", parent: 3 },
    ]);
    save("no-calls", [conversation(1), prompt(2, "hi")]);
    const broken = save("broken", [conversation(1)]);
    await appendFile(broken, "not an event\n");

    const tried = trySessions(base, PROJECT, [{ id: "no-secrets", effect: "deny", path: ".env*" }]);

    expect(tried).toMatchObject({ calls: 1, differ: 1, unreadable: 1 });
    expect(tried.sessions).toMatchObject([
      {
        session: "with-call",
        title: "Read it",
        calls: [{ item: 5, fromInput: true, happened: { kind: "ran" }, differs: true }],
      },
    ]);
  });
});
