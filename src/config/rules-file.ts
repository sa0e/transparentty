/**
 * The rules file, `.transparentty/rules.json` in the folder (ADR-0026,
 * decision 6): read each time the harness moves into a folder, when it
 * starts and when a session is opened or a new session's folder is chosen
 * (ADR-0034, decision 7), so an edit takes effect at the next of those. No
 * file means no rules. A file that cannot be read, is not JSON or does not
 * fit is refused with every problem at once, since a rule that is quietly
 * dropped or misread could allow more than it says: the start stops, the
 * folder chosen is refused, or the session opens with its folder gone.
 *
 *     { "rules": [{ "id": "edit-src", "effect": "allow", "tool": "edit_file", "path": "src/**" }] }
 */

import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { problemsOf, type Rule, type RuledTool } from "../core/rules.ts";
import { codeOf } from "../tools/folder.ts";
import { s } from "../tools/schema.ts";
import { ConfigError } from "./config.ts";

/** Where the rules are, relative to the folder. No tool may write under its folder. */
export const RULES_FILE = ".transparentty/rules.json";

/** What the start found: whether there was a file, and its rules. */
export type RulesFile = { readonly found: boolean; readonly rules: readonly Rule[] };

/** One rule's shape. */
const RULE = s.object({
  id: s.string(),
  effect: s.enum(["allow", "deny"]),
  tool: s.optional(s.string()),
  path: s.optional(s.string()),
  command: s.optional(s.string()),
  reason: s.optional(s.string()),
});

/** The file's shape: an object, so later fields can stand beside the list (the owner's choice). */
const SHAPE = s.object({ rules: s.array(RULE) });

/**
 * Reads the rules of the folder at `root`, checked against the tools this
 * run offers.
 *
 * @throws {ConfigError} when the file cannot be read, is not JSON, or does not fit.
 */
export async function readRulesFile(root: string, tools: readonly RuledTool[]): Promise<RulesFile> {
  const file = join(root, RULES_FILE);
  // A named pipe would hold the read for good; a folder is left to the read, which names it.
  const facts = await stat(file).catch(() => undefined);
  if (facts !== undefined && !facts.isFile() && !facts.isDirectory()) {
    throw refused("is not a regular file");
  }
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    const code = codeOf(error);
    if (code === "ENOENT" || code === "ENOTDIR") return { found: false, rules: [] };
    throw refused(`cannot be read (${code})`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw refused(`is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const checked = checkRules(value, tools);
  if (!checked.ok) throw doesNotFit(checked.problems);
  return { found: true, rules: checked.rules };
}

/**
 * Checks a value as the rules file's `{"rules": [ … ]}`, its shape and then
 * its meaning, strictly (ADR-0026, decision 6), and gives every problem at
 * once. The same check holds for rules proposed to be tried (ADR-0027).
 */
export function checkRules(
  value: unknown,
  tools: readonly RuledTool[],
):
  | { readonly ok: true; readonly rules: readonly Rule[] }
  | { readonly ok: false; readonly problems: readonly string[] } {
  const checked = SHAPE.check(value);
  if (checked.ok) {
    const problems = problemsOf(checked.value.rules, tools);
    return problems.length > 0 ? { ok: false, problems } : { ok: true, rules: checked.value.rules };
  }
  // The rules that have their shape are checked for their meaning too, so every problem is given at once.
  const shaped = listOf(value).map((item) => {
    const rule = RULE.check(item);
    return rule.ok ? rule.value : undefined;
  });
  return { ok: false, problems: [...checked.problems, ...problemsOf(shaped, tools)] };
}

/** The list under `rules`, if the value has one. */
function listOf(value: unknown): readonly unknown[] {
  if (typeof value !== "object" || value === null || !("rules" in value)) return [];
  const { rules } = value;
  return Array.isArray(rules) ? rules : [];
}

function doesNotFit(problems: readonly string[]): ConfigError {
  return refused(`does not fit:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
}

function refused(why: string): ConfigError {
  return new ConfigError(
    `${RULES_FILE} ${why}\nThe program did not start; correct the file, or move it away.`,
  );
}
