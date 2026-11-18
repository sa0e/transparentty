/**
 * The question tool (ADR-0038): the model asks the user one to five
 * questions, each with two to four options, and its run waits until the
 * answers come back together. It changes nothing, so it is not asked about
 * first. The waiting is the turn's, through the run's `ask`; the tool only
 * says what to ask and what the answers were.
 */

import type { Question, QuestionAnswer } from "../core/question.ts";
import type { Tool, ToolResult } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { s } from "./schema.ts";

/** What the model reads when nobody can answer in this run. */
export const NOBODY_TEXT =
  "Nobody can answer a question in this run: it has no window to answer in. Ask in your reply instead.";

export function createAskUser(): Tool {
  return defineTool({
    name: "ask_user",
    description:
      "Asks the user one to five questions and waits for their answers. Use it when you need the user to " +
      "choose before you go on: between approaches, for a preference, or for a fact only they know. Each " +
      "question offers two to four options. The user can always answer in their own words instead, so do " +
      "not add an option for that. The answers come back together, one per question, in order.",
    input: s.object({
      questions: s.array(
        s.object({
          question: s.string({ description: "The question, ending with a question mark" }),
          options: s.array(
            s.object({
              label: s.string({
                description: "What the user picks: a few words, unlike the others",
              }),
              description: s.optional(
                s.string({ description: "What picking it means, in a sentence" }),
              ),
            }),
            { minItems: 2, maxItems: 4 },
          ),
          multiple: s.optional(
            s.boolean({ description: "Whether the user may pick more than one option" }),
          ),
        }),
        { minItems: 1, maxItems: 5 },
      ),
    }),
    readOnly: true,
    run: async ({ questions }, _signal, { ask }) => {
      const asked: Question[] = questions.map(({ question, options, multiple }) => ({
        question,
        options,
        multiple: multiple ?? false,
      }));
      const twice = asked.findIndex(({ options }) => repeats(options.map(({ label }) => label)));
      if (twice >= 0) {
        const text = `Question ${twice + 1} gives two options the same label; each needs its own. Nothing was asked.`;
        return { text, failed: true };
      }
      const answered = ask === undefined ? undefined : await ask(asked);
      if (answered === undefined || answered.by === "nobody")
        return { text: NOBODY_TEXT, failed: true };
      return resultOf(asked, answered.answers);
    },
  });
}

/** Each question with its answer, in order. */
function resultOf(asked: readonly Question[], answers: readonly QuestionAnswer[]): ToolResult {
  const parts = asked.map(({ question }, at) => `${question}\n${answerText(answers[at])}`);
  return { text: parts.join("\n\n"), failed: false };
}

/** One answer in words; the labels and the user's own words quoted, so they stand apart. */
function answerText(answer: QuestionAnswer | undefined): string {
  const chosen = (answer?.chosen ?? []).map((label) => JSON.stringify(label)).join(", ");
  const said = answer?.text === undefined ? undefined : JSON.stringify(answer.text);
  if (said === undefined) return `The user chose ${chosen}.`;
  if (chosen === "") return `The user answered in their own words: ${said}`;
  return `The user chose ${chosen}, and wrote: ${said}`;
}

function repeats(labels: readonly string[]): boolean {
  return new Set(labels).size !== labels.length;
}
