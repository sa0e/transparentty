/**
 * The prompts folders (ADR-0030): the user's, for every project, and the
 * project's `.transparentty/prompts`, the project's winning on a shared name;
 * and the project's `AGENTS.md`. The program writes the user's `code.md`
 * here unasked, from the stock template, when it is missing, and its other
 * stock prompts when one is first needed.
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
import { join } from "node:path";
import {
  CHAT_PROMPT,
  CHAT_TEMPLATE,
  DEFAULT_PROMPT,
  type ListedPrompt,
  OLD_DEFAULT_PROMPT,
  OUTPUT_LIMIT_PROMPT,
  OUTPUT_LIMIT_TEMPLATE,
  PROMPT_NAME,
  RATION_PROMPT,
  RATION_TEMPLATE,
  RELIEF_PROMPT,
  RELIEF_START_PROMPT,
  RELIEF_START_TEMPLATE,
  RELIEF_TEMPLATE,
  STOCK_TEMPLATE,
  SUMMARY_PROMPT,
  SUMMARY_TEMPLATE,
} from "../core/system-prompt.ts";

/** The project's prompts folder, relative to the project. */
export const PROJECT_PROMPTS = ".transparentty/prompts";
/** The project's instructions, at its root. */
export const AGENTS_FILE = "AGENTS.md";

/** A file read for the system prompt: where it is, and its text as written. */
export type PromptFile = { readonly file: string; readonly text: string };

/**
 * Writes the user's `code.md` from the stock template when it is missing,
 * and returns the file it wrote; never writes over one that is there, so the
 * user's edits stand. The folder is the user's alone (700), as the sessions' is.
 */
export function ensureCodePrompt(userRoot: string): string | undefined {
  return ensurePrompt(userRoot, DEFAULT_PROMPT, STOCK_TEMPLATE);
}

/**
 * Moves the user's `system-prompt.md` to `code.md`, the default's new name
 * (ADR-0054, decision 18), and returns both files; `undefined` when there is
 * none to move, or `code.md` is there already, which then stands, or the
 * move failed. The project's prompts are left as they are.
 */
export function moveOldDefaultPrompt(
  userRoot: string,
): { readonly from: string; readonly to: string } | undefined {
  const from = join(userRoot, `${OLD_DEFAULT_PROMPT}.md`);
  const to = join(userRoot, `${DEFAULT_PROMPT}.md`);
  if (!existsSync(from) || existsSync(to)) return undefined;
  try {
    renameSync(from, to);
    return { from, to };
  } catch {
    return undefined;
  }
}

/** Writes the user's `chat.md` from its stock template when it is missing (ADR-0054); never over one there. */
export function ensureChatPrompt(userRoot: string): string | undefined {
  return ensurePrompt(userRoot, CHAT_PROMPT, CHAT_TEMPLATE);
}

/**
 * Writes the user's `ration.md` from its stock template when it is missing
 * (ADR-0032, decision 6), and returns the file it wrote; never over one that
 * is there.
 */
export function ensureRationPrompt(userRoot: string): string | undefined {
  return ensurePrompt(userRoot, RATION_PROMPT, RATION_TEMPLATE);
}

/** Writes the user's `summary.md` from its stock template when it is missing (ADR-0032); never over one there. */
export function ensureSummaryPrompt(userRoot: string): string | undefined {
  return ensurePrompt(userRoot, SUMMARY_PROMPT, SUMMARY_TEMPLATE);
}

/** Writes the user's `output-limit.md` from its stock template when it is missing (ADR-0043); never over one there. */
export function ensureOutputLimitPrompt(userRoot: string): string | undefined {
  return ensurePrompt(userRoot, OUTPUT_LIMIT_PROMPT, OUTPUT_LIMIT_TEMPLATE);
}

/** Writes the user's `relief.md` from its stock template when it is missing (ADR-0044); never over one there. */
export function ensureReliefPrompt(userRoot: string): string | undefined {
  return ensurePrompt(userRoot, RELIEF_PROMPT, RELIEF_TEMPLATE);
}

/** Writes the user's `relief-start.md` from its stock template when it is missing (ADR-0044); never over one there. */
export function ensureReliefStartPrompt(userRoot: string): string | undefined {
  return ensurePrompt(userRoot, RELIEF_START_PROMPT, RELIEF_START_TEMPLATE);
}

/** Writes one of the user's prompts from its template when it is missing, and returns the file it wrote. */
function ensurePrompt(userRoot: string, name: string, template: string): string | undefined {
  const file = join(userRoot, `${name}.md`);
  mkdirSync(userRoot, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(file, template, { flag: "wx", mode: 0o600 });
    return file;
  } catch (error) {
    if (codeOf(error) === "EEXIST") return undefined;
    throw error;
  }
}

/**
 * A prompt by name: the project's, else the user's; `undefined` when neither
 * folder holds one that can be read. A chat has no project (ADR-0054).
 */
export function readPrompt(
  userRoot: string,
  projectRoot: string | undefined,
  name: string,
): PromptFile | undefined {
  if (!PROMPT_NAME.test(name)) return undefined;
  const folders = projectRoot === undefined ? [] : [join(projectRoot, PROJECT_PROMPTS)];
  for (const folder of [...folders, userRoot]) {
    const file = join(folder, `${name}.md`);
    const text = readText(file);
    if (text !== undefined) return { file, text };
  }
  return undefined;
}

/** The project's `AGENTS.md` at its root, when it has one that can be read. */
export function readAgentsFile(projectRoot: string): PromptFile | undefined {
  const file = join(projectRoot, AGENTS_FILE);
  const text = readText(file);
  return text === undefined ? undefined : { file, text };
}

/**
 * Every prompt the page can offer: the project's, then the user's, each in
 * the order of their names; one of the user's that a project's prompt of the
 * same name hides is listed, marked.
 */
export function listPrompts(
  userRoot: string,
  projectRoot: string | undefined,
): readonly ListedPrompt[] {
  const project =
    projectRoot === undefined ? [] : promptsIn(join(projectRoot, PROJECT_PROMPTS), "project");
  const shadowing = new Set(project.map(({ name }) => name));
  const yours = promptsIn(userRoot, "yours").map((prompt) =>
    shadowing.has(prompt.name) ? { ...prompt, hidden: true as const } : prompt,
  );
  return [...project, ...yours];
}

/**
 * Writes one of the user's prompts, whole, the only place the page writes
 * (ADR-0030, decision 14), and returns its file. The name must be a prompt's.
 *
 * @throws {RangeError} for a name that could lead outside the folder.
 */
export function savePrompt(userRoot: string, name: string, text: string): string {
  const file = userFile(userRoot, name);
  mkdirSync(userRoot, { recursive: true, mode: 0o700 });
  mustBeAFile(file);
  writeFileSync(file, text, { mode: 0o600 });
  return file;
}

/**
 * Deletes one of the user's prompts, and returns its file; `undefined` when
 * there is none of that name. A deleted `code.md` or `chat.md` is written
 * again from its stock template when the next conversation of its side starts.
 *
 * @throws {RangeError} for a name that could lead outside the folder.
 */
export function deletePrompt(userRoot: string, name: string): string | undefined {
  const file = userFile(userRoot, name);
  try {
    unlinkSync(file);
    return file;
  } catch (error) {
    if (codeOf(error) === "ENOENT") return undefined;
    throw error;
  }
}

function userFile(userRoot: string, name: string): string {
  if (!PROMPT_NAME.test(name)) throw new RangeError(`Not a prompt's name: ${name}`);
  return join(userRoot, `${name}.md`);
}

/** The prompts of one folder that can be read, in the order of their names. */
function promptsIn(folder: string, from: ListedPrompt["from"]): ListedPrompt[] {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return [];
  }
  return names
    .filter((entry) => entry.endsWith(".md") && PROMPT_NAME.test(entry.slice(0, -3)))
    .sort()
    .flatMap((entry) => {
      const file = join(folder, entry);
      const text = readText(file);
      return text === undefined ? [] : [{ name: entry.slice(0, -3), from, file, text }];
    });
}

/** A file's text, or `undefined` when it cannot be read: missing, a folder, not ours to read, or not a regular file. */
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

function codeOf(error: unknown): string | undefined {
  return error instanceof Error && "code" in error ? String(error.code) : undefined;
}
