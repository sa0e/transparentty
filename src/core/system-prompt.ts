/**
 * The system prompt (ADR-0030): the stock templates the program writes as the
 * user's prompts when they are missing, `code.md` first, which of them an
 * agent starts with and which the harness sends (ADR-0059), and how a
 * prompt's placeholders are filled when a conversation starts. Pure: the
 * files are an adapter's.
 */

import type { Agent, FileRefusal, SystemPart } from "./agent-event.ts";

/** The prompt a coding session's conversation starts with when it names none. */
export const DEFAULT_PROMPT = "code";

/**
 * The default prompt's name until 2026-11-22 (ADR-0054, decision 18): the
 * user's file of that name is moved to `code.md` once, and the name, where
 * no prompt is called it, is read as `code`.
 */
export const OLD_DEFAULT_PROMPT = "system-prompt";

/** The name a prompt that cannot be found under its own name is read by: the default's, for its old name. */
export function renamedPrompt(name: string): string | undefined {
  return name === OLD_DEFAULT_PROMPT ? DEFAULT_PROMPT : undefined;
}

/** The prompt a chat's conversation starts with when it names none (ADR-0054), a file in the user's prompts folder. */
export const CHAT_PROMPT = "chat";

/** The text of the user's `chat.md` when the program writes it. A draft, as the stock template is. */
export const CHAT_TEMPLATE = `You answer the user's questions in a conversation. Today is {date}; the user is on {platform}.

You have no tools and no files: you answer from what you know. Everything you are sent and everything you write is shown to the user.

- Start with the answer, then the reasoning. Keep it as short as the question allows.
- When you are not sure, or an answer may have changed since you learned it, say so.
- When a question is unclear, say what you take it to mean, answer that, and ask what you need.
- Give an example when it helps, with code in a fenced block with its language.

The user reads your replies in a window that draws Markdown: lists, tables and code blocks where they help, plain sentences for a short answer.
`;

/** The prompt a rationing call is told (ADR-0032, decision 6), a file in the user's prompts folder. */
export const RATION_PROMPT = "ration";

/** A tool result shorter than this, in characters, is not rationed: the call would cost more than it saves. */
export const RATION_FLOOR = 1_000;

/** The text of the user's `ration.md` when the program writes it. A draft, as the stock template is. */
export const RATION_TEMPLATE = `You ration the result of one tool call made by a coding agent, so that the agent's later requests carry only what its work still needs.

You are given the task the user set, the call the agent made, and the call's result. Answer with the result cut down to what the task, and the work likely to follow from it, still needs. Keep exact names, paths, numbers, error messages and lines of code that may be used again, as they are written. Drop everything else. Add nothing that is not in the result, do not explain what you dropped, and do not do the task. If all of it is needed, give the result back whole.
`;

/** The prompt a summarizing call is told (ADR-0032, decision 9), a file in the user's prompts folder. */
export const SUMMARY_PROMPT = "summary";

/** The text of the user's `summary.md` when the program writes it. A draft. */
export const SUMMARY_TEMPLATE = `You summarize earlier turns of a conversation between a user and a coding agent, so that the agent's later requests carry the summary in place of the turns.

You are given the turns: what the user asked, what the agent answered, the tools it called and what they gave. Write what the rest of the work needs to know: the goals the user set, what was found, what was changed and where, decisions made and why, and anything still open. Keep exact names, paths, numbers and error messages. Write it as notes the agent can act on, in the order things happened, and add nothing that is not in the turns.
`;

/**
 * What the harness tells the model after its reply reached its output limit
 * (ADR-0043, decision 7): a file in the user's prompts folder, sent only as
 * a `harness_message_sent` event records it.
 */
export const OUTPUT_LIMIT_PROMPT = "output-limit";

/** The text of the user's `output-limit.md` when the program writes it. A draft, the owner's choice of 2026-11-19. */
export const OUTPUT_LIMIT_TEMPLATE = `Your last reply was cut off: it reached the most it may write at once, and the tool calls in it were not run. Go on from where it stopped, without repeating what you already wrote. If you were writing a large file or a long edit, do the rest in smaller pieces: several edits, or a file built in parts.
`;

/**
 * What the harness asks the conversation's own model when its context nears
 * the window during a turn (ADR-0044, decision 6): a file in the user's
 * prompts folder, sent after the newest results only as `relief_started` records it.
 */
export const RELIEF_PROMPT = "relief";

/** The text of the user's `relief.md` when the program writes it. As drafted, the owner's choice of 2026-11-19. */
export const RELIEF_TEMPLATE = `Your context is nearly full. The harness will now put a summary in place of the
earlier part of this conversation, and you write that summary.

Two things stay as they are and are not part of the summary: the user's message
that started this task, and your newest calls with their results, just above.
Do not summarize them; the summary comes between them.

Write the summary so that you can go on with the task from it alone:

- What the user asked for in earlier turns, and anything they asked for or ruled out.
- What you have done so far and what you found: the files you read or changed,
  the commands you ran and what they showed.
- Every path, name, number or line of code you will need again, written exactly.
- Your plan as it stands, which steps are done, and what you were about to do next.

Answer with the summary as text only, and ask for no tool.
`;

/**
 * What the harness asks for at a turn's start, when the conversation is past
 * its ceiling before the new prompt is answered (ADR-0044, increment 7): a
 * second file, since there is no newest round to keep, only the new prompt.
 */
export const RELIEF_START_PROMPT = "relief-start";

/** The text of the user's `relief-start.md` when the program writes it. As drafted, the owner's choice of 2026-11-19. */
export const RELIEF_START_TEMPLATE = `Your context is nearly full. Before you answer the user's new message, the
harness will put a summary in place of everything that came before it, and
you write that summary now.

The user's new message, just above, stays as it is and comes after the
summary. Do not answer it yet, and do not summarize it.

Write the summary so that you can go on from it alone:

- What the user asked for in the earlier turns, and anything they asked for
  or ruled out.
- What you did and what you found: the files you read or changed, the
  commands you ran and what they showed.
- Every path, name, number or line of code you may need again, written exactly.
- Anything left unfinished, and where it stood.

Answer with the summary as text only, and ask for no tool.
`;

/** What a rationing call is asked about: the task, the call and its result (ADR-0032, decision 6). */
export function rationInput(task: string, tool: string, input: string, result: string): string {
  return `The task:\n${task}\n\nThe call: ${tool} ${input}\n\nIts result:\n${result}`;
}

/** What a prompt's name may be: a file's name without `.md`, nothing that could lead elsewhere. */
export const PROMPT_NAME = /^[0-9A-Za-z][0-9A-Za-z._-]{0,99}$/;

/**
 * The text of the user's `code.md` when the program writes it, and
 * what Reset writes over it. Rewritten in A1 (ADR-0043, decision 5) to give
 * the model a working habit: understand first, plan, finish the task, check
 * by running something, say what was checked. The draft of Milestone 9 is
 * kept in `scripts/recorded-template.ts` for the probes that ran with it.
 */
export const STOCK_TEMPLATE = `You are a coding agent working with the user in the folder {folder}, on {platform}. Today is {date}.

You work through the tools you are offered. Everything you do is shown to the user: every request, every tool call and every decision on it. A call may be denied, by the user or by a rule; when it is, read the reason, and go on another way or ask.

# How to work

- Understand the task before you change anything. Read the files it touches, and find how the project is built and checked: its README, AGENTS.md, package.json or Makefile, and its tests.
- When the task is vague, such as "it's broken", find out what is wrong first: read the code, run it, and name the faults you find before you fix them.
- For work of several steps, keep a plan with update_plan: write it before you start, and update it as the work goes, an item in progress when you begin it and done when it is finished and checked.
- Finish the whole task. Keep to what was asked, but do not stop after the first fix or hand back half the work. If you cannot finish, say what is left and why.
- Build a large file in parts: write a first part that works, check it, then add to it with edits.
- Read a file before you change it, and follow the style of the code around your change.

# Check your work

- After a change, check it by running something: the project's tests, its typecheck or lint, a build, the program itself, or at least a syntax check of what you wrote.
- When a check fails, read the error, fix the cause, and run the check again until it passes.
- When nothing can run what you built, such as a page only a browser shows, do the nearest check you can and say what you could not check.
- Do not say something works unless a check showed it.

# Asking

When a choice is the user's (between approaches, a preference, a fact only they know), ask with ask_user. Do not ask what you can find out yourself.

# When you are done

Answer plainly. Say what you changed, how you checked it and what the check showed, and what is left or was not checked. When you are unsure, say so.

# Your replies

The user reads your replies in a window that draws Markdown. Use it where it helps the reader: a list for steps or several findings, a table to compare things, and code in a fenced block with its language. Keep a short answer as plain sentences.

- In a long answer, start each section with a ### heading, not a line of bold words.
- Use bold rarely, for what the reader must not miss. A list's items do not each need a bold label.
- Use backticks for what the user would type or look up: a command, a path, a name in the code. Not for a file's type, a number or a version.

# The next prompt

When the user's next step is clear, end your reply with it, as they would type it, alone on the last line:

<next-prompt>Run the tests again</next-prompt>

Keep it to one short line. Leave it out when there is no clear next step, or when you have just asked the user a question.
`;

/**
 * What asks a new session's first agent for the session's title (ADR-0059):
 * a file in the user's prompts folder, added to that agent's system prompt
 * after its own prompt.
 */
export const SESSION_TITLE_PROMPT = "session-title";

/** The text of the user's `session-title.md` when the program writes it, as the owner took it on 2026-11-25. */
export const SESSION_TITLE_TEMPLATE = `# This session's title

When you answer the user's first message, end that reply with a title for the session: two to four words naming what the user set out to do, alone on its own line, before a next prompt if you give one:

<session-title>Implement Widget</session-title>

Give it only in that first reply.
`;

/** Whom a prompt is for: an agent starts with it, or the harness sends it on its own (ADR-0059). */
export type PromptType = "agent" | "harness";

/** A prompt the program ships: its name, its stock template, and whom it is for. */
export type StockPrompt = {
  readonly name: string;
  readonly template: string;
  readonly type: PromptType;
};

/**
 * Every prompt the program ships (ADR-0059), each written as the user's file
 * of its name when missing. The Prompts panel lists each as shipped, read
 * only, and the user's file of its name is reset to it, never deleted.
 */
export const STOCK_PROMPTS: readonly StockPrompt[] = [
  { name: DEFAULT_PROMPT, template: STOCK_TEMPLATE, type: "agent" },
  { name: CHAT_PROMPT, template: CHAT_TEMPLATE, type: "agent" },
  { name: RATION_PROMPT, template: RATION_TEMPLATE, type: "harness" },
  { name: SUMMARY_PROMPT, template: SUMMARY_TEMPLATE, type: "harness" },
  { name: OUTPUT_LIMIT_PROMPT, template: OUTPUT_LIMIT_TEMPLATE, type: "harness" },
  { name: RELIEF_PROMPT, template: RELIEF_TEMPLATE, type: "harness" },
  { name: RELIEF_START_PROMPT, template: RELIEF_START_TEMPLATE, type: "harness" },
  { name: SESSION_TITLE_PROMPT, template: SESSION_TITLE_TEMPLATE, type: "harness" },
];

/**
 * The prompts the harness itself sends, not a conversation's own: the picker
 * leaves them out (ADR-0054, decision 19), and the Prompts panel lists them
 * as harness prompts (ADR-0059).
 */
export const HARNESS_PROMPTS: readonly string[] = STOCK_PROMPTS.flatMap(({ name, type }) =>
  type === "harness" ? [name] : [],
);

/** The stock template of a prompt the program ships; none for a prompt of the user's own. */
export function stockTemplateOf(name: string): string | undefined {
  return STOCK_PROMPTS.find((stock) => stock.name === name)?.template;
}

/** Whom a prompt is for, by its name: the harness's are its own fixed names, every other is an agent's. */
export function promptTypeOf(name: string): PromptType {
  return HARNESS_PROMPTS.includes(name) ? "harness" : "agent";
}

/** A prompt as the page lists it (ADR-0030). */
export type ListedPrompt = {
  readonly name: string;
  /** The project's `.transparentty/prompts`, or the user's prompts folder. */
  readonly from: "project" | "yours";
  readonly file: string;
  readonly text: string;
  /** One of the user's that a project's prompt of the same name hides. */
  readonly hidden?: true;
  /**
   * A project's prompt that the fence on a project's files does not let
   * through: why, and for `unreadable` the system's code. Its text is not
   * read, so `text` is empty, and it hides none of the user's.
   */
  readonly refused?: { readonly why: FileRefusal; readonly code?: string };
};

/**
 * An agent as `GET /agents` lists it (ADR-0030, decisions 7 and 13): its
 * definition when it fits, else every problem with it; one of the user's
 * that a project's agent of the same name hides is marked.
 */
export type ListedAgent = {
  readonly name: string;
  readonly from: "project" | "yours";
  readonly file: string;
  readonly agent?: Agent;
  readonly problems?: readonly string[];
  readonly hidden?: true;
  /** Its memory, where agents' memories are kept: the file, and its text, empty before the first note. */
  readonly memory?: { readonly file: string; readonly text: string };
};

/** What the placeholders stand for, worked out when a conversation starts. */
export type PlaceholderValues = {
  /** The project folder, as an absolute path; none in a chat (ADR-0054). */
  readonly folder: string | undefined;
  /** The day the conversation started, with its weekday (`dateText`). */
  readonly date: string;
  /** The operating system, such as `linux`. */
  readonly platform: string;
};

/**
 * A prompt with `{folder}`, `{date}` and `{platform}` filled; any other
 * brace is left as written, and so is `{folder}` when there is none.
 */
export function fillPlaceholders(text: string, values: PlaceholderValues): string {
  return text.replace(
    /\{(folder|date|platform)\}/g,
    (written, name: keyof PlaceholderValues) => values[name] ?? written,
  );
}

/** A day as a placeholder gives it: `Sunday, 2026-11-15`, in the time zone given or the reader's own. */
export function dateText(time: number, timeZone?: string): string {
  const zone = timeZone === undefined ? {} : { timeZone };
  const day = new Intl.DateTimeFormat("en-CA", {
    ...zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const weekday = new Intl.DateTimeFormat("en-GB", { ...zone, weekday: "long" });
  return `${weekday.format(time)}, ${day.format(time)}`;
}

/** The text a request sends for each part, in order: the system prompt as the model reads it. */
export function systemTextOf(parts: readonly SystemPart[]): readonly string[] {
  return parts.map(({ text }) => text);
}
