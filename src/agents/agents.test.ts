import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expectMode, posixTest } from "../../test/fixtures/system.ts";
import {
  checkAgent,
  deleteAgent,
  listAgents,
  memoryFileOf,
  moveOldProfiles,
  readAgent,
  readMemory,
  saveAgent,
  saveMemory,
} from "./agents.ts";

let base: string;
let user: string;
let project: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-agents-")));
  user = join(base, "user", "agents");
  project = join(base, "project");
  await mkdir(user, { recursive: true });
  await mkdir(join(project, ".transparentty", "profiles"), { recursive: true });
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const write = (folder: string, name: string, value: unknown) =>
  writeFile(
    join(folder, `${name}.json`),
    typeof value === "string" ? value : JSON.stringify(value),
  );

const at = (name: string) => ({ name, from: "yours" as const, file: `/a/${name}.json` });

describe("checkAgent", () => {
  test("takes a definition that fits, the provider and model only when given", () => {
    expect(checkAgent(at("reviewer"), '{"description": "Reviews", "prompt": "review"}')).toEqual({
      ok: true,
      agent: {
        name: "reviewer",
        from: "yours",
        file: "/a/reviewer.json",
        description: "Reviews",
        prompt: "review",
      },
    });
    const named = checkAgent(
      at("local"),
      JSON.stringify({
        description: "Local",
        prompt: "p",
        provider: "openai-compatible",
        model: "q",
      }),
    );
    expect(named).toMatchObject({ ok: true, agent: { provider: "openai-compatible", model: "q" } });
  });

  test("gives every problem at once: its shape, then its meaning", () => {
    expect(checkAgent(at("a"), "{ not json")).toMatchObject({
      ok: false,
      problems: [expect.stringContaining("It is not JSON")],
    });
    const shape = checkAgent(at("a"), JSON.stringify({ prompt: 3, colour: "red" }));
    expect(shape.ok).toBe(false);
    expect(shape.ok ? [] : shape.problems).toHaveLength(3);
    // A field of the wrong shape beside one whose meaning is wrong: both said.
    const both = checkAgent(
      at("a"),
      JSON.stringify({ description: "D", prompt: "p", model: "m", colour: "red" }),
    );
    expect(both.ok ? [] : both.problems).toEqual([
      '"colour" is not a field of this input',
      '"model" needs a "provider": a model is named within one',
    ]);
    expect(
      checkAgent(at("a"), JSON.stringify({ description: " ", prompt: "../secret", model: "m" })),
    ).toEqual({
      ok: false,
      file: "/a/a.json",
      problems: [
        '"description" must say what the agent is for',
        '"prompt" must be a prompt\'s name',
        '"model" needs a "provider": a model is named within one',
      ],
    });
  });

  test("takes rules for the tools that ask, each allow or deny, and refuses any other (ADR-0046)", () => {
    const rules = { write_file: "allow", run_command: "deny" };
    expect(
      checkAgent(at("coder"), JSON.stringify({ description: "Codes", prompt: "p", rules })),
    ).toMatchObject({ ok: true, agent: { rules } });
    const wrong = checkAgent(
      at("coder"),
      JSON.stringify({
        description: "",
        prompt: "p",
        rules: { read_file: "allow", edit_file: "yes" },
      }),
    );
    expect(wrong.ok ? [] : wrong.problems).toEqual([
      '"description" must say what the agent is for',
      '"rules" names read_file, which does not ask; the tools that ask are edit_file, write_file, run_command',
      '"rules.edit_file" must be "allow" or "deny"',
    ]);
    expect(
      checkAgent(at("coder"), JSON.stringify({ description: "D", prompt: "p", rules: ["x"] })),
    ).toMatchObject({
      ok: false,
      problems: [expect.stringContaining('"rules" must be an object')],
    });
  });
});

describe("readAgent and listAgents", () => {
  test("read the project's agent before yours, and list both, yours hidden by the project's marked", async () => {
    await write(join(project, ".transparentty", "profiles"), "reviewer", {
      description: "The project's reviewer",
      prompt: "review",
    });
    await write(user, "reviewer", { description: "My reviewer", prompt: "review" });
    await write(user, "notes", { description: "Takes notes", prompt: "notes" });
    await write(user, "broken", { prompt: "notes" });
    await writeFile(join(user, "README.md"), "not an agent");

    expect(readAgent(user, project, "reviewer")).toMatchObject({
      ok: true,
      agent: { description: "The project's reviewer" },
    });
    expect(readAgent(user, project, "broken")).toMatchObject({ ok: false });
    expect(readAgent(user, project, "missing")).toBeUndefined();
    expect(readAgent(user, project, "../user/agents/notes")).toBeUndefined();
    // Without a folder of yours, only the project's agents exist.
    expect(readAgent(undefined, project, "notes")).toBeUndefined();

    expect(
      listAgents(user, project).map(({ name, from, hidden, problems }) => ({
        name,
        from,
        ...(hidden === undefined ? {} : { hidden }),
        ...(problems === undefined ? {} : { problems: problems.length }),
      })),
    ).toEqual([
      { name: "reviewer", from: "project" },
      { name: "broken", from: "yours", problems: 1 },
      { name: "notes", from: "yours" },
      { name: "reviewer", from: "yours", hidden: true },
    ]);
    expect(listAgents(undefined, join(base, "nowhere"))).toEqual([]);
  });

  test("read and list only yours with no project, as in a chat (ADR-0054)", async () => {
    await write(join(project, ".transparentty", "profiles"), "reviewer", {
      description: "The project's reviewer",
      prompt: "review",
    });
    await write(user, "notes", { description: "Takes notes", prompt: "notes" });

    expect(readAgent(user, undefined, "notes")).toMatchObject({ ok: true });
    expect(readAgent(user, undefined, "reviewer")).toBeUndefined();
    expect(
      listAgents(user, undefined, { root: "/m", projectFolder: undefined }).map(
        ({ name, from, hidden, memory }) => ({ name, from, hidden, file: memory?.file }),
      ),
    ).toEqual([{ name: "notes", from: "yours", hidden: undefined, file: join("/m", "notes.md") }]);
  });
});

describe("memoryFileOf and readMemory", () => {
  test("keep a memory in the user's data folder, a project's agent under that project's folder there", async () => {
    expect(memoryFileOf("/m", "work-abc123", { name: "notes", from: "yours" })).toBe(
      join("/m", "notes.md"),
    );
    expect(memoryFileOf("/m", "work-abc123", { name: "reviewer", from: "project" })).toBe(
      join("/m", "projects", "work-abc123", "reviewer.md"),
    );
    expect(readMemory(join(base, "missing.md"))).toBe("");
    await writeFile(join(base, "kept.md"), "A note.\n\n");
    expect(readMemory(join(base, "kept.md"))).toBe("A note.\n\n");
  });
});

describe("saveAgent, deleteAgent and saveMemory", () => {
  test("write an agent of yours from its fields, the user's alone, only when it fits, and delete it", async () => {
    const saved = saveAgent(user, "notes", { description: "Takes notes", prompt: "notes" });
    const file = join(user, "notes.json");
    expect(saved).toEqual({
      ok: true,
      agent: { name: "notes", from: "yours", file, description: "Takes notes", prompt: "notes" },
    });
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
      description: "Takes notes",
      prompt: "notes",
    });
    await expectMode(file, 0o600);

    expect(saveAgent(user, "bad", { description: "", prompt: "notes" })).toMatchObject({
      ok: false,
    });
    expect(await stat(join(user, "bad.json")).catch(() => "none")).toBe("none");
    expect(() => saveAgent(user, "../escape", { description: "d", prompt: "p" })).toThrow(
      RangeError,
    );

    expect(deleteAgent(user, "notes")).toBe(file);
    expect(deleteAgent(user, "notes")).toBeUndefined();
  });

  test("keep a file's rules when a save names none, and write the rules a save names, none when empty (ADR-0046)", async () => {
    await write(user, "coder", {
      description: "Codes",
      prompt: "p",
      rules: { write_file: "allow" },
    });
    const kept = saveAgent(user, "coder", { description: "Writes code", prompt: "p" });
    expect(kept).toMatchObject({ ok: true, agent: { rules: { write_file: "allow" } } });
    expect(JSON.parse(await readFile(join(user, "coder.json"), "utf8"))).toEqual({
      description: "Writes code",
      prompt: "p",
      rules: { write_file: "allow" },
    });
    // Every tool back to asking: the file is written without rules.
    const cleared = saveAgent(user, "coder", { description: "D", prompt: "p", rules: {} });
    expect(cleared.ok && cleared.agent.rules).toBeUndefined();
    expect(JSON.parse(await readFile(join(user, "coder.json"), "utf8"))).toEqual({
      description: "D",
      prompt: "p",
    });
  });

  test("write a memory whole, and list each agent with its memory when there is a folder for them", async () => {
    await write(user, "notes", { description: "Takes notes", prompt: "notes" });
    const memories = { root: join(base, "memory"), projectFolder: "project-1" };
    const file = memoryFileOf(memories.root, memories.projectFolder, {
      name: "notes",
      from: "yours",
    });
    saveMemory(file, "A note.\n\n");

    await expectMode(file, 0o600);
    expect(listAgents(user, project, memories)).toMatchObject([
      { name: "notes", memory: { file, text: "A note.\n\n" } },
    ]);
    expect(listAgents(user, project)[0]?.memory).toBeUndefined();
  });
});

describe("moveOldProfiles (G3 increment 4)", () => {
  test("moves a folder still under its old name, once, and says what moved", async () => {
    const from = join(base, "agents");
    const to = join(base, "profiles");
    await mkdir(from);
    await writeFile(join(from, "reviewer.json"), "{}");
    expect(moveOldProfiles(from, to)).toEqual({ from, to });
    expect(await readFile(join(to, "reviewer.json"), "utf8")).toBe("{}");
    expect(moveOldProfiles(from, to)).toBeUndefined();
  });

  test("moves nothing over a folder that already has the new name", async () => {
    await mkdir(join(base, "agents"));
    await mkdir(join(base, "profiles"));
    expect(moveOldProfiles(join(base, "agents"), join(base, "profiles"))).toBeUndefined();
    expect((await stat(join(base, "agents"))).isDirectory()).toBe(true);
  });
});

describe("a named pipe where a profile or a memory should be", () => {
  posixTest(
    "is listed as unreadable, and a save over one is refused, as either would wait for good",
    () => {
      execFileSync("mkfifo", [join(project, ".transparentty", "profiles", "reviewer.json")]);
      execFileSync("mkfifo", [join(user, "notes.json")]);
      const memory = join(base, "memory.md");
      execFileSync("mkfifo", [memory]);

      expect(readAgent(user, project, "reviewer")).toBeUndefined();
      expect(listAgents(user, project)).toMatchObject([
        { name: "reviewer", problems: ["It cannot be read"] },
        { name: "notes", problems: ["It cannot be read"] },
      ]);
      expect(readMemory(memory)).toBe("");
      expect(() =>
        saveAgent(user, "notes", { description: "Takes notes", prompt: "notes" }),
      ).toThrow(`${join(user, "notes.json")} is not a regular file.`);
      expect(() => saveMemory(memory, "A note.")).toThrow(`${memory} is not a regular file.`);
    },
  );
});
