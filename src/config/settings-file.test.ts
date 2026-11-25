import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expectMode, posixTest } from "../../test/fixtures/system.ts";
import { ConfigError, DEFAULT_MODEL, loadConfig } from "./config.ts";
import {
  layered,
  readSettingsFile,
  settingsFileOf,
  withSettingsFile,
  writeSettingsFile,
} from "./settings-file.ts";

let base: string;
let file: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-settings-")));
  file = join(base, "settings.json");
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** The message of what reading `file` throws, after writing `text` into it. */
async function refusal(text: string): Promise<string> {
  await writeFile(file, text);
  const error = await readSettingsFile(file).catch((thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(ConfigError);
  return (error as ConfigError).message;
}

describe("settingsFileOf", () => {
  test("is in the XDG config folder, else under the home folder's .config, else nowhere", () => {
    expect(settingsFileOf({ XDG_CONFIG_HOME: "/x", HOME: "/h" }, "linux")).toBe(
      "/x/transparentty/settings.json",
    );
    expect(settingsFileOf({ XDG_CONFIG_HOME: " ", HOME: "/h" }, "linux")).toBe(
      "/h/.config/transparentty/settings.json",
    );
    expect(settingsFileOf({ APPDATA: "/a", HOME: "/h" }, "linux")).toBe(
      "/h/.config/transparentty/settings.json",
    );
    expect(settingsFileOf({}, "linux")).toBeUndefined();
  });

  test("is in Windows' roaming application data, beside the window's own file", () => {
    const env = { APPDATA: "C:\\Users\\o\\AppData\\Roaming", HOME: "C:\\Users\\o" };
    expect(settingsFileOf(env, "win32")).toBe(
      "C:\\Users\\o\\AppData\\Roaming\\transparentty\\settings.json",
    );
    expect(settingsFileOf({ ...env, XDG_CONFIG_HOME: "D:\\x" }, "win32")).toBe(
      "D:\\x\\transparentty\\settings.json",
    );
  });
});

describe("readSettingsFile", () => {
  test("gives no settings when there is no file", async () => {
    expect(await readSettingsFile(file)).toEqual({});
    expect(await readSettingsFile(join(base, "not-a-folder", "settings.json"))).toEqual({});
  });

  test("gives each setting the file names", async () => {
    await writeFile(file, '{ "OPENAI_BASE_URL": "m", "TRANSPARENTTY_MAX_ROUNDS": "50" }');
    expect(await readSettingsFile(file)).toEqual({
      OPENAI_BASE_URL: "m",
      TRANSPARENTTY_MAX_ROUNDS: "50",
    });
  });

  test("refuses a file that is not JSON, naming the file and never quoting its text", async () => {
    const message = await refusal('{ "ANTHROPIC_API_KEY": sk-ant-not-quoted }');
    expect(message).toStartWith(`${file} is not JSON.`);
    expect(message).not.toContain("sk-ant");
  });

  test("refuses anything but one object", async () => {
    for (const text of ["[]", '"ANTHROPIC_API_KEY"', "null"]) {
      expect(await refusal(text)).toContain("must hold one object");
    }
  });

  test("names every name that is not a setting and every value that is not a string, at once", async () => {
    const message = await refusal('{ "ANTHROPIC_API_KY": "k", "TRANSPARENTTY_MAX_ROUNDS": 50 }');
    expect(message).toBe(
      `${file} does not fit: "ANTHROPIC_API_KY" is not a setting; "TRANSPARENTTY_MAX_ROUNDS" must be a string.`,
    );
  });

  test("refuses a model it once could hold, saying a model is chosen in the Session panel", async () => {
    expect(await refusal('{ "OPENAI_MODEL": "m" }')).toBe(
      `${file} does not fit: "OPENAI_MODEL" is no longer a setting: a model is chosen in the Session panel (ADR-0050); take the line out.`,
    );
  });

  test("refuses the local server's port and token, which the window sets at each start", async () => {
    const why =
      "the window sets the local server's port and token at each start, and a start from a terminal reads them from the environment; take the line out";
    expect(
      await refusal('{ "TRANSPARENTTY_SERVER_PORT": "4100", "TRANSPARENTTY_SERVER_TOKEN": "t" }'),
    ).toBe(
      `${file} does not fit: "TRANSPARENTTY_SERVER_PORT" is no longer a setting: ${why}; "TRANSPARENTTY_SERVER_TOKEN" is no longer a setting: ${why}.`,
    );
  });

  test("refuses a file that is there and cannot be read", async () => {
    await mkdir(file);
    const error = await readSettingsFile(file).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).message).toBe(`${file} cannot be read (EISDIR).`);
  });
});

describe("layered", () => {
  test("lays the environment over the file, a blank value of it letting the file's through", () => {
    const { env, sources } = layered(
      {
        OPENAI_BASE_URL: "http://file/v1",
        ANTHROPIC_BASE_URL: "from-file",
        OPENAI_API_KEY: "file-key",
      },
      { ANTHROPIC_BASE_URL: "from-env", OPENAI_API_KEY: "", HOME: "/h" },
    );
    expect(env).toEqual({
      OPENAI_BASE_URL: "http://file/v1",
      ANTHROPIC_BASE_URL: "from-env",
      OPENAI_API_KEY: "file-key",
      HOME: "/h",
    });
    expect(Object.fromEntries(sources)).toEqual({
      OPENAI_BASE_URL: "file",
      ANTHROPIC_BASE_URL: "environment",
      OPENAI_API_KEY: "file",
    });
  });

  test("leaves the file's profiles folder under the environment's old name for it", () => {
    const { env, sources } = layered(
      { TRANSPARENTTY_PROFILES_DIR: "/from-file" },
      { TRANSPARENTTY_AGENTS_DIR: "/from-env" },
    );
    expect(env).not.toHaveProperty("TRANSPARENTTY_PROFILES_DIR");
    expect(sources.get("TRANSPARENTTY_PROFILES_DIR")).toBe("environment");
  });

  test("sets up a provider from the file alone", () => {
    const { env } = layered({ ANTHROPIC_API_KEY: "file-key" }, {});
    expect(loadConfig(env).providers[0]).toMatchObject({
      kind: "anthropic",
      apiKey: "file-key",
      model: DEFAULT_MODEL,
    });
  });
});

describe("writeSettingsFile", () => {
  test("writes the settings whole, in the page's order, readable by its owner alone, and leaves nothing beside", async () => {
    const inside = join(base, "transparentty", "settings.json");
    await writeSettingsFile(inside, { TRANSPARENTTY_MAX_ROUNDS: "5", ANTHROPIC_API_KEY: "k" });
    expect(await readFile(inside, "utf8")).toBe(
      '{\n  "ANTHROPIC_API_KEY": "k",\n  "TRANSPARENTTY_MAX_ROUNDS": "5"\n}\n',
    );
    await expectMode(inside, 0o600);
    await writeSettingsFile(inside, { OPENAI_BASE_URL: "m" });
    expect(await readSettingsFile(inside)).toEqual({ OPENAI_BASE_URL: "m" });
    expect(await readdir(join(base, "transparentty"))).toEqual(["settings.json"]);
  });

  test("leaves no new file beside, with the keys in it, when the save fails", async () => {
    // A folder where the file should be: the new file is written, and renaming it over the folder fails.
    const inside = join(base, "transparentty", "settings.json");
    await mkdir(inside, { recursive: true });
    const error = await writeSettingsFile(inside, { ANTHROPIC_API_KEY: "k" }).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(Error);
    expect(await readdir(join(base, "transparentty"))).toEqual(["settings.json"]);
  });
});

describe("withSettingsFile", () => {
  test("gives a script the settings file under its environment, as the agent reads them", async () => {
    await writeSettingsFile(join(base, "transparentty", "settings.json"), {
      ANTHROPIC_BASE_URL: "from-file",
      OPENAI_BASE_URL: "http://file/v1",
    });
    const env = await withSettingsFile({ XDG_CONFIG_HOME: base, ANTHROPIC_BASE_URL: "from-env" });
    const { ANTHROPIC_BASE_URL, OPENAI_BASE_URL } = env;
    expect([ANTHROPIC_BASE_URL, OPENAI_BASE_URL]).toEqual(["from-env", "http://file/v1"]);
    expect(await withSettingsFile({})).toEqual({});
  });
});

describe("a named pipe where the settings file should be", () => {
  posixTest("is refused, naming the file, as its read would wait for good", async () => {
    execFileSync("mkfifo", [file]);

    const error = await readSettingsFile(file).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).message).toBe(`${file} is not a regular file.`);
  });
});
