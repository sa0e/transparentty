/**
 * Runtime configuration, read from environment variables, with the settings
 * file laid under them by the composition root (ADR-0049).
 *
 * `loadConfig` takes the environment as an argument instead of reading
 * `process.env` itself, so it stays a pure function that tests can call with
 * any values. Only the composition root touches the real environment.
 */

import { posix, win32 } from "node:path";
import type { SettingName } from "../core/settings.ts";

export const DEFAULT_MODEL = "claude-opus-5-5";

/** The most a single reply may generate, thinking included. Room for a full answer. */
const DEFAULT_MAX_TOKENS = 16_000;

/**
 * How long a call may receive nothing before it is ended, per provider,
 * unless configured otherwise. A local model may load before its first byte.
 * Gemini's keep-alives, every 15 s while its model works, count as something
 * arriving (ADR-0052, decision 9).
 */
const DEFAULT_SILENCE_SECONDS = { anthropic: 60, "openai-compatible": 300, gemini: 60 } as const;

/**
 * Whether to ask Anthropic's model for a readable summary of its reasoning.
 * `omitted` sends no thinking setting at all and accepts the provider's default.
 */
export type ThinkingDisplay = "summarized" | "omitted";

/**
 * A provider the program can use, with what it needs. The program itself
 * names no provider and no model (ADR-0022, as the owner corrected it): a
 * provider is in the list when its own settings are present, and each brings
 * its own model.
 */
export type ProviderConfig =
  | ({ readonly kind: "anthropic" } & AnthropicSetUp)
  | {
      readonly kind: "openai-compatible";
      /** Up to and including the version, e.g. `http://host:8080/v1`. */
      readonly baseUrl: string;
      /** A local server may need none. */
      readonly apiKey?: string;
      /**
       * `OPENAI_MODEL`, set in the environment. Without it the endpoint's
       * first listed model is its default, once its list arrives (ADR-0050).
       */
      readonly model?: string;
      readonly silenceLimitMs?: number;
    }
  | {
      readonly kind: "gemini";
      readonly apiKey: string;
      /** Overrides Google's address, up to and including its version: a proxy, or a stand-in. */
      readonly baseUrl?: string;
      /** `GEMINI_MODEL`, set in the environment. Without it the first model offered is its default (ADR-0052). */
      readonly model?: string;
      readonly silenceLimitMs?: number;
    };

/** What Anthropic needs. */
type AnthropicSetUp = {
  readonly apiKey: string;
  /** Overrides the public endpoint, e.g. to point at a proxy. */
  readonly baseUrl?: string;
  readonly model: string;
  readonly thinkingDisplay: ThinkingDisplay;
  /** Absent when the limit on silence is switched off. */
  readonly silenceLimitMs?: number;
};

export type Config = {
  /**
   * The providers whose settings are present, in the list's order: Anthropic,
   * an OpenAI-compatible endpoint, then Gemini. The first answers a conversation that
   * names none. Empty when none is set up: the harness still starts, so that
   * one can be set up from the page (ADR-0049, decision 10).
   */
  providers: readonly ProviderConfig[];
  /**
   * Anthropic's account, read for what the organization has spent this
   * month and nothing else (ADR-0056, decision 12), when `ANTHROPIC_ADMIN_KEY`
   * is set. Apart from Anthropic's provider: the Admin API needs no API key,
   * and an API key reads no cost. It is read at `ANTHROPIC_BASE_URL`, as the
   * model calls are, so a stand-in can take it.
   */
  anthropicAccount?: { readonly adminKey: string; readonly baseUrl?: string };
  maxTokens: number;
  /**
   * The token a client of the local protocol server must present. When it is
   * not set, a new one is made for every run and shown on the terminal.
   */
  serverToken?: string;
  /**
   * The loopback port the local protocol server listens on. When it is not
   * set, the operating system chooses a free one for every run.
   */
  serverPort?: number;
  /**
   * How many model calls one prompt may make while the model asks for tools
   * (ADR-0023). When it is not set there is no limit, and Stop is the bound (ADR-0043).
   */
  maxRounds?: number;
  /**
   * The most characters one result of a file tool holds before it is cut,
   * saying where (ADR-0025, decision 2). Kept as a setting by the owner's
   * choice, to be tuned in use.
   */
  resultChars: number;
  /**
   * How long one search may run before it is ended, in seconds. A setting
   * by the owner's choice, like the cap of a result.
   */
  searchSeconds: number;
  /**
   * How long a command may run before it is ended, unless the model asks for
   * more, up to `MAX_COMMAND_SECONDS`. A setting by the owner's choice.
   */
  commandSeconds: number;
  /**
   * The folder that holds every project's sessions (ADR-0027, decision 1):
   * `TRANSPARENTTY_SESSIONS_DIR`, else `$XDG_DATA_HOME/transparentty/sessions`,
   * else `~/.local/share/transparentty/sessions`. Absent when none of the
   * three can be named, and the program then refuses to start.
   */
  sessionsRoot?: string;
  /**
   * The user's prompts folder, for every project (ADR-0030, decision 3):
   * `TRANSPARENTTY_PROMPTS_DIR`, else `$XDG_DATA_HOME/transparentty/prompts`,
   * else `~/.local/share/transparentty/prompts`, beside the sessions. Absent
   * when none of the three can be named.
   */
  promptsRoot?: string;
  /**
   * The user's profiles folder, for every project (ADR-0030, decision 7;
   * ADR-0034): `TRANSPARENTTY_PROFILES_DIR`, or its old name
   * `TRANSPARENTTY_AGENTS_DIR`, else `profiles` beside the prompts. Absent
   * when none can be named; then only the project's profiles exist.
   */
  agentsRoot?: string;
  /** The default profiles folder under its old name, `agents`, to be moved; absent when a folder is named. */
  oldAgentsRoot?: string;
  /**
   * The folder of agents' memories (ADR-0030, decision 13):
   * `TRANSPARENTTY_MEMORY_DIR`, else beside the prompts. Absent when none can
   * be named; then no agent has a memory.
   */
  memoryRoot?: string;
};

/** About 7,500 tokens: one result costs that much on every later request until it is trimmed. */
export const DEFAULT_RESULT_CHARS = 30_000;

/** Long enough to search this repository many times over; a pattern that runs away is ended. */
export const DEFAULT_SEARCH_SECONDS = 10;

/** Two minutes: enough for a test run or a build of this size (ADR-0025, decision 8). */
export const DEFAULT_COMMAND_SECONDS = 120;
/** The most a command may run, whatever it asks for, and the most the setting may be. */
export const MAX_COMMAND_SECONDS = 600;

export type Environment = Readonly<Record<string, string | undefined>>;

/** What a prompt given on the command line is told when no provider could answer it. */
export const NO_PROVIDER_TEXT =
  "No provider can answer here. Set ANTHROPIC_API_KEY for Anthropic, OPENAI_BASE_URL and OPENAI_MODEL for an OpenAI-compatible endpoint, or GEMINI_API_KEY and GEMINI_MODEL for Gemini, in the environment; the keys and the address can be kept in Settings instead.";

/** The configuration is missing something required or holds an unusable value. */
export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

/** Variables that belonged to the program and now belong to a provider. Set, they are refused with their new name. */
const MOVED: Readonly<Record<string, string>> = {
  TRANSPARENTTY_MODEL: "ANTHROPIC_MODEL",
  TRANSPARENTTY_THINKING: "ANTHROPIC_THINKING",
};

/** Settings that no longer mean anything. Set, they are refused, saying why. */
const RETIRED: Readonly<Record<string, string>> = {
  ANTHROPIC_SDK: "Anthropic is always reached through the official SDK now (ADR-0041)",
};

/** The system the program runs on, as `process.platform` names it. */
export type Platform = typeof process.platform;

/** The path rules of `platform`, so a test can name Windows' paths on Linux. */
export function pathsOf(platform: Platform): typeof posix {
  return platform === "win32" ? win32 : posix;
}

/** @param platform where the default folders are, Windows' being its own (ADR-0058). */
export function loadConfig(env: Environment, platform: Platform = process.platform): Config {
  for (const [old, now] of Object.entries(MOVED)) {
    if (read(env, old) !== undefined) {
      throw new ConfigError(
        `${old} is now ${now}: the model and its settings belong to a provider.`,
      );
    }
  }
  for (const [name, why] of Object.entries(RETIRED)) {
    if (read(env, name) !== undefined) {
      throw new ConfigError(`${name} is no longer read: ${why}. Remove it.`);
    }
  }
  const providers = [readAnthropic(env), readOpenAiCompatible(env), readGemini(env)].filter(
    (provider) => provider !== undefined,
  );
  const adminKey = read(env, "ANTHROPIC_ADMIN_KEY");
  const baseUrl = read(env, "ANTHROPIC_BASE_URL");
  const anthropicAccount =
    adminKey === undefined
      ? undefined
      : { adminKey, ...(baseUrl === undefined ? {} : { baseUrl }) };
  const serverToken = readServerToken(env);
  const serverPort = readServerPort(env);
  const maxRounds = readMaxRounds(env);
  const sessionsRoot = readDataFolder(env, "TRANSPARENTTY_SESSIONS_DIR", "sessions", platform);
  const promptsRoot = readDataFolder(env, "TRANSPARENTTY_PROMPTS_DIR", "prompts", platform);
  const namedProfiles =
    read(env, "TRANSPARENTTY_PROFILES_DIR") ?? read(env, "TRANSPARENTTY_AGENTS_DIR");
  const agentsRoot =
    namedProfiles ?? readDataFolder(env, "TRANSPARENTTY_PROFILES_DIR", "profiles", platform);
  // The default folder under its old name, which the harness moves the first time it starts.
  const oldAgentsRoot =
    namedProfiles === undefined
      ? readDataFolder(env, "TRANSPARENTTY_PROFILES_DIR", "agents", platform)
      : undefined;
  const memoryRoot = readDataFolder(env, "TRANSPARENTTY_MEMORY_DIR", "memory", platform);
  return {
    providers,
    ...(anthropicAccount === undefined ? {} : { anthropicAccount }),
    maxTokens: DEFAULT_MAX_TOKENS,
    resultChars: readResultChars(env),
    searchSeconds: readSearchSeconds(env),
    commandSeconds: readCommandSeconds(env),
    ...(serverToken === undefined ? {} : { serverToken }),
    ...(serverPort === undefined ? {} : { serverPort }),
    ...(maxRounds === undefined ? {} : { maxRounds }),
    ...(sessionsRoot === undefined ? {} : { sessionsRoot }),
    ...(promptsRoot === undefined ? {} : { promptsRoot }),
    ...(agentsRoot === undefined ? {} : { agentsRoot }),
    ...(oldAgentsRoot === undefined ? {} : { oldAgentsRoot }),
    ...(memoryRoot === undefined ? {} : { memoryRoot }),
  };
}

/**
 * What a setting left unset comes to in this run, where that is one value,
 * for the page to show beside "default" (ADR-0049): a rule for reasoning,
 * the three limits, and the four folders as this run found them.
 */
export function defaultsIn(config: Config): Partial<Record<SettingName, string>> {
  const defaults: Partial<Record<SettingName, string>> = {
    ANTHROPIC_THINKING: "summarized",
    TRANSPARENTTY_COMMAND_SECONDS: String(DEFAULT_COMMAND_SECONDS),
    TRANSPARENTTY_SEARCH_SECONDS: String(DEFAULT_SEARCH_SECONDS),
    TRANSPARENTTY_RESULT_CHARS: String(DEFAULT_RESULT_CHARS),
  };
  const folders = [
    ["TRANSPARENTTY_SESSIONS_DIR", config.sessionsRoot],
    ["TRANSPARENTTY_PROMPTS_DIR", config.promptsRoot],
    ["TRANSPARENTTY_PROFILES_DIR", config.agentsRoot],
    ["TRANSPARENTTY_MEMORY_DIR", config.memoryRoot],
  ] as const;
  for (const [name, folder] of folders) if (folder !== undefined) defaults[name] = folder;
  return defaults;
}

/**
 * A folder of the user's data: the setting named, else under XDG's data
 * folder, else on Windows under its local application data, which does not
 * roam with the profile (ADR-0058), else under the home folder.
 */
function readDataFolder(
  env: Environment,
  setting: string,
  name: string,
  platform: Platform,
): string | undefined {
  const set = read(env, setting);
  if (set !== undefined) return set;
  const paths = pathsOf(platform);
  const data = read(env, "XDG_DATA_HOME");
  if (data !== undefined) return paths.join(data, "transparentty", name);
  const local = platform === "win32" ? read(env, "LOCALAPPDATA") : undefined;
  if (local !== undefined) return paths.join(local, "transparentty", name);
  const home = read(env, "HOME");
  return home === undefined
    ? undefined
    : paths.join(home, ".local", "share", "transparentty", name);
}

/**
 * Anthropic's settings, for a script that only ever talks to Anthropic.
 *
 * @throws {ConfigError} if Anthropic is not in the list.
 */
export function anthropicOf(config: Config): Extract<ProviderConfig, { kind: "anthropic" }> {
  const found = config.providers.find((provider) => provider.kind === "anthropic");
  if (found?.kind !== "anthropic") {
    throw new ConfigError(
      "ANTHROPIC_API_KEY is not set. Set it in Settings, behind the gear, or in the environment (docs/settings.md).",
    );
  }
  return found;
}

/**
 * Anthropic is in the list when its key is set. It is reached through the
 * official SDK (ADR-0041), which reads `ANTHROPIC_CUSTOM_HEADERS` itself and
 * adds it to every request, whatever it is given; the harness sets its own
 * headers, so it refuses the variable rather than let a setting it does not
 * read change what is sent.
 */
function readAnthropic(env: Environment): ProviderConfig | undefined {
  const apiKey = read(env, "ANTHROPIC_API_KEY");
  if (apiKey === undefined) return undefined;
  if (read(env, "ANTHROPIC_CUSTOM_HEADERS") !== undefined) {
    throw new ConfigError(
      "ANTHROPIC_CUSTOM_HEADERS is set, and the SDK would add it to every request to Anthropic on its own. Unset it.",
    );
  }
  const baseUrl = read(env, "ANTHROPIC_BASE_URL");
  const silenceLimitMs = readSilenceLimit(env, DEFAULT_SILENCE_SECONDS.anthropic);
  return {
    kind: "anthropic",
    apiKey,
    ...(baseUrl === undefined ? {} : { baseUrl }),
    model: read(env, "ANTHROPIC_MODEL") ?? DEFAULT_MODEL,
    thinkingDisplay: readThinkingDisplay(env),
    ...(silenceLimitMs === undefined ? {} : { silenceLimitMs }),
  };
}

/** An OpenAI-compatible endpoint is in the list when its address is set (ADR-0050). */
function readOpenAiCompatible(env: Environment): ProviderConfig | undefined {
  const baseUrl = read(env, "OPENAI_BASE_URL");
  if (baseUrl === undefined) return undefined;
  const model = read(env, "OPENAI_MODEL");
  const apiKey = read(env, "OPENAI_API_KEY");
  const silenceLimitMs = readSilenceLimit(env, DEFAULT_SILENCE_SECONDS["openai-compatible"]);
  return {
    kind: "openai-compatible",
    baseUrl,
    ...(apiKey === undefined ? {} : { apiKey }),
    ...(model === undefined ? {} : { model }),
    ...(silenceLimitMs === undefined ? {} : { silenceLimitMs }),
  };
}

/** Gemini is in the list when its key is set (ADR-0052, decision 8). */
function readGemini(env: Environment): ProviderConfig | undefined {
  const apiKey = read(env, "GEMINI_API_KEY");
  if (apiKey === undefined) return undefined;
  const baseUrl = read(env, "GEMINI_BASE_URL");
  const model = read(env, "GEMINI_MODEL");
  const silenceLimitMs = readSilenceLimit(env, DEFAULT_SILENCE_SECONDS.gemini);
  return {
    kind: "gemini",
    apiKey,
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(model === undefined ? {} : { model }),
    ...(silenceLimitMs === undefined ? {} : { silenceLimitMs }),
  };
}

/** A fixed token outlives every run, so one that is short enough to guess is refused. */
function readServerToken(env: Environment): string | undefined {
  const token = read(env, "TRANSPARENTTY_SERVER_TOKEN");
  // Printable ASCII without spaces: what an HTTP header can carry unchanged.
  if (token !== undefined && !/^[\x21-\x7e]{32,}$/.test(token)) {
    throw new ConfigError(
      "TRANSPARENTTY_SERVER_TOKEN must be at least 32 characters, without spaces or non-ASCII characters.",
    );
  }
  return token;
}

/**
 * A fixed port gives the page one address for every run, which is what a
 * browser keys a bookmark and its stored layout by. Ports below 1024 need
 * privileges the program should never have.
 */
function readServerPort(env: Environment): number | undefined {
  const value = read(env, "TRANSPARENTTY_SERVER_PORT");
  if (value === undefined) return undefined;
  const port = /^\d{4,5}$/.test(value) ? Number(value) : Number.NaN;
  if (!(port >= 1024 && port <= 65_535)) {
    throw new ConfigError("TRANSPARENTTY_SERVER_PORT must be a whole number from 1024 to 65535.");
  }
  return port;
}

/** A limit of rounds the user chooses; without one, a turn goes on until it is done or stopped. */
function readMaxRounds(env: Environment): number | undefined {
  const value = read(env, "TRANSPARENTTY_MAX_ROUNDS");
  if (value === undefined) return undefined;
  const rounds = /^\d{1,4}$/.test(value) ? Number(value) : 0;
  if (rounds < 1) {
    throw new ConfigError("TRANSPARENTTY_MAX_ROUNDS must be a whole number, 1 or more.");
  }
  return rounds;
}

/** A cap below 1,000 characters could not hold a heading and one line; above 1,000,000 it caps nothing. */
function readResultChars(env: Environment): number {
  const value = read(env, "TRANSPARENTTY_RESULT_CHARS");
  if (value === undefined) return DEFAULT_RESULT_CHARS;
  const chars = /^\d{4,7}$/.test(value) ? Number(value) : 0;
  if (!(chars >= 1_000 && chars <= 1_000_000)) {
    throw new ConfigError(
      "TRANSPARENTTY_RESULT_CHARS must be a whole number of characters from 1000 to 1000000.",
    );
  }
  return chars;
}

/** A command's default limit: from 1 second to the most any command may run. */
function readCommandSeconds(env: Environment): number {
  const value = read(env, "TRANSPARENTTY_COMMAND_SECONDS");
  if (value === undefined) return DEFAULT_COMMAND_SECONDS;
  const seconds = /^\d{1,3}$/.test(value) ? Number(value) : 0;
  if (!(seconds >= 1 && seconds <= MAX_COMMAND_SECONDS)) {
    throw new ConfigError(
      `TRANSPARENTTY_COMMAND_SECONDS must be a whole number of seconds from 1 to ${MAX_COMMAND_SECONDS}.`,
    );
  }
  return seconds;
}

/** A search must be allowed to run, and must end: from 1 to 300 seconds. */
function readSearchSeconds(env: Environment): number {
  const value = read(env, "TRANSPARENTTY_SEARCH_SECONDS");
  if (value === undefined) return DEFAULT_SEARCH_SECONDS;
  const seconds = /^\d{1,3}$/.test(value) ? Number(value) : 0;
  if (!(seconds >= 1 && seconds <= 300)) {
    throw new ConfigError(
      "TRANSPARENTTY_SEARCH_SECONDS must be a whole number of seconds from 1 to 300.",
    );
  }
  return seconds;
}

/**
 * The limit on silence is on unless switched off with 0. Each provider has
 * its default; `TRANSPARENTTY_SILENCE_SECONDS`, when set, holds for every one.
 */
function readSilenceLimit(env: Environment, defaultSeconds: number): number | undefined {
  const value = read(env, "TRANSPARENTTY_SILENCE_SECONDS");
  const seconds = value === undefined ? defaultSeconds : Number(value);
  if (value !== undefined && !(/^\d+(\.\d+)?$/.test(value) && Number.isFinite(seconds))) {
    throw new ConfigError(
      "TRANSPARENTTY_SILENCE_SECONDS must be a number of seconds, 0 or more. 0 switches the limit off.",
    );
  }
  return seconds === 0 ? undefined : Math.round(seconds * 1000);
}

/** Summaries are on unless switched off: showing the model's reasoning is the default. */
function readThinkingDisplay(env: Environment): ThinkingDisplay {
  const value = read(env, "ANTHROPIC_THINKING") ?? "summarized";
  if (value !== "summarized" && value !== "omitted") {
    throw new ConfigError(`ANTHROPIC_THINKING must be "summarized" or "omitted", not "${value}".`);
  }
  return value;
}

/** Reads a variable, treating a blank value the same as an absent one. */
function read(env: Environment, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === "" ? undefined : value;
}
