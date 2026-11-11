import { describe, expect, test } from "bun:test";
import { ConfigError, DEFAULT_MODEL, loadConfig } from "./config.ts";

describe("loadConfig", () => {
  test("needs only an API key and fills in defaults for the rest", () => {
    const config = loadConfig({ ANTHROPIC_API_KEY: "test-key" });

    expect(config).toEqual({
      apiKey: "test-key",
      model: DEFAULT_MODEL,
      maxTokens: 16_000,
      thinkingDisplay: "summarized",
    });
  });

  test("lets thinking summaries be switched off", () => {
    const config = loadConfig({ ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_THINKING: "omitted" });

    expect(config.thinkingDisplay).toBe("omitted");
  });

  test("rejects an unknown thinking display, naming the allowed values", () => {
    const env = { ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_THINKING: "verbose" };

    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).toThrow('must be "summarized" or "omitted", not "verbose"');
  });

  test("takes the model and base URL from the environment when given", () => {
    const config = loadConfig({
      ANTHROPIC_API_KEY: "test-key",
      TRANSPARENTTY_MODEL: "claude-haiku-5-5",
      ANTHROPIC_BASE_URL: "http://localhost:8080",
    });

    expect(config.model).toBe("claude-haiku-5-5");
    expect(config.baseUrl).toBe("http://localhost:8080");
  });

  test("trims surrounding whitespace from values", () => {
    const config = loadConfig({ ANTHROPIC_API_KEY: "  test-key\n" });

    expect(config.apiKey).toBe("test-key");
  });

  test("treats blank optional values as absent", () => {
    const config = loadConfig({
      ANTHROPIC_API_KEY: "test-key",
      TRANSPARENTTY_MODEL: "  ",
      ANTHROPIC_BASE_URL: "",
    });

    expect(config.model).toBe(DEFAULT_MODEL);
    expect(Object.keys(config)).not.toContain("baseUrl");
  });

  test.each([
    ["missing", {}],
    ["empty", { ANTHROPIC_API_KEY: "" }],
    ["blank", { ANTHROPIC_API_KEY: "   " }],
  ])("rejects a %s API key with an actionable message", (_label, env) => {
    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).toThrow("ANTHROPIC_API_KEY is not set");
  });
});
