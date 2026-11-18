/**
 * Questions the model puts to the user through `ask_user`, and the user's
 * answers (ADR-0038). A call holds one to five questions, each with two to
 * four options; the user may always answer in their own words instead, which
 * counts as one more pick. The answers come back together, one per question.
 */

/** One question as the model put it, and whether more than one option may be picked. */
export type Question = {
  readonly question: string;
  readonly options: readonly { readonly label: string; readonly description?: string }[];
  readonly multiple: boolean;
};

/** The answer to one question: the labels picked, and the user's own words, at least one of the two. */
export type QuestionAnswer = { readonly chosen: readonly string[]; readonly text?: string };

/** What came of asking: the answers, one per question in order, or nobody to answer in this run. */
export type Answered =
  | { readonly by: "client"; readonly answers: readonly QuestionAnswer[] }
  | { readonly by: "nobody" };

/**
 * Why answers do not fit their questions. `wrong_count`: not one answer per
 * question. `unknown_option`: a label picked is not among its question's
 * options. `repeated_option`: a label is picked twice. `one_only`: a question
 * that takes one pick has more, the user's words counting as one.
 * `no_answer`: an answer picks nothing and says nothing.
 */
export type AnswerProblem =
  | "wrong_count"
  | "unknown_option"
  | "repeated_option"
  | "one_only"
  | "no_answer";

/** The first way the answers do not fit their questions, or nothing when they fit. */
export function problemOfAnswers(
  questions: readonly Question[],
  answers: readonly QuestionAnswer[],
): AnswerProblem | undefined {
  if (answers.length !== questions.length) return "wrong_count";
  for (const [at, { options, multiple }] of questions.entries()) {
    const { chosen, text } = answers[at] ?? { chosen: [] };
    const labels = new Set(options.map(({ label }) => label));
    if (chosen.some((label) => !labels.has(label))) return "unknown_option";
    if (new Set(chosen).size !== chosen.length) return "repeated_option";
    const picks = chosen.length + (text === undefined ? 0 : 1);
    if (picks === 0) return "no_answer";
    if (!multiple && picks > 1) return "one_only";
  }
  return undefined;
}
