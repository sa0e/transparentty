import { describe, expect, test } from "bun:test";
import type { Agent, AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { applyRulesEvent, fileTextOf, NO_RULES, type RulesView } from "./rules.ts";

let next = 1;
const at = (body: EventBody, parent?: number): AgentEvent =>
  ({ id: next++, time: 0, ...(parent === undefined ? {} : { parent }), ...body }) as AgentEvent;
const fold = (...events: AgentEvent[]): RulesView => events.reduce(applyRulesEvent, NO_RULES);

const FILE = ".transparentty/rules.json";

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
