import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { historyOf } from "../../src/core/history.ts";
import type { Question } from "../../src/core/question.ts";
import { toolRoundBodies } from "../../test/fixtures/tool-round.ts";
import { applyCallsEvent, NO_CALLS } from "./calls.ts";
import {
  answersOf,
  draftFor,
  isAnswered,
  waitingQuestionsIn,
  withPick,
  withWords,
} from "./questions.ts";

const one: Question = {
  question: "Which framework?",
  options: [{ label: "React" }, { label: "Plain HTML" }],
  multiple: false,
};
const several: Question = {
  question: "Which checks?",
  options: [{ label: "Types" }, { label: "Lint" }, { label: "Tests" }],
  multiple: true,
};

describe("a draft of answers", () => {
  test("where one pick is allowed, a pick or the user's words is the answer, each replacing the other", () => {
    const start = draftFor([one]);
    const picked = withPick(withWords(start, one, "Svelte"), one, "React");
    const typed = withWords(withPick(start, one, "React"), one, "Svelte");

    expect(isAnswered(start, 0)).toBe(false);
    expect(answersOf(picked)).toEqual([{ chosen: ["React"] }]);
    expect(answersOf(typed)).toEqual([{ chosen: [], text: "Svelte" }]);
    expect(answersOf(withWords(withPick(start, one, "React"), one, "  "))).toEqual([
      { chosen: ["React"] },
    ]);
  });

  test("where several are, a pick toggles, the picks keep their options' order, and words come with them", () => {
    const draft = { ...draftFor([one, several]), at: 1 };
    const picked = withPick(
      withPick(withPick(draft, several, "Tests"), several, "Types"),
      several,
      "Lint",
    );
    const both = withWords(withPick(picked, several, "Lint"), several, " and a build ");

    expect(answersOf(picked)[1]).toEqual({ chosen: ["Types", "Lint", "Tests"] });
    expect(answersOf(both)[1]).toEqual({ chosen: ["Types", "Tests"], text: "and a build" });
    expect([isAnswered(both, 0), isAnswered(both, 1)]).toEqual([false, true]);
  });
});

describe("waitingQuestionsIn", () => {
  // The round up to the reply's end: the calls are 5 and 8, under the model call 3, in conversation 1.
  const events = (more: readonly (EventBody & { parent?: number })[]) =>
    [...toolRoundBodies().slice(0, 12), ...more].map(
      (body, index) => ({ ...body, id: index + 1, time: 0 }) as AgentEvent,
    );
  const put = [
    { kind: "tool_run_started", item: 8, name: "clock", parent: 3 },
    { kind: "question_asked", questions: [one], parent: 13 },
  ] as const;
  const waitingIn = (all: readonly AgentEvent[], conversation: number) =>
    waitingQuestionsIn(historyOf(all), conversation, all.reduce(applyCallsEvent, NO_CALLS));

  test("finds the questions an agent's call waits on, and none in another agent or once answered", () => {
    expect(waitingIn(events(put), 1)).toEqual({ id: 14, item: 8, questions: [one] });
    expect(waitingIn(events(put), 99)).toBeUndefined();
    const answer = { kind: "question_answered", by: "nobody", parent: 14 } as const;
    expect(waitingIn(events([...put, answer]), 1)).toBeUndefined();
  });
});
