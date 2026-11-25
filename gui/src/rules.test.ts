import { describe, expect, test } from "bun:test";
import type { Agent, AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import type { Rule } from "../../src/core/rules.ts";
import { applyRulesEvent, fileTextOf, NO_RULES, type RulesView } from "./rules.ts";

let next = 1;
const at = (body: EventBody, parent?: number): AgentEvent =>
  ({ id: next++, time: 0, ...(parent === undefined ? {} : { parent }), ...body }) as AgentEvent;
const fold = (...events: AgentEvent[]): RulesView => events.reduce(applyRulesEvent, NO_RULES);

const FILE = ".transparentty/rules.json";
const WRITE_SRC: Rule = { id: "write-src", effect: "allow", tool: "write_file", path: "src/**" };
const RUN_LS: Rule = { id: "run-1", effect: "allow", tool: "run_command", command: "ls" };

const coder = (rules: Agent["rules"]): Agent => ({
  name: "coder",
  from: "yours",
  file: "/p/coder.json",
  description: "Codes",
  prompt: "p",
  ...(rules === undefined ? {} : { rules }),
});

describe("applyRulesEvent", () => {
  test("lists the file's rules, then the run's, and counts the calls each decided", () => {
    const view = fold(
      at({
        kind: "rules_available",
        file: FILE,
        found: true,
        rules: [
          { id: "no-lockfile", effect: "deny", path: "bun.lock", reason: "Only bun install." },
          { id: "write-src", effect: "allow", tool: "write_file", path: "src/**" },
        ],
      }),
      at({ kind: "permission_answered", answer: "allow", by: "rule", rule: "write-src" }, 4),
      at(
        {
          kind: "rule_added",
          rule: { id: "run-1", effect: "allow", tool: "run_command", command: "ls" },
        },
        9,
      ),
      at({ kind: "permission_answered", answer: "allow", by: "rule", rule: "write-src" }, 11),
      at({ kind: "permission_answered", answer: "allow", by: "rule", rule: "run-1" }, 12),
      at({ kind: "permission_answered", answer: "allow", by: "client" }, 13),
    );

    expect(view.file).toBe(FILE);
    expect(view.found).toBe(true);
    expect(view.rows.map(({ rule, from, decided }) => [rule.id, from, decided])).toEqual([
      ["no-lockfile", "file", 0],
      ["write-src", "file", 2],
      ["run-1", "run", 1],
    ]);
  });

  test("knows when there was no file", () => {
    expect(fold(at({ kind: "rules_available", file: FILE, found: false, rules: [] }))).toEqual({
      file: FILE,
      found: false,
      rows: [],
      subagents: new Set(),
    });
  });

  test("lists each profile's rules once, a subagent's deny rules only, and a change made between two starts (ADR-0046)", () => {
    const both = coder({ write_file: "allow", run_command: "deny" });
    const start = at({ kind: "rules_available", file: FILE, found: true, rules: [] });
    // A boss with no profile starts a coder: only its deny rule holds.
    const boss = at({ kind: "conversation_started" });
    const sub = at({ kind: "conversation_started", boss: boss.id });
    const subSet = at({ kind: "agent_set", agent: both }, sub.id);
    // You start a coder: its allow rule joins, the deny rule already listed.
    const mine = at({ kind: "conversation_started" });
    const mineSet = at({ kind: "agent_set", agent: both }, mine.id);
    const decided = at(
      { kind: "permission_answered", answer: "allow", by: "rule", rule: "coder:write_file" },
      mine.id,
    );
    // The profile now denies writing; a subagent started after the change has its rule too.
    const worker = at({ kind: "conversation_started", boss: mine.id });
    const workerSet = at({ kind: "agent_set", agent: coder({ write_file: "deny" }) }, worker.id);
    const view = fold(start, boss, sub, subSet, mine, mineSet, decided, worker, workerSet);
    expect(
      view.rows.map(({ rule, from, decided }) => [rule.id, rule.effect, from, decided]),
    ).toEqual([
      ["coder:run_command", "deny", "profile", 0],
      ["coder:write_file", "allow", "profile", 1],
      ["coder:write_file", "deny", "profile", 0],
    ]);
    // A profile's rules live in the profile, not the rules file.
    expect(fileTextOf(view.rows)).toBe('{\n  "rules": []\n}\n');
  });

  test("counts a subagent's call decided by its boss's profile rule on that rule's row (ADR-0046, decision 2 as changed)", () => {
    const start = at({ kind: "rules_available", file: FILE, found: true, rules: [] });
    const mine = at({ kind: "conversation_started" });
    const mineSet = at({ kind: "agent_set", agent: coder({ write_file: "allow" }) }, mine.id);
    const sub = at({ kind: "conversation_started", boss: mine.id });
    const decided = at(
      { kind: "permission_answered", answer: "allow", by: "rule", rule: "coder:write_file" },
      sub.id,
    );
    const view = fold(start, mine, mineSet, sub, decided);
    expect(view.rows.map(({ rule, from, decided }) => [rule.id, from, decided])).toEqual([
      ["coder:write_file", "profile", 1],
    ]);
  });

  test("keeps the run's rules, the profiles' and every count when a saved limit records the rules again", () => {
    const file = at({ kind: "rules_available", file: FILE, found: true, rules: [WRITE_SRC] });
    const begun = at({ kind: "session_started", session: "s1", file: "/s/s1.jsonl" });
    const mine = at({ kind: "conversation_started" });
    const sub = at({ kind: "conversation_started", boss: mine.id });
    const view = fold(
      file,
      begun,
      mine,
      at({ kind: "agent_set", agent: coder({ run_command: "allow" }) }, mine.id),
      sub,
      at({ kind: "permission_answered", answer: "allow", by: "rule", rule: "write-src" }, 9),
      at({ kind: "rule_added", rule: RUN_LS }, 10),
      at({ kind: "permission_answered", answer: "allow", by: "rule", rule: "run-1" }, 11),
      at({ kind: "permission_answered", answer: "allow", by: "rule", rule: "coder:run_command" }),
      // A limit saved from the page: the same file's rules, recorded again.
      at({ kind: "rules_available", file: FILE, found: true, rules: [WRITE_SRC] }),
    );

    expect(view.rows.map(({ rule, from, decided }) => [rule.id, from, decided])).toEqual([
      ["write-src", "file", 1],
      ["coder:run_command", "profile", 1],
      ["run-1", "run", 1],
    ]);
    expect(view.subagents).toEqual(new Set([sub.id]));
    expect(fileTextOf(view.rows)).toContain('"id":"run-1"');
  });

  test("starts a saved session opened again with the profiles' rules, none of the last run's own, and every count at 0", () => {
    const mine = at({ kind: "conversation_started" });
    const lastRun = [
      at({ kind: "rules_available", file: FILE, found: true, rules: [WRITE_SRC] }),
      at({ kind: "session_started", session: "s1", file: "/s/s1.jsonl" }),
      mine,
      at({ kind: "agent_set", agent: coder({ run_command: "allow" }) }, mine.id),
      at({ kind: "permission_answered", answer: "allow", by: "rule", rule: "write-src" }),
      at({ kind: "rule_added", rule: RUN_LS }),
      at({ kind: "permission_answered", answer: "allow", by: "rule", rule: "coder:run_command" }),
    ];
    const view = fold(
      ...lastRun,
      // Opened again: its start recorded once more, then a new run whose first rule is run-1 too.
      at({ kind: "rules_available", file: FILE, found: true, rules: [WRITE_SRC] }),
      at({ kind: "session_started", session: "s1", file: "/s/s1.jsonl", resumedAfter: next - 1 }),
      at({ kind: "rule_added", rule: { ...RUN_LS, command: "pwd" } }),
      at({ kind: "permission_answered", answer: "allow", by: "rule", rule: "run-1" }),
    );

    expect(
      view.rows.map(({ rule, from, decided }) => [rule.id, rule.command, from, decided]),
    ).toEqual([
      ["write-src", undefined, "file", 0],
      ["coder:run_command", undefined, "profile", 0],
      ["run-1", "pwd", "run", 1],
    ]);
  });
});

describe("fileTextOf", () => {
  test("writes the rules one to a line, each field in the file's order, and parses back", () => {
    const view = fold(
      at({
        kind: "rules_available",
        file: FILE,
        found: true,
        rules: [
          { reason: "Only bun install.", path: "bun.lock", effect: "deny", id: "no-lockfile" },
        ],
      }),
      at(
        {
          kind: "rule_added",
          rule: { command: "ls", tool: "run_command", effect: "allow", id: "run-1" },
        },
        9,
      ),
    );
    const text = fileTextOf(view.rows);

    expect(text).toBe(
      [
        "{",
        '  "rules": [',
        '    {"id":"no-lockfile","effect":"deny","path":"bun.lock","reason":"Only bun install."},',
        '    {"id":"run-1","effect":"allow","tool":"run_command","command":"ls"}',
        "  ]",
        "}",
        "",
      ].join("\n"),
    );
    expect(JSON.parse(text).rules).toHaveLength(2);
    expect(fileTextOf([])).toBe('{\n  "rules": []\n}\n');
  });
});
