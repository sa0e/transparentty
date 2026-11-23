import { describe, expect, test } from "bun:test";
import { editsAfter } from "./setting-change.ts";

describe("what is still typed in the Settings sheet once a change is taken", () => {
  const typed = { ANTHROPIC_API_KEY: "k2", OPENAI_BASE_URL: "http://here" };

  test("a Clear gives up only its own setting's text, and the other fields keep theirs", () => {
    expect(editsAfter(typed, { clear: ["OPENAI_BASE_URL"] })).toEqual({ ANTHROPIC_API_KEY: "k2" });
    expect(editsAfter(typed, { clear: ["GEMINI_BASE_URL"] })).toEqual(typed);
  });

  test("a Keep gives up only its own setting's text", () => {
    expect(editsAfter(typed, { keep: ["ANTHROPIC_API_KEY"] })).toEqual({
      OPENAI_BASE_URL: "http://here",
    });
  });

  test("a Save sent what was typed, so nothing is left", () => {
    expect(editsAfter(typed, { set: { ANTHROPIC_API_KEY: "k2" } })).toEqual({});
  });
});
