/**
 * The profiles folders (ADR-0030, decisions 7 and 13; named agents until
 * ADR-0034): the user's, for every project, and the project's
 * `.transparentty/profiles`, the project's winning on a shared name. A
 * profile is still read and written here as an "agent", the code's old name. An agent is `<name>.json`, checked as strictly as the
 * rules file; one that does not fit is listed with its problems and cannot
 * start a conversation, but stops nothing else.
 *
 *     { "description": "Reviews a change", "prompt": "review", "provider": "anthropic", "model": "claude-opus-5-5" }
 *
 * It may also say what its agents do about each tool that asks (ADR-0046),
 * as `"rules": {"write_file": "allow", "run_command": "deny"}`.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { Agent, ProfileRules } from "../core/agent-event.ts";
import { ASKS_FIRST } from "../core/rules.ts";
import { type ListedAgent, PROMPT_NAME } from "../core/system-prompt.ts";
import { s } from "../tools/schema.ts";

/** The project's profiles folder, relative to the project (ADR-0034). */
export const PROJECT_AGENTS = ".transparentty/profiles";

/** Where a project kept its profiles before they had that name. */
export const PROJECT_OLD_AGENTS = ".transparentty/agents";

/**
 * Moves a folder of profiles from its old name to its new one (the owner's
 * choice, G3 increment 4), once: only when the old folder exists and the new
 * one does not. Returns what moved, for the log; nothing when nothing did.
 */
export function moveOldProfiles(
  from: string,
  to: string,
): { readonly from: string; readonly to: string } | undefined {
  if (!existsSync(from) || existsSync(to)) return undefined;
  try {
    renameSync(from, to);
    return { from, to };
  } catch {
    return undefined;
  }
}

/** A definition's shape: the agent's name is its file's. Its rules are checked on their own, since their names are tools'. */
const DEFINITION = s.object({
  description: s.string(),
  prompt: s.string(),
  provider: s.optional(s.string()),
  model: s.optional(s.string()),
});

/** What reading an agent by name found: its definition, or why it cannot be used. */
export type FoundAgent =
  | { readonly ok: true; readonly agent: Agent }
  | { readonly ok: false; readonly file: string; readonly problems: readonly string[] };

/**
 * An agent by name: the project's, else the user's; `undefined` when neither
 * folder holds a file of that name. Without a folder of the user's, only the
 * project's agents exist.
 */
export function readAgent(
  userRoot: string | undefined,
  projectRoot: string | undefined,
  name: string,
): FoundAgent | undefined {
  if (!PROMPT_NAME.test(name)) return undefined;
  for (const folder of foldersOf(userRoot, projectRoot)) {
    const file = join(folder.path, `${name}.json`);
    const text = readText(file);
    if (text !== undefined) return checkAgent({ name, from: folder.from, file }, text);
  }
  return undefined;
}

/** Every agent: the project's, then the user's, each in the order of their names. */
export function listAgents(
  userRoot: string | undefined,
  projectRoot: string | undefined,
  memories?: Memories,
): readonly ListedAgent[] {
  const listed = foldersOf(userRoot, projectRoot).flatMap(({ path, from }) =>
    namesIn(path).map((name): ListedAgent => {
      const file = join(path, `${name}.json`);
      const text = readText(file);
      const found: FoundAgent =
        text === undefined
          ? { ok: false, file, problems: ["It cannot be read"] }
          : checkAgent({ name, from, file }, text);
      const memory =
        memories === undefined
          ? {}
          : {
              memory: memoryOf(memoryFileOf(memories.root, memories.projectFolder, { name, from })),
            };
      return found.ok
        ? { name, from, file, agent: found.agent, ...memory }
        : { name, from, file, problems: found.problems, ...memory };
    }),
  );
  const project = listed.filter(({ from }) => from === "project");
  const yours = listed.filter(({ from }) => from === "yours");
  const shadowing = new Set(project.map(({ name }) => name));
  return [
    ...project,
    ...yours.map((agent) =>
      shadowing.has(agent.name) ? { ...agent, hidden: true as const } : agent,
    ),
  ];
}

/** Where agents' memories are kept, and the folder name of this project there; none in a chat (ADR-0054). */
export type Memories = { readonly root: string; readonly projectFolder: string | undefined };

/**
 * Writes one of the user's agents from its fields, the page's write
 * (ADR-0030, decision 14), checked first as a file of it would be; nothing
 * is written when it does not fit. Mode 600, in a folder of mode 700.
 *
 * @throws {RangeError} for a name that could lead outside the folder.
 */
export function saveAgent(
  userRoot: string,
  name: string,
  fields: Pick<Agent, "description" | "prompt" | "provider" | "model" | "rules">,
): FoundAgent {
  const file = userFile(userRoot, name);
  // A save that names no rules keeps the file's, so a client that does not show them cannot drop
  // them; an empty set is left out, as a profile that asks about every tool is written.
  const { rules: named, ...rest } = fields;
  const rules = named ?? rulesIn(readText(file));
  const empty = isRecord(rules) && Object.keys(rules).length === 0;
  const text = `${JSON.stringify(rules === undefined || empty ? rest : { ...rest, rules }, null, 2)}\n`;
  const found = checkAgent({ name, from: "yours", file }, text);
  if (!found.ok) return found;
  mkdirSync(userRoot, { recursive: true, mode: 0o700 });
  mustBeAFile(file);
  writeFileSync(file, text, { mode: 0o600 });
  return found;
}

/**
 * Deletes one of the user's agents, and returns its file; `undefined` when
 * there is none of that name. Its memory is kept.
 *
 * @throws {RangeError} for a name that could lead outside the folder.
 */
export function deleteAgent(userRoot: string, name: string): string | undefined {
  const file = userFile(userRoot, name);
  try {
    unlinkSync(file);
    return file;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

/** Writes an agent's memory whole, the user's alone: mode 600, its folders 700. */
export function saveMemory(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  mustBeAFile(file);
  writeFileSync(file, text, { mode: 0o600 });
}

/** Checks a definition's text, its shape and then its meaning, and gives every problem at once. */
export function checkAgent(where: Pick<Agent, "name" | "from" | "file">, text: string): FoundAgent {
  const { file } = where;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return { ok: false, file, problems: [`It is not JSON: ${why}`] };
  }
  const { rules, ...rest } = isRecord(value) ? value : {};
  const checked = DEFINITION.check(isRecord(value) ? rest : value);
  const ruled = rulesOf(rules);
  // The fields that have their type are checked for their meaning too, so every problem is given at once.
  const fields = checked.ok ? checked.value : textFieldsOf(value);
  const { description, prompt, provider, model } = fields;
  const problems = [
    ...(checked.ok ? [] : checked.problems),
    ...(description?.trim() === "" ? ['"description" must say what the agent is for'] : []),
    ...(prompt === undefined || PROMPT_NAME.test(prompt)
      ? []
      : ['"prompt" must be a prompt\'s name']),
    ...(provider === "" ? ['"provider", when given, must be its name'] : []),
    ...(model === "" ? ['"model", when given, must be its name'] : []),
    ...(model !== undefined && provider === undefined
      ? ['"model" needs a "provider": a model is named within one']
      : []),
    ...ruled.problems,
  ];
  if (!checked.ok || problems.length > 0) return { ok: false, file, problems };
  return {
    ok: true,
    agent: {
      ...where,
      description: checked.value.description,
      prompt: checked.value.prompt,
      ...(provider === undefined ? {} : { provider }),
      ...(model === undefined ? {} : { model }),
      ...(ruled.rules === undefined ? {} : { rules: ruled.rules }),
    },
  };
}

/** A profile's rules, or why they cannot be used: each must name a tool that asks, and say allow or deny. */
function rulesOf(value: unknown): { readonly rules?: ProfileRules; readonly problems: string[] } {
  if (value === undefined) return { problems: [] };
  if (!isRecord(value))
    return { problems: ['"rules" must be an object: a tool that asks, and "allow" or "deny"'] };
  const asking = ASKS_FIRST.join(", ");
  const problems = Object.entries(value).flatMap(([tool, effect]) => [
    ...(ASKS_FIRST.includes(tool)
      ? []
      : [`"rules" names ${tool}, which does not ask; the tools that ask are ${asking}`]),
    ...(effect === "allow" || effect === "deny"
      ? []
      : [`"rules.${tool}" must be "allow" or "deny"`]),
  ]);
  return problems.length > 0 ? { problems } : { rules: value as ProfileRules, problems };
}

/** The rules a file's text holds as written, checked or not; nothing when it holds none or is not JSON. */
function rulesIn(text: string | undefined): unknown {
  try {
    const value: unknown = text === undefined ? undefined : JSON.parse(text);
    if (!isRecord(value)) return undefined;
    const { rules } = value;
    return rules;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A definition's fields that hold text, from a value that does not have the whole shape. */
function textFieldsOf(value: unknown): {
  readonly description?: string;
  readonly prompt?: string;
  readonly provider?: string;
  readonly model?: string;
} {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(
    ["description", "prompt", "provider", "model"].flatMap((field) => {
      const given: unknown = (value as Record<string, unknown>)[field];
      return typeof given === "string" ? [[field, given]] : [];
    }),
  );
}

/**
 * Where an agent's memory is kept (ADR-0030, decision 13): in the user's
 * data folder for both kinds, so no tool writes into the project; a
 * project's agent under that project's folder there, named as its sessions'.
 * A chat has no project, so no project's agent (ADR-0054).
 */
export function memoryFileOf(
  memoryRoot: string,
  projectFolder: string | undefined,
  agent: Pick<Agent, "name" | "from">,
): string {
  return agent.from === "project" && projectFolder !== undefined
    ? join(memoryRoot, "projects", projectFolder, `${agent.name}.md`)
    : join(memoryRoot, `${agent.name}.md`);
}

function memoryOf(file: string): { readonly file: string; readonly text: string } {
  return { file, text: readMemory(file) };
}

function userFile(userRoot: string, name: string): string {
  if (!PROMPT_NAME.test(name)) throw new RangeError(`Not an agent's name: ${name}`);
  return join(userRoot, `${name}.json`);
}

/** A memory's text as written, or nothing when there is none yet or it cannot be read. */
export function readMemory(file: string): string {
  return readText(file) ?? "";
}

function foldersOf(
  userRoot: string | undefined,
  projectRoot: string | undefined,
): ReadonlyArray<{ readonly path: string; readonly from: ListedAgent["from"] }> {
  return [
    ...(projectRoot === undefined
      ? []
      : [{ path: join(projectRoot, PROJECT_AGENTS), from: "project" as const }]),
    ...(userRoot === undefined ? [] : [{ path: userRoot, from: "yours" as const }]),
  ];
}

/** The names of a folder's agents, in order. */
function namesIn(folder: string): readonly string[] {
  try {
    return readdirSync(folder)
      .filter((entry) => entry.endsWith(".json") && PROMPT_NAME.test(entry.slice(0, -5)))
      .map((entry) => entry.slice(0, -5))
      .sort();
  } catch {
    return [];
  }
}

/** A file's text, or `undefined` when it cannot be read or is not a regular file. */
function readText(file: string): string | undefined {
  try {
    // A named pipe would hold the read, and with it the whole program, for good.
    if (!statSync(file).isFile()) return undefined;
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

/** Throws when something other than a regular file is at `file`: a named pipe would hold the write for good. */
function mustBeAFile(file: string): void {
  if (existsSync(file) && !statSync(file).isFile())
    throw new Error(`${file} is not a regular file.`);
}
