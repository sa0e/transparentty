/**
 * The prompts folders (ADR-0030): the user's, for every project, and the
 * project's `.transparentty/prompts`, the project's winning on a shared name;
 * and the project's `AGENTS.md`. The program writes one file here unasked:
 * the user's `system-prompt.md`, from the stock template, when it is missing.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_PROMPT, PROMPT_NAME, STOCK_TEMPLATE } from "../core/system-prompt.ts";

/** The project's prompts folder, relative to the project. */
export const PROJECT_PROMPTS = ".transparentty/prompts";
/** The project's instructions, at its root. */
export const AGENTS_FILE = "AGENTS.md";

/** A file read for the system prompt: where it is, and its text as written. */
export type PromptFile = { readonly file: string; readonly text: string };

/**
 * Writes the user's `system-prompt.md` from the stock template when it is
 * missing, and returns the file it wrote; never writes over one that is
 * there, so the user's edits stand. The folder is the user's alone (700),
 * as the sessions' is.
 */
export function ensureSystemPrompt(userRoot: string): string | undefined {
  const file = join(userRoot, `${DEFAULT_PROMPT}.md`);
  mkdirSync(userRoot, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(file, STOCK_TEMPLATE, { flag: "wx", mode: 0o600 });
    return file;
  } catch (error) {
    if (codeOf(error) === "EEXIST") return undefined;
    throw error;
  }
}

/** A prompt by name: the project's, else the user's; `undefined` when neither folder holds one that can be read. */
export function readPrompt(
  userRoot: string,
  projectRoot: string,
  name: string,
): PromptFile | undefined {
  if (!PROMPT_NAME.test(name)) return undefined;
  for (const folder of [join(projectRoot, PROJECT_PROMPTS), userRoot]) {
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

/** A file's text, or `undefined` when it cannot be read: missing, a folder, or not ours to read. */
function readText(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

function codeOf(error: unknown): string | undefined {
  return error instanceof Error && "code" in error ? String(error.code) : undefined;
}
