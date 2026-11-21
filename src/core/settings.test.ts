import { describe, expect, test } from "bun:test";
import { listSettings, SETTING_NAMES, type SettingName } from "./settings.ts";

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
      values: { OPENAI_MODEL: "from-file", ANTHROPIC_MODEL: "from-env" },
      sources: new Map([
        ["OPENAI_MODEL", "file"],
        ["ANTHROPIC_MODEL", "environment"],
      ] as const),
      defaults: { ANTHROPIC_MODEL: "the-default", TRANSPARENTTY_COMMAND_SECONDS: "120" },
    };
    expect(listed("OPENAI_MODEL", given)).toEqual({
      name: "OPENAI_MODEL",
      source: "file",
      value: "from-file",
    });
    expect(listed("ANTHROPIC_MODEL", given)?.value).toBe("from-env");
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
    expect(listed("TRANSPARENTTY_SERVER_TOKEN", given)).toEqual({
      name: "TRANSPARENTTY_SERVER_TOKEN",
      source: "default",
      secret: true,
    });
  });
});
