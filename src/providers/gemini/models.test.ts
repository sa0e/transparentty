import { describe, expect, test } from "bun:test";
import { EFFORTS } from "../../core/effort.ts";
import { GEMINI_MODELS, MalformedListError, readModelList } from "./models.ts";

/** gemini-3.8-flash as the probe's list gave it on 2026-11-21, with the prefix Google sends. */
const FLASH = {
  name: "models/gemini-3.8-flash",
  version: "3.0",
  displayName: "Gemini 3.8 Flash",
  description: "Gemini 3.8 Flash",
  inputTokenLimit: 1048576,
  outputTokenLimit: 65536,
  supportedGenerationMethods: ["generateContent", "countTokens", "createCachedContent"],
  temperature: 1,
  topP: 0.95,
  topK: 64,
  maxTemperature: 2,
  thinking: true,
};

describe("readModelList", () => {
  test("offers only the table's models, in its order, each with its levels and the list's limits", () => {
    const models = readModelList({
      models: [
        { name: "models/gemini-3.8-flash-tts", displayName: "TTS", thinking: false },
        { name: "models/gemini-4-neon", displayName: "gemini-4-neon", thinking: true },
        { name: "models/lyria-3.5" },
        FLASH,
      ],
    });

    expect(models).toEqual([
      {
        id: "gemini-3.8-flash",
        name: "Gemini 3.8 Flash",
        reasons: true,
        inputLimit: 1048576,
        outputLimit: 65536,
        efforts: ["low", "medium", "high"],
      },
      // A display name that is only the id is not kept as a name.
      { id: "gemini-4-neon", reasons: true, efforts: ["low", "medium", "high", "xhigh"] },
    ]);
  });

  test("keeps a model that says it does not think, and leaves out counts that are not counts", () => {
    const models = readModelList({
      models: [
        {
          name: "models/gemini-4-argon",
          thinking: false,
          inputTokenLimit: 0,
          outputTokenLimit: 1.5,
        },
      ],
    });

    expect(models).toEqual([
      { id: "gemini-4-argon", reasons: false, efforts: ["low", "medium", "high"] },
    ]);
  });

  test("refuses an answer that is not a list of models with names", () => {
    expect(() => readModelList({ data: [] })).toThrow(
      new MalformedListError('A list of models has no "models" array'),
    );
    expect(() => readModelList({ models: [FLASH, { displayName: "?" }] })).toThrow(
      new MalformedListError('models[1] is a model without a "name"'),
    );
  });
});

describe("the table", () => {
  test("names each model once, each with some of our levels, lowest first", () => {
    const ids = GEMINI_MODELS.map(([id]) => id);

    expect(new Set(ids).size).toBe(ids.length);
    for (const [, levels] of GEMINI_MODELS) {
      expect(levels.length).toBeGreaterThan(0);
      expect([...levels]).toEqual(EFFORTS.filter((effort) => levels.includes(effort)));
    }
  });
});
