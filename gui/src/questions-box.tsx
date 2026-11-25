import { type FormEvent, useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import type { Question, QuestionAnswer } from "../../src/core/question.ts";
import type { ActivityStatus } from "./activity.ts";
import { sendCommand } from "./connection.ts";
import { StopButton } from "./prompt-box.tsx";
import { PromptText } from "./prompt-text.tsx";
import {
  answersOf,
  draftFor,
  isAnswered,
  type WaitingQuestions,
  withPick,
  withWords,
} from "./questions.ts";
import { useSession } from "./session.ts";
import {
  answerText,
  OWN_WORDS_TEXT,
  questionCountText,
  SEND_ANSWERS_TEXT,
  SEVERAL_TEXT,
  YOUR_ANSWERS_TEXT,
} from "./text.ts";

/**
 * The questions an agent waits on, in the prompt box's place, which is hidden
 * until they are answered (ADR-0038, with a note): one at a time, a click
 * picking an option (or toggling it, where several may be picked) and Next
 * moving on; then every answer as it will be sent, and Send answers, one
 * command for all. Words of one's own go in a box of several lines, where
 * Enter moves on as Next does and Shift+Enter starts a line. Stop stands in
 * the box, as it stood in the prompt box. What is picked stays here until it
 * is sent: the box goes when the log says the questions are answered, or
 * their run ended. It is keyed by the questions' id, so new questions start
 * afresh.
 */
export function QuestionsBox({
  waiting,
  conversation,
  activity,
}: {
  waiting: WaitingQuestions;
  conversation: EventId;
  activity: ActivityStatus;
}) {
  const { id, questions } = waiting;
  const { token } = useSession();
  const [draft, setDraft] = useState(() => draftFor(questions));
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { at } = draft;
  const question = questions[at];

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (question !== undefined) {
      if (isAnswered(draft, at)) setDraft({ ...draft, at: at + 1 });
      return;
    }
    setSending(true);
    setProblem(undefined);
    const result = await sendCommand(token, {
      kind: "answer",
      question: id,
      answers: answersOf(draft),
    });
    setSending(false);
    if (!result.ok) setProblem(result.problem);
  }

  return (
    <form className="questions" aria-label="Questions" onSubmit={submit}>
      <p className="questionshead">
        <span>
          {question === undefined ? YOUR_ANSWERS_TEXT : questionCountText(at, questions.length)}
        </span>
        <span className="toolname">ask_user</span>
      </p>
      {question === undefined ? (
        <AnswersList questions={questions} answers={answersOf(draft)} />
      ) : (
        <>
          <p className="questiontext">
            {question.question}
            {question.multiple && <span className="note"> · {SEVERAL_TEXT}</span>}
          </p>
          <div className="options">
            {question.options.map(({ label, description }) => (
              <button
                key={label}
                type="button"
                className="option"
                aria-pressed={draft.picks[at]?.includes(label) ?? false}
                onClick={() => setDraft(withPick(draft, question, label))}
              >
                <span className="optionlabel">{label}</span>
                {description !== undefined && <span className="optiondesc">{description}</span>}
              </button>
            ))}
          </div>
        </>
      )}
      {question !== undefined && (
        <div className="row">
          <PromptText
            label={OWN_WORDS_TEXT}
            placeholder={OWN_WORDS_TEXT}
            value={draft.words[at] ?? ""}
            onChange={(text) => setDraft(withWords(draft, question, text))}
          />
        </div>
      )}
      <div className="row questionsrow">
        <StopButton
          token={token}
          conversation={conversation}
          activity={activity}
          className="waitstop"
          onProblem={setProblem}
        />
        {at > 0 && (
          <button type="button" onClick={() => setDraft({ ...draft, at: at - 1 })}>
            Back
          </button>
        )}
        {question === undefined ? (
          <button type="submit" disabled={sending}>
            {SEND_ANSWERS_TEXT}
          </button>
        ) : (
          <button type="submit" disabled={!isAnswered(draft, at)}>
            Next
          </button>
        )}
      </div>
      {problem !== undefined && <p className="problem">{problem}</p>}
    </form>
  );
}

/** Each question with its answer under it: in the box before they are sent, and on the call's card after. */
export function AnswersList(props: {
  questions: readonly Question[];
  answers: readonly QuestionAnswer[];
}) {
  const { questions, answers } = props;
  return (
    <ol className="qa">
      {questions.map(({ question }, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a call's questions never change, so their position identifies them.
        <li key={at}>
          <p>{question}</p>
          <p className="answer">{answerText(answers[at])}</p>
        </li>
      ))}
    </ol>
  );
}
