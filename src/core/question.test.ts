import { describe, expect, test } from "bun:test";
import { problemOfAnswers, type Question } from "./question.ts";

const one: Question = {
  question: "Which framework?",
  options: [{ label: "React", description: "What the window uses" }, { label: "Plain HTML" }],
  multiple: false,
};
const several: Question = {
  question: "Which checks?",
  options: [{ label: "Types" }, { label: "Lint" }, { label: "Tests" }],
  multiple: true,
};

describe("problemOfAnswers", () => {
  test("passes a pick, the user's own words, and several picks with words where several may be picked", () => {
    expect(problemOfAnswers([one], [{ chosen: ["React"] }])).toBeUndefined();
    expect(problemOfAnswers([one], [{ chosen: [], text: "Svelte" }])).toBeUndefined();
    expect(
      problemOfAnswers(
        [one, several],
        [{ chosen: ["Plain HTML"] }, { chosen: ["Types", "Tests"], text: "and a build" }],
      ),
    ).toBeUndefined();
  });

  test("wants one answer per question", () => {
    expect(problemOfAnswers([one, several], [{ chosen: ["React"] }])).toBe("wrong_count");
    expect(problemOfAnswers([one], [{ chosen: ["React"] }, { chosen: ["React"] }])).toBe(
      "wrong_count",
    );
  });

  test("refuses a label that is not an option, or one picked twice", () => {
    expect(problemOfAnswers([one], [{ chosen: ["Vue"] }])).toBe("unknown_option");
    expect(problemOfAnswers([several], [{ chosen: ["Lint", "Lint"] }])).toBe("repeated_option");
  });

  test("counts the user's words as a pick, so a question that takes one has one", () => {
    expect(problemOfAnswers([one], [{ chosen: ["React", "Plain HTML"] }])).toBe("one_only");
    expect(problemOfAnswers([one], [{ chosen: ["React"], text: "or Svelte" }])).toBe("one_only");
    expect(problemOfAnswers([several], [{ chosen: [] }])).toBe("no_answer");
  });
});
