import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { linkTest } from "../../test/fixtures/system.ts";
import { ASKS_FIRST } from "../core/rules.ts";
import { STOCK_TEMPLATE } from "../core/system-prompt.ts";
import { NOTHING_SEEN, runToolCall, type Tool } from "../core/tool.ts";
import { createClock } from "./clock.ts";
import { defineTool } from "./define.ts";
import { openFolder } from "./folder.ts";
import { s } from "./schema.ts";
import { createTimer } from "./timer.ts";
import { createTools } from "./tools.ts";

const going = new AbortController().signal;
const NOV_13 = new Date("2026-11-13T13:05:09Z");

/** A wait that returns at once, and remembers what it was asked. */
function fakeWait() {
  const asked: number[] = [];
  const wait = async (ms: number, signal: AbortSignal) => {
    asked.push(ms);
    signal.throwIfAborted();
  };
  return { asked, wait };
}

async function call(tools: readonly Tool[], name: string, value: unknown, signal = going) {
  return runToolCall(tools, { name, parsed: { ok: true, value } }, signal);
}

describe("the clock", () => {
  const clock = createClock(() => NOV_13);

  test("gives the time in the zone asked for, with its offset and weekday", async () => {
    expect(await call([clock], "clock", { zone: "Europe/Oslo" })).toEqual({
      kind: "done",
      text: "2026-11-13T14:05:09+01:00 (Friday, Europe/Oslo)",
    });
    expect(await call([clock], "clock", { zone: "Asia/Kolkata" })).toMatchObject({
      text: "2026-11-13T18:35:09+05:30 (Friday, Asia/Kolkata)",
    });
    expect(await call([clock], "clock", { zone: "UTC" })).toMatchObject({
      text: "2026-11-13T13:05:09+00:00 (Friday, UTC)",
    });
  });

  test("gives the weekday and date of the zone, which may not be the machine's", async () => {
    const late = createClock(() => new Date("2026-11-13T23:30:00Z"));
    expect(await call([late], "clock", { zone: "Asia/Tokyo" })).toMatchObject({
      text: "2026-11-14T08:30:00+09:00 (Saturday, Asia/Tokyo)",
    });
  });

  test("follows summer time", async () => {
    const july = createClock(() => new Date("2026-07-01T12:00:00Z"));
    expect(await call([july], "clock", { zone: "Europe/Oslo" })).toMatchObject({
      text: "2026-07-01T14:00:00+02:00 (Wednesday, Europe/Oslo)",
    });
  });

  test("corrects a zone named in the wrong case, and says which zone it used", async () => {
    expect(await call([clock], "clock", { zone: "europe/oslo" })).toMatchObject({
      text: "2026-11-13T14:05:09+01:00 (Friday, Europe/Oslo)",
    });
  });

  test("uses this machine's own zone when none is given", async () => {
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const outcome = await call([clock], "clock", {});
    expect(outcome.kind).toBe("done");
    expect(outcome.kind === "done" && outcome.text.endsWith(`, ${own})`)).toBe(true);
  });

  test("answers an unknown zone with a failure the model can correct", async () => {
    expect(await call([clock], "clock", { zone: "Mars/Base" })).toEqual({
      kind: "failed",
      reason: "tool_failed",
      text: '"Mars/Base" is not a time zone this machine knows. Use an IANA name, such as Europe/Oslo.',
    });
  });

  test("offers the schema the probe sent, which both providers accepted", () => {
    expect(clock.inputSchema).toEqual({
      type: "object",
      properties: {
        zone: { type: "string", description: "An IANA time zone, such as Europe/Oslo" },
      },
      additionalProperties: false,
    });
    expect(clock.readOnly).toBe(true);
  });
});

describe("the timer", () => {
  test("waits the seconds asked for, and says so", async () => {
    const { asked, wait } = fakeWait();
    const timer = createTimer(wait);
    expect(await call([timer], "timer", { seconds: 5 })).toEqual({
      kind: "done",
      text: "Waited 5 seconds.",
    });
    expect(await call([timer], "timer", { seconds: 1 })).toEqual({
      kind: "done",
      text: "Waited 1 second.",
    });
    expect(asked).toEqual([5000, 1000]);
  });

  test("is cancelled when the turn is stopped during its wait", async () => {
    const controller = new AbortController();
    const timer = createTimer(async (_ms, signal) => {
      controller.abort();
      signal.throwIfAborted();
    });
    expect(await call([timer], "timer", { seconds: 30 }, controller.signal)).toEqual({
      kind: "cancelled",
    });
  });

  test("refuses a wait outside 1 to 60 seconds before it waits", async () => {
    const { asked, wait } = fakeWait();
    expect(await call([createTimer(wait)], "timer", { seconds: 90 })).toEqual({
      kind: "failed",
      reason: "input_refused",
      text: 'The input of "timer" does not fit its schema:\n- "seconds" must be at most 60, and it is 90',
    });
    expect(asked).toEqual([]);
  });
});

describe("defineTool", () => {
  test("gives the core the builder's schema and check", () => {
    const timer = createTimer(fakeWait().wait);
    expect(timer.inputSchema).toMatchObject({ type: "object", required: ["seconds"] });
    expect(timer.check({ seconds: 0 })).toEqual({
      ok: false,
      problems: ['"seconds" must be at least 1, and it is 0'],
    });
  });

  test("never lets its typed run see an input the check refuses", async () => {
    const timer = createTimer(fakeWait().wait);
    await expect(timer.run({ seconds: "5" }, going, NOTHING_SEEN)).rejects.toThrow(
      '"seconds" must be an integer, and it is a string',
    );
  });

  test("refuses a tool whose input is not an object", () => {
    const definition = {
      name: "bare",
      description: "",
      input: s.string(),
      readOnly: true,
      run: async () => ({ text: "", failed: false }),
    };
    expect(() => defineTool(definition)).toThrow('The input of tool "bare" must be an object');
  });
});

describe("createTools", () => {
  test("offers every tool the stock system prompt names (ADR-0043)", async () => {
    const tools = createTools({
      now: () => NOV_13,
      wait: fakeWait().wait,
      folder: await openFolder(tmpdir()),
      resultChars: 30_000,
      searchSeconds: 10,
      commands: { env: {}, seconds: 120, maxSeconds: 600 },
    });
    // A tool's name has an underscore, and nothing else in the prompt does.
    const named = STOCK_TEMPLATE.match(/\b[a-z]+_[a-z_]+\b/g) ?? [];
    expect(named).toContain("ask_user");
    const offered = new Set(tools.map(({ name }) => name));
    expect(named.filter((name) => !offered.has(name))).toEqual([]);
  });

  test("gives the read-only tools, and edit_file, write_file and run_command, which ask first", async () => {
    const folder = await openFolder(tmpdir());
    const tools = createTools({
      now: () => NOV_13,
      wait: fakeWait().wait,
      folder,
      resultChars: 30_000,
      searchSeconds: 10,
      commands: { env: {}, seconds: 120, maxSeconds: 600 },
    });
    expect(tools.map((tool) => [tool.name, tool.readOnly])).toEqual([
      ["clock", true],
      ["timer", true],
      ["read_file", true],
      ["list_files", true],
      ["search", true],
      ["edit_file", false],
      ["write_file", false],
      ["run_command", false],
      ["remember", false],
      ["ask_user", true],
      ["update_plan", true],
      ["delegate", true],
      ["message_subagent", true],
    ]);
    // What a profile's rules may name (ADR-0046): every tool that asks, and only those.
    const asking = tools.filter(({ readOnly, memory }) => !readOnly && memory !== true);
    expect(asking.map(({ name }) => name)).toEqual([...ASKS_FIRST]);
    expect(await call(tools, "stopwatch", {})).toMatchObject({
      text: 'There is no tool named "stopwatch". The tools are: clock, timer, read_file, list_files, search, edit_file, write_file, run_command, remember, ask_user, update_plan, delegate, message_subagent.',
    });
  });

  linkTest("gives each call's main argument for the rules, as every link leads", async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-targets-")));
    try {
      await mkdir(join(base, "src"));
      await writeFile(join(base, "src", "a.ts"), "x\n");
      await symlink(join(base, "src"), join(base, "code"));
      const tools = createTools({
        now: () => NOV_13,
        wait: fakeWait().wait,
        folder: await openFolder(base),
        resultChars: 30_000,
        searchSeconds: 10,
        commands: { env: {}, seconds: 120, maxSeconds: 600 },
      });
      const targetOf = (name: string, input: unknown) =>
        tools.find((tool) => tool.name === name)?.target?.(input);
      expect(tools.find((tool) => tool.name === "clock")?.target).toBeUndefined();
      expect(tools.map(({ name, argument }) => [name, argument])).toEqual([
        ["clock", undefined],
        ["timer", undefined],
        ["read_file", "path"],
        ["list_files", "path"],
        ["search", "path"],
        ["edit_file", "path"],
        ["write_file", "path"],
        ["run_command", "command"],
        ["remember", undefined],
        ["ask_user", undefined],
        ["update_plan", undefined],
        ["delegate", undefined],
        ["message_subagent", undefined],
      ]);
      expect(await targetOf("read_file", { path: "code/a.ts" })).toEqual({ path: "src/a.ts" });
      expect(await targetOf("read_file", { path: "missing.ts" })).toBeUndefined();
      expect(await targetOf("read_file", { path: 5 })).toBeUndefined();
      expect(await targetOf("list_files", { pattern: "*" })).toEqual({ path: "." });
      expect(await targetOf("search", { pattern: "x", path: "code" })).toEqual({ path: "src" });
      const edit = { path: "code/a.ts", old_text: "x", new_text: "y" };
      expect(await targetOf("edit_file", edit)).toEqual({ path: "src/a.ts" });
      const write = { path: "code/new.ts", text: "" };
      expect(await targetOf("write_file", write)).toEqual({ path: "src/new.ts" });
      expect(await targetOf("run_command", { command: "ls -l" })).toEqual({ command: "ls -l" });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
