import { describe, expect, test } from "bun:test";
import type { EventBody, EventId } from "./agent-event.ts";
import { createEventLog } from "./event-log.ts";
import type { Rule } from "./rules.ts";
import { targetFromInput, tryRules } from "./try-rules.ts";

const listed = (name: string, readOnly: boolean, argument?: "path" | "command") => ({
  name,
  description: name,
  inputSchema: { type: "object" },
  readOnly,
  ...(argument === undefined ? {} : { argument }),
});

/** A session whose one reply asks for the calls given, by name and input; each call's id comes back. */
function session(calls: ReadonlyArray<readonly [string, string]>) {
  const log = createEventLog(() => 0);
  const add = (body: EventBody, parent?: EventId): EventId => log.append(body, parent).id;
  add({
    kind: "tools_available",
    tools: [
      listed("read_file", true, "path"),
      listed("edit_file", false, "path"),
      listed("run_command", false, "command"),
      listed("timer", false),
      { ...listed("remember", false), memory: true as const },
    ],
    folder: "/work",
    resultChars: 30_000,
    searchSeconds: 10,
    commandSeconds: 120,
    withheldFromCommands: [],
    secretsMasked: [],
  });
  const conversation = add({ kind: "conversation_started", provider: "p", model: "m" });
  const prompt = add({ kind: "prompt_submitted", text: "go", source: "client" }, conversation);
  const call = add(
    {
      kind: "model_call_started",
      provider: "p",
      model: "m",
      maxTokens: 1,
      settings: {},
      reasoning: "never",
    },
    prompt,
  );
  const reply = (event: Extract<EventBody, { kind: "reply" }>["event"]) =>
    add({ kind: "reply", event }, call);
  reply({ type: "message_start", id: "m", model: "m", usage: {} });
  const ids = calls.map(([name, input], index) => {
    const id = reply({
      type: "block_start",
      index,
      block: { type: "tool_call", callId: `c${index}`, name, input: "" },
    });
    reply({ type: "tool_input_delta", index, text: input });
    reply({ type: "block_stop", index });
    return id;
  });
  reply({ type: "message_delta", stop: "tool", stopReason: "tool_use", usage: {} });
  reply({ type: "message_end" });
  add(
    { kind: "reply_completed", stop: "tool", stopReason: "tool_use", model: "m", usage: {} },
    call,
  );
  /** Records what became of a call, as the turn would. */
  const decided = (
    item: EventId,
    name: string,
    how: { target?: EventBody; answer?: EventBody; ran?: boolean; asked?: boolean },
  ) => {
    if (how.target !== undefined) add(how.target, call);
    if (how.asked === true || how.answer !== undefined) {
      const asked = add({ kind: "permission_asked", item, name }, call);
      if (how.answer !== undefined) add(how.answer, asked);
    }
    if (how.ran === true) add({ kind: "tool_run_started", item, name }, call);
  };
  return { log, ids, decided };
}

const PROPOSED: readonly Rule[] = [
  { id: "no-secrets", effect: "deny", path: ".env*" },
  { id: "edit-src", effect: "allow", tool: "edit_file", path: "src/**" },
  { id: "builds", effect: "allow", command: "rm -rf build" },
  { id: "tests", effect: "allow", command: "bun test" },
  { id: "reads", effect: "allow", tool: "read_file", path: "src/**" },
];

describe("tryRules", () => {
  test("decides every call again, beside what happened, and says where the outcome differs", () => {
    const { log, ids, decided } = session([
      ["read_file", '{"path": ".env.local"}'],
      ["edit_file", '{"path": "src/main.ts", "old": "a", "new": "b"}'],
      ["run_command", '{"command": "rm -rf build"}'],
      ["run_command", '{"command": "bun test"}'],
      ["read_file", '{"path": "src/a.ts"}'],
    ]);
    const [secret, edit, remove, tests, read] = ids;
    const target = (item: EventId | undefined, name: string, value: object): EventBody => ({
      kind: "call_target",
      item: item ?? 0,
      name,
      target: value as { path: string },
    });
    decided(secret ?? 0, "read_file", {
      target: target(secret, "read_file", { path: ".env.local" }),
      ran: true,
    });
    decided(edit ?? 0, "edit_file", {
      target: target(edit, "edit_file", { path: "src/main.ts" }),
      answer: { kind: "permission_answered", answer: "allow", by: "client" },
      ran: true,
    });
    decided(remove ?? 0, "run_command", {
      target: target(remove, "run_command", { command: "rm -rf build" }),
      answer: { kind: "permission_answered", answer: "deny", by: "client" },
    });
    decided(tests ?? 0, "run_command", {
      target: target(tests, "run_command", { command: "bun test" }),
      answer: { kind: "permission_answered", answer: "allow", by: "rule", rule: "tests" },
      ran: true,
    });
    decided(read ?? 0, "read_file", {
      target: target(read, "read_file", { path: "src/a.ts" }),
      ran: true,
    });

    expect(tryRules(log.since(), PROPOSED)).toEqual([
      {
        item: secret ?? 0,
        name: "read_file",
        target: { path: ".env.local" },
        happened: { kind: "ran" },
        now: { kind: "rule", effect: "deny", rule: "no-secrets" },
        differs: true,
      },
      {
        item: edit ?? 0,
        name: "edit_file",
        target: { path: "src/main.ts" },
        happened: { kind: "you", answer: "allow" },
        now: { kind: "rule", effect: "allow", rule: "edit-src" },
        differs: true,
      },
      {
        item: remove ?? 0,
        name: "run_command",
        target: { command: "rm -rf build" },
        happened: { kind: "you", answer: "deny" },
        now: { kind: "rule", effect: "allow", rule: "builds" },
        differs: true,
      },
      {
        item: tests ?? 0,
        name: "run_command",
        target: { command: "bun test" },
        happened: { kind: "rule", effect: "allow", rule: "tests" },
        now: { kind: "rule", effect: "allow", rule: "tests" },
        differs: false,
      },
      // A tool that only reads runs, as it does live, whatever allow rule names it.
      {
        item: read ?? 0,
        name: "read_file",
        target: { path: "src/a.ts" },
        happened: { kind: "ran" },
        now: { kind: "runs" },
        differs: false,
      },
    ]);
  });

  test("reads a call saved before main arguments were recorded from its input, and never counts one that was not decided", () => {
    const { log, ids, decided } = session([
      ["run_command", '{"command": "ls -la"}'],
      ["edit_file", '{"path": "./src/../src/a.ts", "old": "a", "new": "b"}'],
      ["timer", '{"seconds": 1}'],
    ]);
    const [list, edit, timer] = ids;
    decided(list ?? 0, "run_command", {
      answer: { kind: "permission_answered", answer: "deny", by: "nobody" },
    });
    // Asked, and the turn stopped while it waited.
    decided(edit ?? 0, "edit_file", { asked: true });

    expect(tryRules(log.since(), PROPOSED)).toEqual([
      {
        item: list ?? 0,
        name: "run_command",
        target: { command: "ls -la" },
        fromInput: true,
        happened: { kind: "nobody" },
        now: { kind: "asks" },
        differs: false,
      },
      {
        item: edit ?? 0,
        name: "edit_file",
        target: { path: "src/a.ts" },
        fromInput: true,
        happened: { kind: "not_decided" },
        now: { kind: "rule", effect: "allow", rule: "edit-src" },
        differs: false,
      },
      {
        item: timer ?? 0,
        name: "timer",
        happened: { kind: "not_decided" },
        now: { kind: "asks" },
        differs: false,
      },
    ]);
    // A rule that names a tool alone decides a call that has no main argument.
    expect(
      tryRules(log.since(), [{ id: "no-timer", effect: "deny", tool: "timer" }])[2]?.now,
    ).toEqual({ kind: "rule", effect: "deny", rule: "no-timer" });
  });
});

describe("tryRules, a call whose input did not fit", () => {
  test("counts a call of a tool that only reads as never decided, as it would be again", () => {
    const { log, ids } = session([["read_file", '{"path": ".env", "offset": 0}']]);
    const [secret] = ids;
    const started = log.append({ kind: "tool_run_started", item: secret ?? 0, name: "read_file" });
    log.append(
      {
        kind: "tool_run_finished",
        outcome: { kind: "failed", reason: "input_refused", text: "It does not fit." },
      },
      started.id,
    );

    expect(tryRules(log.since(), PROPOSED)).toEqual([
      {
        item: secret ?? 0,
        name: "read_file",
        target: { path: ".env" },
        fromInput: true,
        happened: { kind: "not_decided" },
        now: { kind: "rule", effect: "deny", rule: "no-secrets" },
        differs: false,
      },
    ]);
  });
});

describe("tryRules, an agent's memory tool", () => {
  test("runs without asking, as it does live, unless a rule denies it", () => {
    const { log, ids, decided } = session([["remember", '{"note": "n"}']]);
    const [note] = ids;
    decided(note ?? 0, "remember", { ran: true });

    expect(tryRules(log.since(), [])).toMatchObject([
      { name: "remember", happened: { kind: "ran" }, now: { kind: "runs" }, differs: false },
    ]);
    expect(
      tryRules(log.since(), [{ id: "no-notes", effect: "deny", tool: "remember" }])[0]?.now,
    ).toEqual({ kind: "rule", effect: "deny", rule: "no-notes" });
  });
});

describe("targetFromInput", () => {
  test("tidies a path without following links, takes a command as written, and gives up on anything else", () => {
    expect(targetFromInput("path", '{"path": "a/./b/../c"}')).toEqual({ path: "a/c" });
    expect(targetFromInput("path", "{}")).toEqual({ path: "." });
    expect(targetFromInput("path", '{"path": "../outside"}')).toEqual({ path: "../outside" });
    expect(targetFromInput("path", '{"path": "/etc/hosts"}')).toEqual({ path: "/etc/hosts" });
    expect(targetFromInput("command", '{"command": "git status"}')).toEqual({
      command: "git status",
    });
    expect(targetFromInput("command", "{}")).toBeUndefined();
    expect(targetFromInput("path", "not json")).toBeUndefined();
    expect(targetFromInput(undefined, '{"path": "a"}')).toBeUndefined();
  });
});
