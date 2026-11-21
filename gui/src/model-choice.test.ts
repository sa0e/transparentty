import { describe, expect, test } from "bun:test";
import type { ProviderOffer } from "../../src/core/agent-event.ts";
import type { ModelLists } from "../../src/core/models.ts";
import {
  choiceOf,
  firstChoice,
  groupsOf,
  keyOf,
  levelsOf,
  NO_LAST_PICK,
  savedPick,
  savePick,
  startingChoice,
} from "./model-choice.ts";
import { listsText, modelOptionText, noEffortText, unlistedText } from "./text.ts";

const PROVIDERS: readonly ProviderOffer[] = [
  { name: "anthropic", model: "claude-opus-5-5", reasoning: "while_unchanged" },
  { name: "local", model: "coder", reasoning: "never" },
];

const LISTS: ModelLists = new Map([
  [
    "anthropic",
    {
      models: [
        { id: "claude-fable-5-2", name: "Claude Fable 5.2", reasons: true },
        {
          id: "claude-opus-5-5",
          name: "Claude Opus 5.5",
          reasons: true,
          efforts: ["low", "medium", "high", "xhigh", "max"],
        },
        { id: "claude-haiku-4-5-20251001", name: "Claude Haiku 4.5", reasons: false },
      ],
      time: 1,
      asking: false,
    },
  ],
  ["local", { problem: "Not Found", time: 1, asking: false }],
]);

describe("groupsOf", () => {
  test("offers each provider's model set up first, then the rest of its list in its order", () => {
    const [anthropic, local] = groupsOf(PROVIDERS, LISTS);
    expect(anthropic?.options.map(({ model }) => model)).toEqual([
      "claude-opus-5-5",
      "claude-fable-5-2",
      "claude-haiku-4-5-20251001",
    ]);
    expect(anthropic).toMatchObject({ listed: 3, problem: undefined, asking: false });
    expect(anthropic?.options[0]).toEqual({
      provider: "anthropic",
      model: "claude-opus-5-5",
      name: "Claude Opus 5.5",
      setUp: true,
      noReasoning: false,
      efforts: ["low", "medium", "high", "xhigh", "max"],
    });
    expect(anthropic?.options[2]).toMatchObject({ noReasoning: true, setUp: false });
    expect(local).toMatchObject({ listed: undefined, problem: "Not Found" });
    expect(local?.options).toEqual([
      { provider: "local", model: "coder", setUp: true, noReasoning: false },
    ]);
  });

  test("offers only the model set up while no list has arrived, and says it is being asked", () => {
    const [anthropic] = groupsOf(PROVIDERS, new Map([["anthropic", { asking: true }]]));
    expect(anthropic).toMatchObject({ asking: true, listed: undefined });
    expect(anthropic?.options.map(({ model }) => model)).toEqual(["claude-opus-5-5"]);
  });
});

describe("levelsOf", () => {
  test("gives a model's effort levels, or why it has none: no list yet, or none in it (ADR-0037)", () => {
    const groups = groupsOf(PROVIDERS, LISTS);
    expect(levelsOf(groups, { provider: "anthropic", model: "claude-opus-5-5" })).toEqual({
      levels: ["low", "medium", "high", "xhigh", "max"],
    });
    const haiku = levelsOf(groups, { provider: "anthropic", model: "claude-haiku-4-5-20251001" });
    expect(haiku).toEqual({ none: "not_offered" });
    const local = levelsOf(groups, { provider: "local", model: "coder" });
    expect(local).toEqual({ none: "no_list" });
    expect(levelsOf(groups, undefined)).toEqual({ none: "no_list" });
    expect([haiku, local].map((none) => ("none" in none ? noEffortText(none.none) : ""))).toEqual([
      "not offered for this model",
      "its provider has given no list yet",
    ]);
  });
});

describe("a choice", () => {
  test("starts as the first provider's model set up, and goes through an option's value unchanged", () => {
    expect(firstChoice(PROVIDERS)).toEqual({ provider: "anthropic", model: "claude-opus-5-5" });
    expect(firstChoice([])).toBeUndefined();
    const odd = { provider: "local", model: 'org/Model "8B"·GGUF' };
    expect(choiceOf(keyOf(odd))).toEqual(odd);
  });

  test("starts a profile's agent on its preferred model when offered, and passes over one that is not", () => {
    const groups = groupsOf(PROVIDERS, LISTS);
    const opus = { provider: "anthropic", model: "claude-opus-5-5" };
    const start = (preference: { provider?: string; model?: string }) =>
      startingChoice(groups, preference);
    expect(start({})).toEqual({ chosen: opus, passedOver: false });
    expect(start({ provider: "anthropic", model: "claude-fable-5-2" })).toEqual({
      chosen: { provider: "anthropic", model: "claude-fable-5-2" },
      passedOver: false,
    });
    expect(start({ provider: "local" })).toEqual({
      chosen: { provider: "local", model: "coder" },
      passedOver: false,
    });
    for (const gone of [{ provider: "elsewhere" }, { provider: "local", model: "retired" }]) {
      expect(start(gone)).toEqual({ chosen: opus, passedOver: true });
    }
    expect(startingChoice([], { provider: "local" })).toEqual({
      chosen: undefined,
      passedOver: true,
    });
  });

  test("starts a new agent on the model picked last while it is offered, and a provider alone on its last pick", () => {
    const groups = groupsOf(PROVIDERS, LISTS);
    const fable = { provider: "anthropic", model: "claude-fable-5-2" };
    const picked = { last: fable, byProvider: { anthropic: "claude-fable-5-2" } };
    expect(startingChoice(groups, {}, picked)).toEqual({ chosen: fable, passedOver: false });
    expect(startingChoice(groups, { provider: "anthropic" }, picked)).toEqual({
      chosen: fable,
      passedOver: false,
    });
    // A pick no longer offered gives way to the first choice.
    const gone = { last: { provider: "anthropic", model: "retired" }, byProvider: {} };
    expect(startingChoice(groups, {}, gone).chosen).toEqual({
      provider: "anthropic",
      model: "claude-opus-5-5",
    });
  });

  test("keeps the last pick in the window's storage, and starts with none from nothing, damage or storage that fails", () => {
    const kept = new Map<string, string>();
    const storage = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    };
    const once = savePick(storage, NO_LAST_PICK, { provider: "local", model: "coder" });
    const twice = savePick(storage, once, { provider: "anthropic", model: "claude-opus-5-5" });
    expect(savedPick(storage)).toEqual(twice);
    expect(twice.byProvider).toEqual({ local: "coder", anthropic: "claude-opus-5-5" });
    kept.set("transparentty.pick.1", "{not json");
    expect(savedPick(storage)).toEqual(NO_LAST_PICK);
    const failing = {
      getItem: () => {
        throw new Error("off");
      },
      setItem: () => {
        throw new Error("off");
      },
      removeItem: () => {},
    };
    expect(savedPick(failing)).toEqual(NO_LAST_PICK);
    expect(savePick(failing, NO_LAST_PICK, { provider: "local", model: "coder" }).last).toEqual({
      provider: "local",
      model: "coder",
    });
  });

  test("reads as a model's name and id, what sets it apart, and each provider's list", () => {
    const [anthropic, local] = groupsOf(PROVIDERS, LISTS);
    expect(anthropic?.options.map(modelOptionText)).toEqual([
      "Claude Opus 5.5 · claude-opus-5-5 · default",
      "Claude Fable 5.2 · claude-fable-5-2",
      "Claude Haiku 4.5 · claude-haiku-4-5-20251001 · no reasoning asked for",
    ]);
    expect(local?.options.map(modelOptionText)).toEqual(["coder · default"]);
    expect(listsText(groupsOf(PROVIDERS, LISTS))).toBe("anthropic 3 models · local no list");
    expect(listsText(groupsOf(PROVIDERS, new Map([["local", { asking: true }]])))).toBe(
      "anthropic no list · local asking…",
    );
    expect(unlistedText("local", "Not Found")).toBe(
      "local gave no list (Not Found): only its default model is offered.",
    );
  });
});
