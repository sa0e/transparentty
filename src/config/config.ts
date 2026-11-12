/**
 * Runtime configuration, read from environment variables.
 *
 * `loadConfig` takes the environment as an argument instead of reading
 * `process.env` itself, so it stays a pure function that tests can call with
 * any values. Only the composition root touches the real environment.
 */

export const DEFAULT_MODEL = "claude-opus-5-5";

/** The most a single reply may generate, thinking included. Room for a full answer. */
const DEFAULT_MAX_TOKENS = 16_000;

/** How long a call may receive nothing before it is ended, unless configured otherwise. */
const DEFAULT_SILENCE_SECONDS = 60;

/**
 * Whether to ask the model for a readable summary of its reasoning.
 * `omitted` sends no thinking setting at all and accepts the provider's default.
 */
export type ThinkingDisplay = "summarized" | "omitted";

export type Config = {
  apiKey: string;
  model: string;
  maxTokens: number;
  thinkingDisplay: ThinkingDisplay;
  /** Overrides the provider's public endpoint, e.g. to point at a proxy. */
  baseUrl?: string;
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
   * How long a call to the provider may receive nothing before it is ended as
   * failed, in milliseconds. Absent when the limit is switched off.
   */
  silenceLimitMs?: number;
};

export type Environment = Readonly<Record<string, string | undefined>>;

/** The configuration is missing something required or holds an unusable value. */
export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

export function loadConfig(env: Environment): Config {
  const apiKey = read(env, "ANTHROPIC_API_KEY");
  if (apiKey === undefined) {
    throw new ConfigError(
      "ANTHROPIC_API_KEY is not set. Copy .env.example to .env and add your key.",
    );
  }
  const baseUrl = read(env, "ANTHROPIC_BASE_URL");
  const serverToken = readServerToken(env);
  const serverPort = readServerPort(env);
  const silenceLimitMs = readSilenceLimit(env);

  return {
    apiKey,
    model: read(env, "TRANSPARENTTY_MODEL") ?? DEFAULT_MODEL,
    maxTokens: DEFAULT_MAX_TOKENS,
    thinkingDisplay: readThinkingDisplay(env),
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(serverToken === undefined ? {} : { serverToken }),
    ...(serverPort === undefined ? {} : { serverPort }),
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

/**
 * The limit on silence is on unless switched off with 0. A provider that is
 * slow to its first byte, such as a model that loads first, needs a longer one.
 */
function readSilenceLimit(env: Environment): number | undefined {
  const value = read(env, "TRANSPARENTTY_SILENCE_SECONDS");
  const seconds = value === undefined ? DEFAULT_SILENCE_SECONDS : Number(value);
  if (value !== undefined && !(/^\d+(\.\d+)?$/.test(value) && Number.isFinite(seconds))) {
    throw new ConfigError(
      "TRANSPARENTTY_SILENCE_SECONDS must be a number of seconds, 0 or more. 0 switches the limit off.",
    );
  }
  return seconds === 0 ? undefined : Math.round(seconds * 1000);
}

/** Summaries are on unless switched off: showing the model's reasoning is the default. */
function readThinkingDisplay(env: Environment): ThinkingDisplay {
  const value = read(env, "TRANSPARENTTY_THINKING") ?? "summarized";
  if (value !== "summarized" && value !== "omitted") {
    throw new ConfigError(
      `TRANSPARENTTY_THINKING must be "summarized" or "omitted", not "${value}".`,
    );
  }
  return value;
}

/** Reads a variable, treating a blank value the same as an absent one. */
function read(env: Environment, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === "" ? undefined : value;
}
