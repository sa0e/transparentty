import { describe, expect, test } from "bun:test";
import {
  listSettings,
  SETTING_NAMES,
  type SettingName,
  secretsIn,
  settingChanges,
} from "./settings.ts";

/** The listing of one setting, out of a listing of all of them. */
function listed(name: SettingName, given: Parameters<typeof listSettings>[0]) {
  return listSettings(given).settings.find((setting) => setting.name === name);
}

const NOTHING = { values: {}, sources: new Map(), defaults: {} } as const;

describe("listSettings", () => {
  test("lists every setting in the page's order, with the file they are kept in", () => {
    const listing = listSettings({ ...NOTHING, file: "/c/transparentty/settings.json" });
    expect(listing.file).toBe("/c/transparentty/settings.json");
    expect(listing.settings.map(({ name }) => name)).toEqual([...SETTING_NAMES]);
  });

  test("gives a value set with where it comes from, and else its default", () => {
    const given = {
      values: { OPENAI_BASE_URL: "from-file", ANTHROPIC_BASE_URL: "from-env" },
      sources: new Map([
        ["OPENAI_BASE_URL", "file"],
        ["ANTHROPIC_BASE_URL", "environment"],
      ] as const),
      defaults: { ANTHROPIC_BASE_URL: "the-default", TRANSPARENTTY_COMMAND_SECONDS: "120" },
    };
    expect(listed("OPENAI_BASE_URL", given)).toEqual({
      name: "OPENAI_BASE_URL",
      source: "file",
      value: "from-file",
    });
    expect(listed("ANTHROPIC_BASE_URL", given)?.value).toBe("from-env");
    expect(listed("TRANSPARENTTY_COMMAND_SECONDS", given)).toEqual({
      name: "TRANSPARENTTY_COMMAND_SECONDS",
      source: "default",
      value: "120",
    });
    expect(listed("TRANSPARENTTY_MAX_ROUNDS", given)).toEqual({
      name: "TRANSPARENTTY_MAX_ROUNDS",
      source: "default",
    });
  });

  test("never gives a secret's value: only whether it is set, and the last four of a long one", () => {
    const long = "sk-ant-api03-0123456789-wxyz";
    const given = {
      values: { ANTHROPIC_API_KEY: long, OPENAI_API_KEY: "short-key" },
      sources: new Map([
        ["ANTHROPIC_API_KEY", "environment"],
        ["OPENAI_API_KEY", "file"],
      ] as const),
      defaults: {},
    };
    const listing = listSettings(given);
    expect(JSON.stringify(listing)).not.toContain("sk-ant");
    expect(JSON.stringify(listing)).not.toContain("short-key");
    expect(listed("ANTHROPIC_API_KEY", given)).toEqual({
      name: "ANTHROPIC_API_KEY",
      source: "environment",
      secret: true,
      ends: "wxyz",
    });
    expect(listed("OPENAI_API_KEY", given)).toEqual({
      name: "OPENAI_API_KEY",
      source: "file",
      secret: true,
    });
    expect(listed("OPENAI_API_KEY", NOTHING)).toEqual({
      name: "OPENAI_API_KEY",
      source: "default",
      secret: true,
    });
  });

  test("keeps the Admin key as secret as the provider keys, in the log as well", () => {
    const admin = "sk-ant-admin01-0123456789-abcd";
    const given = {
      values: { ANTHROPIC_ADMIN_KEY: admin },
      sources: new Map([["ANTHROPIC_ADMIN_KEY", "file"]] as const),
      defaults: {},
    };
    expect(JSON.stringify(listSettings(given))).not.toContain("sk-ant");
    expect(listed("ANTHROPIC_ADMIN_KEY", given)).toEqual({
      name: "ANTHROPIC_ADMIN_KEY",
      source: "file",
      secret: true,
      ends: "abcd",
    });
    expect(settingChanges({}, { ANTHROPIC_ADMIN_KEY: admin })).toEqual([
      { name: "ANTHROPIC_ADMIN_KEY", secret: "set" },
    ]);
  });
});

describe("listSettings, after a save", () => {
  test("marks what the file holds, and what differs from what the agent started with", () => {
    const given = {
      values: { OPENAI_BASE_URL: "new", ANTHROPIC_BASE_URL: "env" },
      sources: new Map([
        ["OPENAI_BASE_URL", "file"],
        ["ANTHROPIC_BASE_URL", "environment"],
      ] as const),
      defaults: {},
      filed: { OPENAI_BASE_URL: "new", ANTHROPIC_BASE_URL: "kept" },
      inEffect: { OPENAI_BASE_URL: "old", ANTHROPIC_BASE_URL: "env", OPENAI_API_KEY: " " },
    };
    expect(listed("OPENAI_BASE_URL", given)).toMatchObject({ filed: true, pending: true });
    expect(listed("ANTHROPIC_BASE_URL", given)).toEqual({
      name: "ANTHROPIC_BASE_URL",
      source: "environment",
      value: "env",
      filed: true,
    });
    // A blank value the agent started with is no value: nothing changed.
    expect(listed("OPENAI_API_KEY", given)).not.toHaveProperty("pending");
  });
});

describe("settingChanges", () => {
  test("names each setting changed, a value as it is, a secret only as set or cleared", () => {
    const changes = settingChanges(
      { ANTHROPIC_BASE_URL: "old", OPENAI_BASE_URL: "http://a/v1", ANTHROPIC_API_KEY: "old-key" },
      { ANTHROPIC_BASE_URL: "new", OPENAI_API_KEY: "new-key", ANTHROPIC_API_KEY: "old-key" },
    );
    expect(changes).toEqual([
      { name: "ANTHROPIC_BASE_URL", value: "new" },
      { name: "OPENAI_BASE_URL", cleared: true },
      { name: "OPENAI_API_KEY", secret: "set" },
    ]);
    expect(settingChanges({ ANTHROPIC_API_KEY: "k" }, {})).toEqual([
      { name: "ANTHROPIC_API_KEY", secret: "cleared" },
    ]);
  });
});

describe("secretsIn", () => {
  test("gives every key of the environment and of the file, the one in effect or not", () => {
    const environment = { ANTHROPIC_API_KEY: "env-key", OPENAI_API_KEY: " ", HOME: "/h" };
    const file = { ANTHROPIC_API_KEY: " file-key ", ANTHROPIC_ADMIN_KEY: "admin-key" };
    expect(secretsIn(environment, file)).toEqual([
      { name: "ANTHROPIC_API_KEY", value: "env-key" },
      { name: "ANTHROPIC_API_KEY", value: "file-key" },
      { name: "ANTHROPIC_ADMIN_KEY", value: "admin-key" },
    ]);
    expect(secretsIn({ ANTHROPIC_BASE_URL: "http://a" })).toEqual([]);
  });
});
