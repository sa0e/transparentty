import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expectMode, linkTest, posixTest, WINDOWS } from "../../test/fixtures/system.ts";
import type { AgentEvent } from "../core/agent-event.ts";
import { createEventLog } from "../core/event-log.ts";
import { createSessionFile, sessionsFolderOf } from "./session-file.ts";
import {
  archiveSession,
  deleteClosedSession,
  listClosedSessions,
  listEveryClosedSession,
  listEverySession,
  listSessions,
  loadSession,
  lockedElsewhere,
  lockSession,
  nameSession,
  placeOfSession,
  sessionFileOf,
  sessionNameOf,
  trySessions,
  unarchiveSession,
} from "./sessions.ts";

let base: string;
const PROJECT = "/p/app";
/** The place of the project's sessions under this test's sessions folder. */
const at = (): string => sessionsFolderOf(base, PROJECT);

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
    const loaded = loadSession(at(), "s1");
    expect(loaded).toMatchObject({ lostLine: false });
    expect(typeof loaded === "string" ? [] : loaded.events.map(({ id }) => id)).toEqual([1, 2]);
  });

  test("leaves out a half-written last line, and keeps the bytes of the whole ones", async () => {
    const file = save("s1", [conversation(1)]);
    const whole = (await readFile(file)).length;
    await appendFile(file, '{"id":2,"time":0,"ki');
    expect(loadSession(at(), "s1")).toMatchObject({ keep: whole, lostLine: true });
  });

  test("refuses a file with a broken line in its middle, or ids out of order, and names a missing one", async () => {
    const file = save("s1", [conversation(1)]);
    await appendFile(file, "not an event\n");
    expect(loadSession(at(), "s1")).toBe("unreadable_session");
    const skipping = save("s2", [conversation(1)]);
    await appendFile(skipping, `${JSON.stringify(prompt(3, "skips an id"))}\n`);
    expect(loadSession(at(), "s2")).toBe("unreadable_session");
    expect(loadSession(at(), "nothing")).toBe("unknown_session");
  });
});

describe("createSessionFile, opened again", () => {
  test("cuts a half-written last line, then adds each event after the loaded ones", async () => {
    const file = save("s1", [conversation(1)]);
    await appendFile(file, '{"id":2,"time":0,"ki');
    const loaded = loadSession(at(), "s1");
    if (typeof loaded === "string") throw new Error(loaded);
    const log = createEventLog(() => 0, loaded.events);
    const again = createSessionFile(base, PROJECT, "s1", () => {}, loaded.keep);
    again.follow(log, loaded.events.length);
    log.append({ kind: "prompt_submitted", text: "again", source: "client" }, 1);
    again.close();

    const reread = loadSession(at(), "s1");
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

    const listed = listSessions(at(), "old");
    expect(listed.map(({ session, title, open }) => [session, title, open])).toEqual([
      ["new", "The second", false],
      ["old", "The first", true],
      ["broken", "", false],
    ]);
    expect(listed[2]).toMatchObject({ unreadable: true });
    expect(listed[0]?.bytes).toBeGreaterThan(0);
    expect(listSessions(sessionsFolderOf(base, "/no/sessions/yet"), undefined)).toEqual([]);
  });

  linkTest(
    "lists a link whose file is gone as unreadable, with no size, and throws nothing",
    async () => {
      save("real", [conversation(1, 100), prompt(2, "Here", 200)]);
      await symlink(join(base, "gone.jsonl"), join(at(), "dangling.jsonl"));

      const listed = listSessions(at(), undefined);
      expect(listed.map(({ session, unreadable }) => [session, unreadable === true])).toEqual([
        ["dangling", true],
        ["real", false],
      ]);
      expect(listed[0]?.bytes).toBe(0);
      expect(listEverySession(base, undefined)).toHaveLength(2);
    },
  );
});

describe("lockSession", () => {
  test("keeps a second process off, takes over a lock whose process is gone, and gives it back", async () => {
    save("s1", [conversation(1)]);
    const lock = join(sessionsFolderOf(base, PROJECT), "s1.lock");
    expect(lockSession(at(), "s1", 100, () => true).kind).toBe("taken");
    expect(await readFile(lock, "utf8")).toBe("100\n");

    expect(lockSession(at(), "s1", 200, () => true)).toEqual({ kind: "held" });
    const takenOver = lockSession(at(), "s1", 200, () => false);
    expect(await readFile(lock, "utf8")).toBe("200\n");

    if (takenOver.kind === "taken") takenOver.release();
    await expect(readFile(lock, "utf8")).rejects.toThrow();
    await writeFile(lock, "300\n");
    expect(lockSession(at(), "s1", 300, () => true).kind).toBe("taken");
  });

  // The system answers a signal to process 0, its own group, so `alive` says yes to every id here.
  test("locks a folder's first session, before its file has made the folder", async () => {
    expect(lockSession(at(), "s1", 100, () => true).kind).toBe("taken");
    expect(await readFile(join(at(), "s1.lock"), "utf8")).toBe("100\n");
    await expectMode(at(), 0o700);
  });

  test("takes over a lock left empty, which no process holds", async () => {
    await mkdir(at(), { recursive: true });
    await writeFile(join(at(), "s2.lock"), "");
    expect(lockSession(at(), "s2", 100, () => true).kind).toBe("taken");
    expect(await readFile(join(at(), "s2.lock"), "utf8")).toBe("100\n");
  });

  test("takes no lock, and throws nothing, where no lock can be made, and says why", async () => {
    const notAFolder = join(base, "a-file");
    await writeFile(notAFolder, "");
    // Windows says a path through a file is not found, where POSIX says a part of it is no folder.
    expect(lockSession(notAFolder, "s1", 100, () => false)).toEqual({
      kind: "none",
      why: `${join(notAFolder, "s1.lock")} cannot be written (${WINDOWS ? "ENOENT" : "ENOTDIR"})`,
    });
  });

  linkTest(
    "says why, and throws nothing, when a lock no process holds cannot be written over",
    async () => {
      await mkdir(at(), { recursive: true });
      // A link whose target's folder is missing: the lock is there, and a write through it fails.
      await symlink(join(at(), "gone", "s3.lock"), join(at(), "s3.lock"));
      expect(lockSession(at(), "s3", 100, () => false)).toEqual({
        kind: "none",
        why: `${join(at(), "s3.lock")} cannot be written (ENOENT)`,
      });
    },
  );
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

    const tried = trySessions(at(), [{ id: "no-secrets", effect: "deny", path: ".env*" }]);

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

describe("closing, reopening and deleting a session", () => {
  test("moves a closed session off the list into the archived folder, back again, and deletes one for good", async () => {
    save("s1", [conversation(1), prompt(2, "first")]);
    save("s2", [conversation(1), prompt(2, "second")]);

    const archived = archiveSession(at(), "s1");
    expect(archived).toBe(join(sessionsFolderOf(base, PROJECT), "archived", "s1.jsonl"));
    expect(listSessions(at(), undefined).map(({ session }) => session)).toEqual(["s2"]);
    expect(listClosedSessions(at()).map(({ session, title }) => [session, title])).toEqual([
      ["s1", "first"],
    ]);
    expect(archiveSession(at(), "s1")).toBeUndefined();

    expect(unarchiveSession(at(), "s1")).toBe(join(sessionsFolderOf(base, PROJECT), "s1.jsonl"));
    expect(listSessions(at(), undefined)).toHaveLength(2);

    archiveSession(at(), "s2");
    // Only a closed session is deleted.
    expect(deleteClosedSession(at(), "s1")).toBeUndefined();
    expect(deleteClosedSession(at(), "s2")).toBe(archived?.replace("s1", "s2"));
    expect(listClosedSessions(at())).toEqual([]);
  });

  test("says whether another running process holds a session's lock", () => {
    save("s1", [conversation(1)]);
    expect(lockedElsewhere(at(), "s1", 100, () => true)).toBe(false);
    lockSession(at(), "s1", 200, () => true);
    expect(lockedElsewhere(at(), "s1", 100, () => true)).toBe(true);
    expect(lockedElsewhere(at(), "s1", 100, () => false)).toBe(false);
    expect(lockedElsewhere(at(), "s1", 200, () => true)).toBe(false);
  });
});

describe("sessionFileOf", () => {
  test("finds a session's file on the strip, then in the archived folder once it is closed", () => {
    const file = save("s1", [conversation(1)]);
    expect(sessionFileOf(at(), "s1")).toBe(file);
    const archived = archiveSession(at(), "s1");
    expect(sessionFileOf(at(), "s1")).toBe(archived);
  });

  test("finds nothing for a session the project does not have", () => {
    save("s1", [conversation(1)]);
    expect(sessionFileOf(at(), "s2")).toBeUndefined();
    expect(sessionFileOf(sessionsFolderOf(base, "/p/other"), "s1")).toBeUndefined();
  });
});

describe("sessions of every folder (ADR-0034)", () => {
  /** Writes a session of another project, as a run in that folder would. */
  function saveIn(project: string, session: string, events: readonly AgentEvent[]): void {
    const log = createEventLog(() => 0, events);
    const file = createSessionFile(base, project, session, () => {});
    file.follow(log);
    file.close();
  }

  test("finds a session's place by its name alone, open or closed", () => {
    save("s1", [conversation(1)]);
    saveIn("/p/web", "w1", [conversation(1)]);
    expect(placeOfSession(base, "s1")).toBe(at());
    expect(placeOfSession(base, "w1")).toBe(sessionsFolderOf(base, "/p/web"));
    archiveSession(sessionsFolderOf(base, "/p/web"), "w1");
    expect(placeOfSession(base, "w1")).toBe(sessionsFolderOf(base, "/p/web"));
    expect(placeOfSession(base, "none")).toBeUndefined();
  });

  test("lists the sessions and the closed sessions of every folder, newest use first", () => {
    save("s1", [conversation(1, 10)]);
    saveIn("/p/web", "w1", [conversation(1, 20)]);
    saveIn("/p/web", "w2", [conversation(1, 5)]);
    archiveSession(sessionsFolderOf(base, "/p/web"), "w2");
    expect(listEverySession(base, "w1").map(({ session, open }) => [session, open])).toEqual([
      ["w1", true],
      ["s1", false],
    ]);
    expect(listEveryClosedSession(base).map(({ session }) => session)).toEqual(["w2"]);
  });

  test("finds and lists a chat under chats/, marked as one (ADR-0054)", () => {
    const log = createEventLog(
      () => 0,
      [{ id: 1, time: 30, kind: "chat_opened", session: "c1" }, conversation(2, 30)],
    );
    const file = createSessionFile(base, undefined, "c1", () => {});
    file.follow(log);
    file.close();
    save("s1", [conversation(1, 10)]);

    expect(placeOfSession(base, "c1")).toBe(join(base, "chats"));
    expect(listEverySession(base, undefined).map(({ session, chat }) => [session, chat])).toEqual([
      ["c1", true],
      ["s1", undefined],
    ]);
  });

  test("lists nothing when there is no sessions folder yet", () => {
    expect(listEverySession(join(base, "none"), undefined)).toEqual([]);
  });
});

describe("naming a session (ADR-0057)", () => {
  test("keeps a name beside its session, the user's alone, lists it, and takes it away", async () => {
    save("s1", [conversation(1), prompt(2, "first")]);
    const named = join(at(), "s1.name");

    expect(nameSession(at(), "s1", "Release notes")).toEqual({ file: named });
    expect(await readFile(named, "utf8")).toBe("Release notes\n");
    await expectMode(named, 0o600);
    expect(sessionNameOf(at(), "s1")).toBe("Release notes");
    expect(listSessions(at(), undefined)).toMatchObject([{ session: "s1", name: "Release notes" }]);
    expect(nameSession(at(), "s1", "Release notes")).toBe("no_change");
    expect(nameSession(at(), "s9", "Other")).toBe("unknown_session");

    expect(nameSession(at(), "s1", "")).toEqual({ file: named });
    expect(sessionNameOf(at(), "s1")).toBeUndefined();
    expect(listSessions(at(), undefined)[0]).not.toHaveProperty("name");
    expect(nameSession(at(), "s1", "")).toBe("no_change");
  });

  test("moves the name with its session when it is closed and reopened, and deletes it with it", async () => {
    save("s1", [conversation(1)]);
    nameSession(at(), "s1", "Notes");

    archiveSession(at(), "s1");
    expect(listClosedSessions(at())).toMatchObject([{ session: "s1", name: "Notes" }]);
    expect(nameSession(at(), "s1", "Old notes")).toEqual({
      file: join(at(), "archived", "s1.name"),
    });
    unarchiveSession(at(), "s1");
    expect(listSessions(at(), undefined)).toMatchObject([{ session: "s1", name: "Old notes" }]);

    archiveSession(at(), "s1");
    deleteClosedSession(at(), "s1");
    await expect(stat(join(at(), "archived", "s1.name"))).rejects.toThrow();
  });

  posixTest(
    "reads no name from a pipe, a large file or a broken one, writes over them, and says why it cannot",
    async () => {
      save("s1", [conversation(1)]);
      save("s2", [conversation(1)]);
      save("s3", [conversation(1)]);
      execFileSync("mkfifo", [join(at(), "s1.name")]);
      execFileSync("mkfifo", [join(at(), "s1.name.new")]);
      await writeFile(join(at(), "s2.name"), "x".repeat(2000));
      await mkdir(join(at(), "s3.name"));

      expect(sessionNameOf(at(), "s1")).toBeUndefined();
      expect(sessionNameOf(at(), "s2")).toBeUndefined();
      expect(nameSession(at(), "s1", "Piped")).toEqual({ file: join(at(), "s1.name") });
      expect(sessionNameOf(at(), "s1")).toBe("Piped");
      expect(nameSession(at(), "s3", "Folder")).toEqual({
        unwritable: `${join(at(), "s3.name")} cannot be written (EISDIR)`,
      });
    },
  );
});

describe("a named pipe where a session's file or lock should be", () => {
  posixTest(
    "is listed as unreadable, and a lock that is one is neither read nor taken over",
    async () => {
      await mkdir(at(), { recursive: true });
      execFileSync("mkfifo", [join(at(), "s1.jsonl")]);
      execFileSync("mkfifo", [join(at(), "s2.lock")]);

      expect(loadSession(at(), "s1")).toBe("unknown_session");
      expect(listSessions(at(), undefined)).toMatchObject([{ session: "s1", unreadable: true }]);
      expect(lockedElsewhere(at(), "s2", 100, () => true)).toBe(false);
      expect(lockSession(at(), "s2", 100, () => false)).toEqual({
        kind: "none",
        why: `${join(at(), "s2.lock")} is not a regular file`,
      });
    },
  );
});
