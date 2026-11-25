/**
 * The settings file (ADR-0049): `settings.json` in the config folder, the
 * environment's names with string values. The environment is laid over it,
 * so a value set there wins for the run; a blank one does not count, as
 * `loadConfig` reads a blank value as unset. No file means no settings. A
 * file that cannot be read, is not JSON or does not fit stops the start,
 * with every problem at once, since a misspelled name would otherwise be
 * dropped without a word.
 *
 *     { "OPENAI_BASE_URL": "http://127.0.0.1:1234/v1", "TRANSPARENTTY_MAX_ROUNDS": "50" }
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { SETTING_NAMES, type SettingName } from "../core/settings.ts";
import { codeOf } from "../tools/folder.ts";
import { ConfigError, type Environment, type Platform, pathsOf } from "./config.ts";

/** What the file holds, by name. */
export type Settings = Readonly<Partial<Record<SettingName, string>>>;

/** Where a setting's value comes from. A setting with neither has its default. */
export type Source = "environment" | "file";

/** The environment the configuration is read from, with the file under it, and where each setting set came from. */
export type Layered = {
  readonly env: Environment;
  readonly sources: ReadonlyMap<SettingName, Source>;
};

const KNOWN: ReadonlySet<string> = new Set(SETTING_NAMES);

/** Why the local server's port and token are no longer settings (ADR-0049, decision 3, as amended). */
const SERVER_SET_BY =
  "the window sets the local server's port and token at each start, and a start from a terminal reads them from the environment; take the line out";

/** Names the file held once and may not any more, each with why; refused, saying so, rather than read. */
const RETIRED: Readonly<Record<string, string>> = {
  ANTHROPIC_MODEL: "a model is chosen in the Session panel (ADR-0050); take the line out",
  OPENAI_MODEL: "a model is chosen in the Session panel (ADR-0050); take the line out",
  TRANSPARENTTY_SERVER_PORT: SERVER_SET_BY,
  TRANSPARENTTY_SERVER_TOKEN: SERVER_SET_BY,
};

/**
 * `$XDG_CONFIG_HOME/transparentty/settings.json`, else on Windows under
 * `%APPDATA%`, beside the window's own file (ADR-0058), else under
 * `~/.config`; `undefined` when none can be named.
 */
export function settingsFileOf(
  env: Environment,
  platform: Platform = process.platform,
): string | undefined {
  const { XDG_CONFIG_HOME, APPDATA, HOME } = env;
  const paths = pathsOf(platform);
  const config = given(XDG_CONFIG_HOME);
  if (config !== undefined) return paths.join(config, "transparentty", "settings.json");
  const roaming = platform === "win32" ? given(APPDATA) : undefined;
  if (roaming !== undefined) return paths.join(roaming, "transparentty", "settings.json");
  const home = given(HOME);
  return home === undefined
    ? undefined
    : paths.join(home, ".config", "transparentty", "settings.json");
}

/**
 * The settings `file` holds; none when there is no file.
 *
 * @throws {ConfigError} when the file cannot be read, is not JSON, or does not fit.
 */
export async function readSettingsFile(file: string): Promise<Settings> {
  // A named pipe would hold the read for good; a folder is left to the read, which names it.
  const facts = await stat(file).catch(() => undefined);
  if (facts !== undefined && !facts.isFile() && !facts.isDirectory()) {
    throw new ConfigError(`${file} is not a regular file.`);
  }
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    const code = codeOf(error);
    if (code === "ENOENT" || code === "ENOTDIR") return {};
    throw new ConfigError(`${file} cannot be read (${code}).`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // A parser's message can quote the text, and the text can hold a key.
    throw new ConfigError(`${file} is not JSON. Its text is not shown, as it may hold a key.`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ConfigError(
      `${file} must hold one object: each field a setting's name, its value a string.`,
    );
  }
  const settings: Partial<Record<SettingName, string>> = {};
  const problems: string[] = [];
  for (const [name, setting] of Object.entries(value)) {
    const retired = RETIRED[name];
    if (retired !== undefined) problems.push(`"${name}" is no longer a setting: ${retired}`);
    else if (!isSettingName(name)) problems.push(`"${name}" is not a setting`);
    else if (typeof setting !== "string") problems.push(`"${name}" must be a string`);
    else settings[name] = setting;
  }
  if (problems.length > 0) throw new ConfigError(`${file} does not fit: ${problems.join("; ")}.`);
  return settings;
}

/**
 * Writes the settings, whole, in the page's order, as a file only its owner
 * can read: a new file made with mode 600 and renamed over the old one, so
 * the file is never half written (ADR-0049). Makes its folder when missing.
 * When the write or the rename fails, the new file is removed before the
 * error goes on, since it holds the keys.
 */
export async function writeSettingsFile(file: string, settings: Settings): Promise<void> {
  const ordered = Object.fromEntries(
    SETTING_NAMES.flatMap((name) => {
      const value = settings[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const fresh = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(fresh, `${JSON.stringify(ordered, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    await rename(fresh, file);
  } catch (error) {
    // The error that stopped the save is the one to report, not one from tidying up.
    await rm(fresh, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * The environment a script reads its configuration from: the settings file
 * under the environment, as the agent reads it (ADR-0049).
 *
 * @throws {ConfigError} when the file cannot be read, is not JSON, or does not fit.
 */
export async function withSettingsFile(env: Environment): Promise<Environment> {
  const file = settingsFileOf(env);
  return layered(file === undefined ? {} : await readSettingsFile(file), env).env;
}

/** The environment with the file's settings under it: a setting the environment leaves unset or blank takes the file's value. */
export function layered(settings: Settings, env: Environment): Layered {
  const merged: Record<string, string | undefined> = { ...env };
  const sources = new Map<SettingName, Source>();
  for (const name of SETTING_NAMES) {
    if (setInEnvironment(env, name)) sources.set(name, "environment");
    else if (given(settings[name]) !== undefined) {
      merged[name] = settings[name];
      sources.set(name, "file");
    }
  }
  return { env: merged, sources };
}

/** Whether the environment sets this one, the profiles folder by its old name too, which `loadConfig` still reads. */
function setInEnvironment(env: Environment, name: SettingName): boolean {
  if (given(env[name]) !== undefined) return true;
  const { TRANSPARENTTY_AGENTS_DIR: oldName } = env;
  return name === "TRANSPARENTTY_PROFILES_DIR" && given(oldName) !== undefined;
}

function isSettingName(name: string): name is SettingName {
  return KNOWN.has(name);
}

/** A value, with a blank one counted as none. */
function given(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === "" ? undefined : trimmed;
}
