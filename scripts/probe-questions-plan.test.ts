import { describe, expect, test } from "bun:test";
import { problemOfAnswers, type Question } from "../src/core/question.ts";
import type { AssistantBlock } from "../src/core/reply.ts";
import { createAskUser } from "../src/tools/ask-user.ts";
import {
  answersFor,
  bodyOf,
  checksOf,
  type Did,
  didOf,
  OWN_WORDS,
  PROBES,
  type ProbeName,
} from "./probe-questions-plan.ts";

const askUser = createAskUser();
const user = (text: string) => ({
  role: "user" as const,
  blocks: [{ type: "text" as const, text }],
});
const call = (name: string, input: unknown): AssistantBlock => ({
  type: "tool_call",
  callId: `toolu_${name}`,
  name,
  input: typeof input === "string" ? input : JSON.stringify(input),
});
const framework = {
  question: "Which framework?",
  options: [{ label: "React", description: "What the window uses" }, { label: "Plain HTML" }],
};
const language = {
  question: "Which language?",
  options: [{ label: "TypeScript" }, { label: "JavaScript" }],
};

describe("bodyOf", () => {
  test("is the program's request: effort high, its two markers, summarized thinking, the cap given, streamed", () => {
    const body = bodyOf("m", [], ["Be brief."], [user("Hi")], 1024);
    expect([body.max_tokens, body.output_config]).toEqual([1024, { effort: "high" }]);
    expect(body.system?.at(-1)?.cache_control).toEqual({ type: "ephemeral" });
    expect(JSON.stringify(body.messages.at(-1))).toContain('"cache_control":{"type":"ephemeral"}');
    expect(body.thinking).toEqual({ type: "adaptive", display: "summarized" });
    expect(body.stream).toBe(true);
  });

  test("sends five requests, the reply after answers allowed the most", () => {
    expect(PROBES.map(({ name }) => name)).toEqual([
      "told",
      "choice",
      "plain",
      "answered",
      "nobody",
    ]);
    expect(Math.max(...PROBES.map(({ maxTokens }) => maxTokens))).toBe(2048);
  });
});

describe("didOf", () => {
  test("reads a reply's text, its calls, and an ask_user call that fits", () => {
    const did = didOf(
      [
        { type: "thinking", text: "Ask first." },
        { type: "text", text: "Let me ask." },
        call("list_files", { path: "." }),
        call("ask_user", { questions: [framework, { ...language, multiple: true }] }),
      ],
      askUser,
    );
    expect(did).toMatchObject({
      text: "Let me ask.",
      calls: ["list_files", "ask_user"],
      followed: [],
    });
    expect(did.asked).toMatchObject({
      callId: "toolu_ask_user",
      problems: [],
      options: [2, 2],
      other: false,
    });
  });

  test("names what does not fit: the check's problems, a label twice, an input not JSON, an option of its own for Other", () => {
    const twice = { question: "Which?", options: [{ label: "A" }, { label: "A" }] };
    const other = { question: "Which?", options: [{ label: "A" }, { label: "Other (tell me)" }] };
    expect(didOf([call("ask_user", { questions: [twice] })], askUser).asked?.problems).toEqual([
      "question 1 gives a label twice",
    ]);
    expect(didOf([call("ask_user", { questions: [] })], askUser).asked?.problems).toEqual([
      '"questions" must hold at least 1 items, and it holds 0',
    ]);
    expect(didOf([call("ask_user", "{not json")], askUser).asked?.problems).toEqual([
      "the input is not JSON",
    ]);
    expect(didOf([call("ask_user", { questions: [other] })], askUser).asked?.other).toBe(true);
  });

  test("finds a label picked in the reply's words or in a call's input, in any case", () => {
    const blocks: AssistantBlock[] = [
      { type: "text", text: "I'll set up the page with plain html." },
      call("write_file", { path: "index.ts", text: "// TypeScript" }),
    ];
    expect(didOf(blocks, askUser, ["Plain HTML", "TypeScript", "Vue"]).followed).toEqual([
      "Plain HTML",
      "TypeScript",
    ]);
  });
});

describe("answersFor", () => {
  test("picks each first option, and puts the user's own words where they fit, so every answer fits", () => {
    const one: Question = { ...framework, multiple: false };
    const several: Question = { ...language, multiple: true };
    const single: Question = { ...language, multiple: false };
    const cases: Question[][] = [[one], [one, several], [one, single], [several]];

    expect(cases.map(answersFor)).toEqual([
      [{ chosen: ["React"] }],
      [{ chosen: ["React"] }, { chosen: ["TypeScript"], text: OWN_WORDS }],
      [{ chosen: ["React"] }, { chosen: [], text: OWN_WORDS }],
      [{ chosen: ["TypeScript"], text: OWN_WORDS }],
    ]);
    for (const questions of cases) {
      expect(problemOfAnswers(questions, answersFor(questions))).toBeUndefined();
    }
  });
});

describe("checksOf", () => {
  const asked = didOf([call("ask_user", { questions: [framework] })], askUser);
  const said = (text: string, followed: string[] = []): Did => ({ text, calls: [], followed });

  test("holds every hope when the model asks when told and when the choice is the user's, and not otherwise", () => {
    const did: Record<ProbeName, Did> = {
      told: asked,
      choice: asked,
      plain: said("391."),
      answered: said("React it is.", ["React"]),
      nobody: said("Which framework would you like?"),
    };
    expect(checksOf(did).every(({ held }) => held)).toBe(true);
    expect(checksOf(did)).toHaveLength(8);
  });

  test("marks what differs, and checks nothing for a request not answered", () => {
    const checks = checksOf({ told: said("Which framework?"), plain: asked });
    expect(checks.map(({ probe, held }) => [probe, held])).toEqual([
      ["told", false],
      ["told", false],
      ["told", false],
      ["plain", false],
    ]);
  });
});
