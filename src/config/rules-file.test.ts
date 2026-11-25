import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { posixTest } from "../../test/fixtures/system.ts";
import type { Rule, RuledTool } from "../core/rules.ts";
import { ConfigError } from "./config.ts";
import { checkRules, RULES_FILE, readRulesFile } from "./rules-file.ts";

let base: string;
const TOOLS: RuledTool[] = [
  { name: "clock" },
  { name: "edit_file", argument: "path" },
  { name: "run_command", argument: "command" },
];

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-rules-")));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

async function holding(text: string): Promise<void> {
  await mkdir(join(base, ".transparentty"), { recursive: true });
  await writeFile(join(base, RULES_FILE), text);
}

/** The message a refused file gives, or why it was not refused. */
async function refusal(): Promise<string> {
  try {
    await readRulesFile(base, TOOLS);
    return "not refused";
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    return error.message;
  }
}

const AFTER = "\nThe program did not start; correct the file, or move it away.";

describe("readRulesFile", () => {
  test("gives no rules when there is no file, or no folder for it", async () => {
    expect(await readRulesFile(base, TOOLS)).toEqual({ found: false, rules: [] });
    await mkdir(join(base, ".transparentty"));
    expect(await readRulesFile(base, TOOLS)).toEqual({ found: false, rules: [] });
  });

  test("gives the rules of a file that fits, as written", async () => {
    const rules: Rule[] = [
      { id: "no-lockfile", effect: "deny", path: "bun.lock", reason: "Only bun install." },
      { id: "tests", effect: "allow", command: "bun test" },
    ];
    await holding(JSON.stringify({ rules }));
    expect(await readRulesFile(base, TOOLS)).toEqual({ found: true, rules });
  });

  test("refuses a file that is not JSON, with the parser's reason", async () => {
    await holding('{"rules": [');
    expect(await refusal()).toStartWith(`${RULES_FILE} is not JSON: `);
  });

  test("refuses a file that cannot be read", async () => {
    await mkdir(join(base, RULES_FILE), { recursive: true });
    expect(await refusal()).toBe(`${RULES_FILE} cannot be read (EISDIR)${AFTER}`);
  });

  test("refuses a file of the wrong shape, naming every problem by its place", async () => {
    await holding(
      JSON.stringify({
        rules: [
          { id: "edit-src", effect: "allow", tool: "edit_file", pathh: "src/**" },
          { effect: "permit", tool: "clock" },
        ],
      }),
    );
    expect(await refusal()).toBe(
      [
        `${RULES_FILE} does not fit:`,
        '- "rules[0].pathh" is not a field of this input',
        '- "rules[1].id" is missing',
        '- "rules[1].effect" must be one of "allow", "deny", and it is "permit"',
      ].join("\n") + AFTER,
    );
  });

  test("refuses rules that could never match, or would match more than they say", async () => {
    await holding(
      JSON.stringify({
        rules: [
          { id: "cmd-path", effect: "deny", tool: "run_command", path: "secrets/**" },
          { id: "cmd-path", effect: "allow" },
        ],
      }),
    );
    expect(await refusal()).toBe(
      [
        `${RULES_FILE} does not fit:`,
        '- rules[0] ("cmd-path"): run_command is matched by its command, not a path.',
        '- rules[1] ("cmd-path"): its id is the id of rules[0] too.',
        '- rules[1] ("cmd-path"): it names no tool, path or command; a rule names at least one.',
      ].join("\n") + AFTER,
    );
  });

  test("checks the meaning of the rules whose shape fits, beside the shape of those that do not", async () => {
    await holding(
      JSON.stringify({
        rules: [
          { id: "edit-src", effect: "allow", tool: "edit_file", pathh: "src/**" },
          { id: "cmd-path", effect: "deny", tool: "run_command", path: "secrets/**" },
        ],
      }),
    );
    expect(await refusal()).toBe(
      [
        `${RULES_FILE} does not fit:`,
        '- "rules[0].pathh" is not a field of this input',
        '- rules[1] ("cmd-path"): run_command is matched by its command, not a path.',
      ].join("\n") + AFTER,
    );
  });

  test("refuses a list that is not under rules", async () => {
    await holding("[]");
    expect(await refusal()).toBe(
      `${RULES_FILE} does not fit:\n- the input must be an object, and it is an array${AFTER}`,
    );
  });
});

describe("checkRules", () => {
  test("gives the rules that fit, and every problem of those that do not, as the file's check does", () => {
    const fits = { rules: [{ id: "tests", effect: "allow", command: "bun test" }] } as const;
    expect(checkRules(fits, TOOLS)).toEqual({ ok: true, rules: fits.rules });
    const checked = checkRules({ rules: [{ id: "x", effect: "maybe" }] }, TOOLS);
    expect(checked.ok).toBe(false);
    expect(checked.ok ? [] : checked.problems).not.toHaveLength(0);
  });
});

describe("a named pipe where the rules file should be", () => {
  posixTest("is refused, naming the file, as its read would wait for good", async () => {
    await mkdir(join(base, ".transparentty"), { recursive: true });
    execFileSync("mkfifo", [join(base, RULES_FILE)]);

    expect(await refusal()).toBe(`${RULES_FILE} is not a regular file${AFTER}`);
  });
});
