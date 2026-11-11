/**
 * Runtime configuration, read from environment variables.
 *
 * `loadConfig` takes the environment as an argument instead of reading
 * `process.env` itself, so it stays a pure function that tests can call with
 * any values. Only the composition root touches the real environment.
 */

export const DEFAULT_MODEL = "claude-opus-5-5";

/** Room for a full answer without risking an HTTP timeout on a non-streaming request. */
const DEFAULT_MAX_TOKENS = 16_000;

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

  return {
    apiKey,
    model: read(env, "TRANSPARENTTY_MODEL") ?? DEFAULT_MODEL,
    maxTokens: DEFAULT_MAX_TOKENS,
    thinkingDisplay: readThinkingDisplay(env),
    ...(baseUrl === undefined ? {} : { baseUrl }),
  };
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
