import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import type { ListedSetting } from "../../src/core/settings.ts";
import { applySettingsSaveEvent, fieldValueOf, valuesToSave } from "./settings.ts";

const filed: ListedSetting = { name: "OPENAI_BASE_URL", source: "file", value: "m", filed: true };
const unset: ListedSetting = { name: "TRANSPARENTTY_MAX_ROUNDS", source: "default" };
const key: ListedSetting = {
  name: "ANTHROPIC_API_KEY",
  source: "file",
  secret: true,
  ends: "wxyz",
  filed: true,
};

describe("the Settings sheet's saving", () => {
  test("starts a field with the file's value, and a secret's always empty", () => {
    expect([filed, unset, key].map(fieldValueOf)).toEqual(["m", "", ""]);
  });

  test("sends what changed, an emptied field to take a setting out, and never an empty secret", () => {
    const settings = [filed, unset, key];
    expect(valuesToSave(settings, { OPENAI_BASE_URL: "m ", TRANSPARENTTY_MAX_ROUNDS: "" })).toEqual(
      {},
    );
    expect(valuesToSave(settings, { OPENAI_BASE_URL: "", ANTHROPIC_API_KEY: "" })).toEqual({
      OPENAI_BASE_URL: "",
    });
    expect(
      valuesToSave(settings, { TRANSPARENTTY_MAX_ROUNDS: "40", ANTHROPIC_API_KEY: "k2" }),
    ).toEqual({ TRANSPARENTTY_MAX_ROUNDS: "40", ANTHROPIC_API_KEY: "k2" });
  });

  test("counts the saves the log records", () => {
    const saved = { kind: "settings_saved", file: "/f", changed: [], id: 1, time: 0 } as AgentEvent;
    const other = { kind: "prompt_deleted", name: "n", file: "/p", id: 2, time: 0 } as AgentEvent;
    expect([saved, other, saved].reduce(applySettingsSaveEvent, 0)).toBe(2);
  });
});
