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
      silenceLimitMs: 60_000,
    });
  });

  test.each([
    ["300", 300_000],
    ["2.5", 2500],
    ["0", undefined],
    ["0.0", undefined],
  ])(
    "reads a silence limit of %p seconds as %p milliseconds, and 0 as no limit",
    (value, limit) => {
      const config = loadConfig({ ANTHROPIC_API_KEY: "k", TRANSPARENTTY_SILENCE_SECONDS: value });

      expect(config.silenceLimitMs).toBe(limit);
    },
  );

  test.each(["-1", "soon", "1e3", "60s", "."])("rejects a silence limit of %p", (value) => {
    expect(() =>
      loadConfig({ ANTHROPIC_API_KEY: "k", TRANSPARENTTY_SILENCE_SECONDS: value }),
    ).toThrow("TRANSPARENTTY_SILENCE_SECONDS must be a number of seconds, 0 or more.");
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

  test("takes a fixed server token when it is long enough", () => {
    const token = "a".repeat(32);

    const config = loadConfig({ ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_SERVER_TOKEN: token });

    expect(config.serverToken).toBe(token);
  });

  test.each([
    ["short", "a".repeat(31)],
    ["spaced", `${"a".repeat(20)} ${"b".repeat(20)}`],
    ["non-ASCII", "é".repeat(40)],
  ])("rejects a %s server token without repeating it", (_label, token) => {
    const env = { ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_SERVER_TOKEN: token };

    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).not.toThrow(token);
  });

  test("takes a fixed server port", () => {
    const config = loadConfig({ ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_SERVER_PORT: "4100" });

    expect(config.serverPort).toBe(4100);
  });

  test("leaves the port to the operating system when none is set", () => {
    const config = loadConfig({ ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_SERVER_PORT: " " });

    expect(Object.keys(config)).not.toContain("serverPort");
  });

  test.each([
    ["a privileged port", "80"],
    ["a port past the last one", "65536"],
    ["a fraction", "4100.5"],
    ["a word", "auto"],
    ["a negative number", "-4100"],
  ])("rejects %s as the server port", (_label, value) => {
    const env = { ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_SERVER_PORT: value };

    expect(() => loadConfig(env)).toThrow("TRANSPARENTTY_SERVER_PORT must be a whole number");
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
