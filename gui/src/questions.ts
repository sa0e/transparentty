/**
 * The questions an agent waits on, and the answers being given above its
 * prompt box (ADR-0038). Which questions wait is read from the log; the
 * answers stay in the page, as a draft, until they are sent together. Like
 * the other view models it holds no display text.
 */

import type { EventId } from "../../src/core/agent-event.ts";
import type { History } from "../../src/core/history.ts";
import type { Question, QuestionAnswer } from "../../src/core/question.ts";
import type { CallsView } from "./calls.ts";

/** Questions that wait: their `question_asked`, and the call that put them. */
export type WaitingQuestions = {
  readonly id: EventId;
  readonly item: EventId;
  readonly questions: readonly Question[];
};

/** The questions the agent's calls wait on, the first call's first; nothing when none wait. */
export function waitingQuestionsIn(
  history: History,
  conversation: EventId,
  calls: CallsView,
): WaitingQuestions | undefined {
  for (const message of history.messages) {
    if (message.role !== "assistant" || message.conversation !== conversation) continue;
    for (const block of message.blocks) {
      const question =
        block.type === "tool_call" ? calls.byItem.get(block.id)?.question : undefined;
      if (question?.open === true) {
        return { id: question.id, item: block.id, questions: question.questions };
      }
    }
  }
  return undefined;
}

/**
 * The answers so far: which question is shown (one past the last is the
 * list of what will be sent), and for each question the labels picked, in
 * the order of its options, and the words typed.
 */
export type Draft = {
  readonly at: number;
  readonly picks: readonly (readonly string[])[];
  readonly words: readonly string[];
};

export function draftFor(questions: readonly Question[]): Draft {
  return { at: 0, picks: questions.map(() => []), words: questions.map(() => "") };
}

/**
 * A click on an option. Where one pick is allowed it is the answer, and any
 * words go, since the user's words count as one more pick; where several
 * are, it is added, or taken away when it was picked.
 */
export function withPick(draft: Draft, question: Question, label: string): Draft {
  const { at } = draft;
  const before = draft.picks[at] ?? [];
  if (!question.multiple) {
    return { ...draft, picks: draft.picks.with(at, [label]), words: draft.words.with(at, "") };
  }
  const picked = new Set(before);
  if (picked.has(label)) picked.delete(label);
  else picked.add(label);
  const picks = question.options.map((option) => option.label).filter((each) => picked.has(each));
  return { ...draft, picks: draft.picks.with(at, picks) };
}

/** Words typed. Where one pick is allowed, words that say something replace the pick. */
export function withWords(draft: Draft, question: Question, text: string): Draft {
  const { at } = draft;
  const words = draft.words.with(at, text);
  const clear = !question.multiple && text.trim() !== "";
  return { ...draft, words, picks: clear ? draft.picks.with(at, []) : draft.picks };
}

/** Whether the question at `at` has an answer: a pick, or words that say something. */
export function isAnswered(draft: Draft, at: number): boolean {
  return (draft.picks[at]?.length ?? 0) > 0 || (draft.words[at] ?? "").trim() !== "";
}

/** The answers as the command sends them, one per question, the words trimmed and left out when blank. */
export function answersOf(draft: Draft): QuestionAnswer[] {
  return draft.picks.map((chosen, at) => {
    const text = (draft.words[at] ?? "").trim();
    return text === "" ? { chosen } : { chosen, text };
  });
}
