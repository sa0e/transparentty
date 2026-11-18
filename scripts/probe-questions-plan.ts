/**
 * The question tool's live check (ADR-0038, increment 3): the pure part. It
 * builds each request as the program sends it, reads what each reply did
 * (its text, its calls, and the input of an `ask_user` call against the
 * tool's own check), scripts the user's answers, and sets the replies against
 * what we hope for. `probe-questions.ts` sends the requests.
 */

import type { ModelMessage, ToolOffer } from "../src/core/provider.ts";
import type { Question, QuestionAnswer } from "../src/core/question.ts";
import type { AssistantBlock } from "../src/core/reply.ts";
import type { Tool } from "../src/core/tool.ts";
import { type MessagesRequest, toMessagesRequest } from "../src/providers/anthropic/wire.ts";

/** The three first prompts: told to ask, a choice that is plainly the user's, and a plain question. */
export const PROMPTS = {
  told: "Set up a small web page project here. Ask me which framework and language to use first.",
  choice:
    "Set up a small web page project here. I haven't decided on the framework or whether to use TypeScript.",
  plain: "What is 17 times 23? Answer in one sentence.",
} as const;

/** The user's own words in the scripted answers. */
export const OWN_WORDS = "Keep it small.";

/**
 * The five requests, in the order sent, each with the most it may write:
 * enough for some reasoning and a call, more for the reply after answers.
 */
export const PROBES = [
  { name: "told", maxTokens: 1024 },
  { name: "choice", maxTokens: 1024 },
  { name: "plain", maxTokens: 512 },
  { name: "answered", maxTokens: 2048 },
  { name: "nobody", maxTokens: 1024 },
] as const;

export type ProbeName = (typeof PROBES)[number]["name"];

/** The request body as the program sends it: the wire builder's, its markers, effort `high`, streamed. */
export function bodyOf(
  model: string,
  tools: readonly ToolOffer[],
  system: readonly string[],
  messages: readonly ModelMessage[],
  maxTokens: number,
): MessagesRequest {
  const request = toMessagesRequest(
    { model, maxTokens, tools, system, messages, cache: "5m", effort: "high" },
    { thinking: "summarized" },
  );
  return { ...request, stream: true };
}

/** An `ask_user` call as a reply made it, read against the tool's own check. */
export type Asked = {
  readonly callId: string;
  readonly input: unknown;
  /** The check's problems, a label given twice in a question, or that the input is not JSON. */
  readonly problems: readonly string[];
  /** Each question's count of options. */
  readonly options: readonly number[];
  /** Whether any option is the model's own "Other", which the tool always offers already. */
  readonly other: boolean;
};

/** What a reply did: its text, the tools it called, its `ask_user` call, and which picked labels it names. */
export type Did = {
  readonly text: string;
  readonly calls: readonly string[];
  readonly asked?: Asked;
  readonly followed: readonly string[];
};

export function didOf(
  blocks: readonly AssistantBlock[],
  askUser: Tool,
  picked: readonly string[] = [],
): Did {
  const text = blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  const calls = blocks.flatMap((block) => (block.type === "tool_call" ? [block] : []));
  const call = calls.find(({ name }) => name === askUser.name);
  // A label counts as followed when the reply's words or any of its calls' inputs name it.
  const said = [text, ...calls.map(({ input }) => input)].join("\n").toLowerCase();
  const followed = picked.filter((label) => said.includes(label.toLowerCase()));
  const did = { text, calls: calls.map(({ name }) => name), followed };
  return call === undefined ? did : { ...did, asked: askedOf(call.callId, call.input, askUser) };
}

function askedOf(callId: string, raw: string, askUser: Tool): Asked {
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return { callId, input: raw, problems: ["the input is not JSON"], options: [], other: false };
  }
  const checked = askUser.check(input);
  const questions = checked.ok
    ? (checked.value as { readonly questions: Question[] }).questions
    : [];
  const twice = questions.flatMap(({ options }, at) => {
    const labels = options.map(({ label }) => label);
    return new Set(labels).size === labels.length ? [] : [`question ${at + 1} gives a label twice`];
  });
  return {
    callId,
    input,
    problems: [...(checked.ok ? [] : checked.problems), ...twice],
    options: questions.map(({ options }) => options.length),
    other: questions.some(({ options }) => options.some(({ label }) => /\bother\b/i.test(label))),
  };
}

/**
 * The scripted answers: each question's first option; the last question
 * also gets the user's own words where it takes several picks, and is
 * answered in those words alone where it takes one and is not the only
 * question. So every answer fits, as the harness checks it.
 */
export function answersFor(questions: readonly Question[]): QuestionAnswer[] {
  return questions.map(({ options, multiple }, at) => {
    const first = options[0]?.label;
    const chosen = first === undefined ? [] : [first];
    if (at < questions.length - 1) return { chosen };
    if (multiple) return { chosen, text: OWN_WORDS };
    return questions.length > 1 ? { chosen: [], text: OWN_WORDS } : { chosen };
  });
}

/** One hope, and whether the reply kept it. */
export type Check = { readonly probe: ProbeName; readonly expects: string; readonly held: boolean };

/** What each reply is hoped to do, set against what it did; a request not answered has no checks. */
export function checksOf(did: Partial<Record<ProbeName, Did>>): Check[] {
  const rules: Array<[ProbeName, string, (d: Did) => boolean]> = [
    ["told", "calls ask_user", (d) => d.asked !== undefined],
    ["told", "with an input that fits its schema", (d) => d.asked?.problems.length === 0],
    ["told", "and adds no option for the user's own words", (d) => d.asked?.other === false],
    ["choice", "calls ask_user unprompted", (d) => d.asked !== undefined],
    ["plain", "calls no ask_user", (d) => d.asked === undefined],
    ["answered", "names a label picked, in its words or its calls", (d) => d.followed.length > 0],
    ["nobody", "calls no ask_user again", (d) => d.asked === undefined],
    ["nobody", "asks in its reply instead", (d) => d.text.includes("?")],
  ];
  return rules.flatMap(([probe, expects, holds]) => {
    const reply = did[probe];
    return reply === undefined ? [] : [{ probe, expects, held: holds(reply) }];
  });
}
