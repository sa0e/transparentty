import { describe, expect, test } from "bun:test";
import { anthropicOf, ConfigError, DEFAULT_MODEL, defaultsIn, loadConfig } from "./config.ts";

describe("loadConfig", () => {
  test("keeps sessions where the setting says, else in the XDG data folder, else under the home folder", () => {
    const key = { ANTHROPIC_API_KEY: "test-key" };
    expect(
      loadConfig(
        { ...key, HOME: "/h", XDG_DATA_HOME: "/x", TRANSPARENTTY_SESSIONS_DIR: "/s" },
        "linux",
      ).sessionsRoot,
    ).toBe("/s");
    expect(loadConfig({ ...key, HOME: "/h", XDG_DATA_HOME: "/x" }, "linux").sessionsRoot).toBe(
      "/x/transparentty/sessions",
    );
    expect(loadConfig({ ...key, HOME: "/h" }, "linux").sessionsRoot).toBe(
      "/h/.local/share/transparentty/sessions",
    );
    expect(loadConfig(key, "linux").sessionsRoot).toBeUndefined();
  });

  test("keeps the user's prompts beside the sessions, unless the setting names a folder", () => {
    const key = { ANTHROPIC_API_KEY: "test-key" };
    expect(
      loadConfig({ ...key, HOME: "/h", TRANSPARENTTY_PROMPTS_DIR: "/p" }, "linux").promptsRoot,
    ).toBe("/p");
    expect(loadConfig({ ...key, HOME: "/h", XDG_DATA_HOME: "/x" }, "linux").promptsRoot).toBe(
      "/x/transparentty/prompts",
    );
    expect(loadConfig({ ...key, HOME: "/h" }, "linux").promptsRoot).toBe(
      "/h/.local/share/transparentty/prompts",
    );
    expect(loadConfig(key, "linux").promptsRoot).toBeUndefined();
    expect(
      loadConfig({ ...key, HOME: "/h", TRANSPARENTTY_PROFILES_DIR: "/p" }, "linux").agentsRoot,
    ).toBe("/p");
    // Its old name is still read, and a folder named is never moved.
    const named = loadConfig({ ...key, HOME: "/h", TRANSPARENTTY_AGENTS_DIR: "/a" }, "linux");
    expect([named.agentsRoot, named.oldAgentsRoot]).toEqual(["/a", undefined]);
    const unnamed = loadConfig({ ...key, HOME: "/h" }, "linux");
    expect([unnamed.agentsRoot, unnamed.oldAgentsRoot]).toEqual([
      "/h/.local/share/transparentty/profiles",
      "/h/.local/share/transparentty/agents",
    ]);
    expect(loadConfig(key, "linux").agentsRoot).toBeUndefined();
    expect(
      loadConfig({ ...key, HOME: "/h", TRANSPARENTTY_MEMORY_DIR: "/m" }, "linux").memoryRoot,
    ).toBe("/m");
    expect(loadConfig({ ...key, HOME: "/h" }, "linux").memoryRoot).toBe(
      "/h/.local/share/transparentty/memory",
    );
    expect(loadConfig(key, "linux").memoryRoot).toBeUndefined();
  });

  test("keeps the user's data under Windows' local application data, which does not roam", () => {
    const key = { ANTHROPIC_API_KEY: "test-key" };
    const local = { ...key, LOCALAPPDATA: "C:\\Users\\o\\AppData\\Local", HOME: "C:\\Users\\o" };
    const config = loadConfig(local, "win32");
    expect([config.sessionsRoot, config.promptsRoot, config.agentsRoot, config.memoryRoot]).toEqual(
      [
        "C:\\Users\\o\\AppData\\Local\\transparentty\\sessions",
        "C:\\Users\\o\\AppData\\Local\\transparentty\\prompts",
        "C:\\Users\\o\\AppData\\Local\\transparentty\\profiles",
        "C:\\Users\\o\\AppData\\Local\\transparentty\\memory",
      ],
    );
    // XDG's folder, set for a stand-in, still comes first; Linux never reads LOCALAPPDATA.
    expect(loadConfig({ ...local, XDG_DATA_HOME: "D:\\x" }, "win32").sessionsRoot).toBe(
      "D:\\x\\transparentty\\sessions",
    );
    expect(loadConfig({ ...key, LOCALAPPDATA: "/l" }, "linux").sessionsRoot).toBeUndefined();
  });

  test("needs only Anthropic's key, and fills in Anthropic's defaults", () => {
    const config = loadConfig({ ANTHROPIC_API_KEY: "test-key" });

    expect(config).toEqual({
      providers: [
        {
          kind: "anthropic",
          apiKey: "test-key",
          model: DEFAULT_MODEL,
          thinkingDisplay: "summarized",
          silenceLimitMs: 60_000,
        },
      ],
      maxTokens: 16_000,
      resultChars: 30_000,
      searchSeconds: 10,
      commandSeconds: 120,
    });
  });

  test("lists an OpenAI-compatible endpoint when its address and model are set, after Anthropic", () => {
    const config = loadConfig({
      ANTHROPIC_API_KEY: "k",
      OPENAI_BASE_URL: "http://192.0.2.1:8080/v1",
      OPENAI_MODEL: "local-model",
    });

    expect(config.providers.map(({ kind }) => kind)).toEqual(["anthropic", "openai-compatible"]);
    expect(config.providers[1]).toEqual({
      kind: "openai-compatible",
      baseUrl: "http://192.0.2.1:8080/v1",
      model: "local-model",
      silenceLimitMs: 300_000,
    });
  });

  test("needs no Anthropic key when an OpenAI-compatible endpoint is set, and sends its key when given", () => {
    const config = loadConfig({
      OPENAI_BASE_URL: "http://192.0.2.1:8080/v1",
      OPENAI_MODEL: "local-model",
      OPENAI_API_KEY: "local-key",
    });

    expect(config.providers).toEqual([
      expect.objectContaining({ kind: "openai-compatible", apiKey: "local-key" }),
    ]);
  });

  test("lists Gemini when its key is set, after the other two, with a minute's silence", () => {
    const config = loadConfig({
      ANTHROPIC_API_KEY: "k",
      OPENAI_BASE_URL: "http://192.0.2.1:8080/v1",
      GEMINI_API_KEY: "google-key",
      GEMINI_BASE_URL: "http://127.0.0.1:9999/v1beta",
      GEMINI_MODEL: "gemini-3.8-flash",
    });

    expect(config.providers.map(({ kind }) => kind)).toEqual([
      "anthropic",
      "openai-compatible",
      "gemini",
    ]);
    expect(config.providers[2]).toEqual({
      kind: "gemini",
      apiKey: "google-key",
      baseUrl: "http://127.0.0.1:9999/v1beta",
      model: "gemini-3.8-flash",
      silenceLimitMs: 60_000,
    });
  });

  test("reads the account from the Admin key, apart from Anthropic's provider, at the provider's address", () => {
    const alone = loadConfig({ ANTHROPIC_ADMIN_KEY: " sk-ant-admin01-made-up " });
    expect(alone.anthropicAccount).toEqual({ adminKey: "sk-ant-admin01-made-up" });
    expect(alone.providers).toEqual([]);

    const both = loadConfig({
      ANTHROPIC_API_KEY: "k",
      ANTHROPIC_ADMIN_KEY: "a",
      ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
    });
    expect(both.anthropicAccount).toEqual({ adminKey: "a", baseUrl: "http://127.0.0.1:9" });
    expect(both.providers[0]).not.toHaveProperty("adminKey");
    expect(loadConfig({ ANTHROPIC_ADMIN_KEY: " " })).not.toHaveProperty("anthropicAccount");
    expect(loadConfig({ ANTHROPIC_BASE_URL: "http://a" })).not.toHaveProperty("anthropicAccount");
  });

  test("sets up Gemini from its key alone, its model left to its list and its address Google's", () => {
    const config = loadConfig({ GEMINI_API_KEY: "google-key", GEMINI_BASE_URL: " " });

    expect(config.providers).toEqual([
      { kind: "gemini", apiKey: "google-key", silenceLimitMs: 60_000 },
    ]);
  });

  test("sets up an OpenAI-compatible endpoint from its address alone, its model left to its list", () => {
    const config = loadConfig({
      ANTHROPIC_API_KEY: "k",
      OPENAI_BASE_URL: "https://api.openai.com/v1",
    });

    expect(config.providers.map(({ kind }) => kind)).toEqual(["anthropic", "openai-compatible"]);
    expect(config.providers[1]).not.toHaveProperty("model");
  });

  test.each([
    ["300", 300_000],
    ["2.5", 2500],
    ["0", undefined],
    ["0.0", undefined],
  ])(
    "reads a silence limit of %p seconds as %p milliseconds for every provider, and 0 as no limit",
    (value, limit) => {
      const config = loadConfig({
        ANTHROPIC_API_KEY: "k",
        OPENAI_BASE_URL: "http://192.0.2.1/v1",
        OPENAI_MODEL: "m",
        TRANSPARENTTY_SILENCE_SECONDS: value,
      });

      expect(config.providers.map(({ silenceLimitMs }) => silenceLimitMs)).toEqual([limit, limit]);
    },
  );

  test.each(["-1", "soon", "1e3", "60s", "."])("rejects a silence limit of %p", (value) => {
    expect(() =>
      loadConfig({ ANTHROPIC_API_KEY: "k", TRANSPARENTTY_SILENCE_SECONDS: value }),
    ).toThrow("TRANSPARENTTY_SILENCE_SECONDS must be a number of seconds, 0 or more.");
  });

  test("lets Anthropic's thinking summaries be switched off", () => {
    const config = loadConfig({ ANTHROPIC_API_KEY: "test-key", ANTHROPIC_THINKING: "omitted" });

    expect(anthropicOf(config).thinkingDisplay).toBe("omitted");
  });

  test("rejects an unknown thinking display, naming the allowed values", () => {
    const env = { ANTHROPIC_API_KEY: "test-key", ANTHROPIC_THINKING: "verbose" };

    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).toThrow('must be "summarized" or "omitted", not "verbose"');
  });

  test.each(["on", "off"])(
    "refuses ANTHROPIC_SDK, now retired, whatever its value: %p",
    (value) => {
      expect(() => loadConfig({ ANTHROPIC_API_KEY: "k", ANTHROPIC_SDK: value })).toThrow(
        "ANTHROPIC_SDK is no longer read: Anthropic is always reached through the official SDK now (ADR-0041). Remove it.",
      );
      // Blank is the same as absent, as for every setting.
      expect(loadConfig({ ANTHROPIC_API_KEY: "k", ANTHROPIC_SDK: " " }).providers).toHaveLength(1);
    },
  );

  test("refuses ANTHROPIC_CUSTOM_HEADERS with Anthropic set up, since the SDK would add it to every request", () => {
    const headers = { ANTHROPIC_CUSTOM_HEADERS: "x-extra: 1" };

    expect(() => loadConfig({ ...headers, ANTHROPIC_API_KEY: "k" })).toThrow(ConfigError);
    expect(() => loadConfig({ ...headers, ANTHROPIC_API_KEY: "k" })).toThrow(
      "ANTHROPIC_CUSTOM_HEADERS is set",
    );
    // Without Anthropic no SDK is made, so it changes nothing.
    const endpoint = { OPENAI_BASE_URL: "http://endpoint.test/v1", OPENAI_MODEL: "local" };
    expect(loadConfig({ ...headers, ...endpoint }).providers.map(({ kind }) => kind)).toEqual([
      "openai-compatible",
    ]);
  });

  test("takes Anthropic's model and base URL from the environment when given", () => {
    const config = loadConfig({
      ANTHROPIC_API_KEY: "test-key",
      ANTHROPIC_MODEL: "claude-haiku-5-5",
      ANTHROPIC_BASE_URL: "http://localhost:8080",
    });

    expect(anthropicOf(config)).toMatchObject({
      model: "claude-haiku-5-5",
      baseUrl: "http://localhost:8080",
    });
  });

  test.each([
    ["TRANSPARENTTY_MODEL", "ANTHROPIC_MODEL"],
    ["TRANSPARENTTY_THINKING", "ANTHROPIC_THINKING"],
  ])("refuses %s, which is now %s, naming the new name", (old, now) => {
    expect(() => loadConfig({ ANTHROPIC_API_KEY: "k", [old]: "x" })).toThrow(
      `${old} is now ${now}`,
    );
  });

  test("trims surrounding whitespace from values", () => {
    const config = loadConfig({ ANTHROPIC_API_KEY: "  test-key\n" });

    expect(anthropicOf(config).apiKey).toBe("test-key");
  });

  test("treats blank optional values as absent", () => {
    const config = loadConfig({
      ANTHROPIC_API_KEY: "test-key",
      ANTHROPIC_MODEL: "  ",
      ANTHROPIC_BASE_URL: "",
    });

    expect(anthropicOf(config).model).toBe(DEFAULT_MODEL);
    expect(Object.keys(anthropicOf(config))).not.toContain("baseUrl");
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

  test("takes a limit of rounds, and leaves it to the turns when none is set", () => {
    expect(
      loadConfig({ ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_MAX_ROUNDS: "3" }).maxRounds,
    ).toBe(3);
    expect(Object.keys(loadConfig({ ANTHROPIC_API_KEY: "test-key" }))).not.toContain("maxRounds");
  });

  test("caps a file tool's result at 30,000 characters unless told otherwise", () => {
    expect(loadConfig({ ANTHROPIC_API_KEY: "test-key" }).resultChars).toBe(30_000);
    expect(
      loadConfig({ ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_RESULT_CHARS: "100000" })
        .resultChars,
    ).toBe(100_000);
  });

  test("ends a command after 120 seconds unless told otherwise", () => {
    expect(loadConfig({ ANTHROPIC_API_KEY: "test-key" }).commandSeconds).toBe(120);
    expect(
      loadConfig({ ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_COMMAND_SECONDS: "30" })
        .commandSeconds,
    ).toBe(30);
  });

  test.each(["0", "601", "two", "1.5"])("rejects %p as the limit of a command", (value) => {
    const env = { ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_COMMAND_SECONDS: value };

    expect(() => loadConfig(env)).toThrow(
      "TRANSPARENTTY_COMMAND_SECONDS must be a whole number of seconds from 1 to 600.",
    );
  });

  test("ends a search after 10 seconds unless told otherwise", () => {
    expect(loadConfig({ ANTHROPIC_API_KEY: "test-key" }).searchSeconds).toBe(10);
    expect(
      loadConfig({ ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_SEARCH_SECONDS: "60" })
        .searchSeconds,
    ).toBe(60);
  });

  test.each(["0", "301", "ten", "1.5"])("rejects %p as the limit of a search", (value) => {
    const env = { ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_SEARCH_SECONDS: value };

    expect(() => loadConfig(env)).toThrow(
      "TRANSPARENTTY_SEARCH_SECONDS must be a whole number of seconds from 1 to 300.",
    );
  });

  test.each(["999", "1000001", "30k", "2.5", "-30000"])(
    "rejects %p as the cap of a result",
    (value) => {
      const env = { ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_RESULT_CHARS: value };

      expect(() => loadConfig(env)).toThrow(
        "TRANSPARENTTY_RESULT_CHARS must be a whole number of characters from 1000 to 1000000.",
      );
    },
  );

  test.each([
    ["zero, which would end every turn before it began", "0"],
    ["a fraction", "2.5"],
    ["a word", "many"],
    ["a negative number", "-1"],
  ])("rejects %s as the limit of rounds", (_label, value) => {
    const env = { ANTHROPIC_API_KEY: "test-key", TRANSPARENTTY_MAX_ROUNDS: value };

    expect(() => loadConfig(env)).toThrow(
      "TRANSPARENTTY_MAX_ROUNDS must be a whole number, 1 or more.",
    );
  });

  test.each([
    ["nothing", {}],
    ["an empty key", { ANTHROPIC_API_KEY: "" }],
    ["a blank key", { ANTHROPIC_API_KEY: "   " }],
  ])(
    "sets up no provider with %s, and still gives a configuration to start with",
    (_label, env) => {
      expect(loadConfig(env).providers).toEqual([]);
    },
  );

  test("gives the defaults of this run where each is one value, the folders as found", () => {
    const defaults = defaultsIn(loadConfig({ HOME: "/h" }, "linux"));
    expect(defaults).toMatchObject({
      TRANSPARENTTY_COMMAND_SECONDS: "120",
      TRANSPARENTTY_SESSIONS_DIR: "/h/.local/share/transparentty/sessions",
      TRANSPARENTTY_MEMORY_DIR: "/h/.local/share/transparentty/memory",
    });
    expect(defaults).not.toHaveProperty("TRANSPARENTTY_MAX_ROUNDS");
    expect(defaultsIn(loadConfig({}))).not.toHaveProperty("TRANSPARENTTY_SESSIONS_DIR");
  });

  test("says Anthropic's key is missing to a script that needs Anthropic", () => {
    const config = loadConfig({ OPENAI_BASE_URL: "http://192.0.2.1/v1", OPENAI_MODEL: "m" });

    expect(() => anthropicOf(config)).toThrow("ANTHROPIC_API_KEY is not set");
  });
});
