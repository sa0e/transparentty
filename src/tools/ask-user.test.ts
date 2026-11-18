import { describe, expect, test } from "bun:test";
import type { Answered, Question } from "../core/question.ts";
import { createAskUser, NOBODY_TEXT } from "./ask-user.ts";

const signal = new AbortController().signal;
const noneSeen = { seen: () => undefined };

const framework = {
  question: "Which framework should the page use?",
  options: [
    { label: "React", description: "What the window already uses" },
    { label: "Plain HTML" },
  ],
};
const checks = {
  question: "Which checks should run?",
  options: [{ label: "Types" }, { label: "Lint" }, { label: "Tests" }],
  multiple: true,
};

/** Runs the tool with an `ask` that records what it was asked and answers as given. */
async function asking(input: unknown, answered: Answered) {
  const asked: (readonly Question[])[] = [];
  const result = await createAskUser().run(input, signal, {
    ...noneSeen,
    ask: async (questions) => {
      asked.push(questions);
      return answered;
    },
  });
  return { asked, result };
}

describe("createAskUser", () => {
  test("is ask_user, which only reads, so nobody is asked about it first", () => {
    const tool = createAskUser();
    expect([tool.name, tool.readOnly, tool.preview]).toEqual(["ask_user", true, undefined]);
  });

  test("takes one to five questions of two to four options, and says so in its schema", () => {
    const { check, inputSchema } = createAskUser();
    expect(inputSchema).toMatchObject({
      properties: {
        questions: {
          minItems: 1,
          maxItems: 5,
          items: {
            required: ["question", "options"],
            properties: { options: { minItems: 2, maxItems: 4 } },
          },
        },
      },
    });
    expect(check({ questions: [framework] }).ok).toBe(true);
    expect(check({ questions: [] }).ok).toBe(false);
    expect(check({ questions: Array.from({ length: 6 }, () => framework) }).ok).toBe(false);
    expect(check({ questions: [{ ...framework, options: [{ label: "React" }] }] }).ok).toBe(false);
  });

  test("asks the questions as given, one pick each unless it says more, and gives each with its answer", async () => {
    const { asked, result } = await asking(
      { questions: [framework, checks] },
      {
        by: "client",
        answers: [{ chosen: ["React"] }, { chosen: ["Types", "Tests"], text: "and a build" }],
      },
    );

    expect(asked).toEqual([[{ ...framework, multiple: false }, checks]]);
    expect(result).toEqual({
      text:
        'Which framework should the page use?\nThe user chose "React".\n\n' +
        'Which checks should run?\nThe user chose "Types", "Tests", and wrote: "and a build"',
      failed: false,
    });
  });

  test("quotes the user's own words, so they stand apart", async () => {
    const { result } = await asking(
      { questions: [framework] },
      { by: "client", answers: [{ chosen: [], text: 'Svelte, "if" small' }] },
    );
    expect(result.text).toBe(
      'Which framework should the page use?\nThe user answered in their own words: "Svelte, \\"if\\" small"',
    );
  });

  test("fails, telling the model to ask in its reply, when nobody can answer, or nothing can ask", async () => {
    const { result } = await asking({ questions: [framework] }, { by: "nobody" });
    expect(result).toEqual({ text: NOBODY_TEXT, failed: true });
    expect(await createAskUser().run({ questions: [framework] }, signal, noneSeen)).toEqual({
      text: NOBODY_TEXT,
      failed: true,
    });
  });

  test("asks nothing when two options of a question share a label", async () => {
    const same = { question: "Which?", options: [{ label: "A" }, { label: "A" }] };
    const { asked, result } = await asking({ questions: [framework, same] }, { by: "nobody" });
    expect(asked).toEqual([]);
    expect(result).toEqual({
      text: "Question 2 gives two options the same label; each needs its own. Nothing was asked.",
      failed: true,
    });
  });
});
