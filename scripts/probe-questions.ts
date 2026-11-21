// The question tool's live check (ADR-0038, increment 3): asks the Anthropic
// Messages API whether a real model calls ask_user when told to ask, and
// when a choice is plainly the user's, with an input that fits; whether it
// leaves the tool alone for a plain question; and whether it reads the
// answers, or asks in its reply when nobody can answer. Writes down what
// each reply did.
//
//   bun --env-file=<path to .env> scripts/probe-questions.ts <output-file>
//
// This makes five real, billed requests (`PROBES`), each capped. Every
// request offers the program's tools, carries its stock system prompt and
// is built by its own wire builder; nothing runs a tool. ask_user's results
// are made by the tool's own run, with scripted answers or with nobody to
// answer. It stops after the first request when that one does not call
// ask_user. It writes counts and replies, never a header or a key;
// signatures and the provider's ids are taken out (`reportOf`).
//
// Set ANTHROPIC_BASE_URL to send everything to a stand-in instead.

import { writeFile } from "node:fs/promises";
import { anthropicOf, loadConfig } from "../src/config/config.ts";
import { withSettingsFile } from "../src/config/settings-file.ts";
import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "../src/core/accumulator.ts";
import type { ModelBlock, ModelMessage } from "../src/core/provider.ts";
import type { Answered, Question } from "../src/core/question.ts";
import type { AssistantBlock } from "../src/core/reply.ts";
import { createSseParser } from "../src/core/sse.ts";
import { dateText, fillPlaceholders } from "../src/core/system-prompt.ts";
import { offersOf } from "../src/core/tool.ts";
import { toStreamEvents } from "../src/providers/anthropic/stream.ts";
import { ANTHROPIC_VERSION } from "../src/providers/anthropic/wire.ts";
import { createAskUser } from "../src/tools/ask-user.ts";
import { openFolder } from "../src/tools/folder.ts";
import { createTools } from "../src/tools/tools.ts";
import { type CacheOutcome, finalOf, readCache } from "./probe-cache-plan.ts";
import { modelBlocksOf, user } from "./probe-edits-plan.ts";
import {
  answersFor,
  bodyOf,
  checksOf,
  type Did,
  didOf,
  PROBES,
  PROMPTS,
  type ProbeName,
} from "./probe-questions-plan.ts";
import { reportOf } from "./probe-tools-plan.ts";
import { RECORDED_TEMPLATE } from "./recorded-template.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";
const TIMEOUT_MS = 120_000;

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [outputPath] = process.argv.slice(2);
if (outputPath === undefined) {
  log("Usage: bun --env-file=<path to .env> scripts/probe-questions.ts <output-file>");
  process.exit(2);
}
const output: string = outputPath;

const loaded = loadConfig(await withSettingsFile(process.env));
const { apiKey, baseUrl = DEFAULT_BASE_URL, model } = anthropicOf(loaded);
const folder = await openFolder(process.cwd());
// The tools an ordinary conversation is offered: an agent's memory tool is not (ADR-0030, decision 8).
const tools = offersOf(
  createTools({
    now: () => new Date(),
    wait: () => Promise.reject(new Error("No tool runs.")),
    folder,
    resultChars: loaded.resultChars,
    searchSeconds: loaded.searchSeconds,
    commands: { env: {}, seconds: loaded.commandSeconds, maxSeconds: 600 },
  }).filter(({ memory }) => memory !== true),
);
const askUser = createAskUser();
// The stock template as the probe ran with it, filled as a conversation's start fills it.
const system = [
  fillPlaceholders(RECORDED_TEMPLATE, {
    folder: "/home/user/project",
    date: dateText(Date.now()),
    platform: "linux",
  }),
];
const sentTo = baseUrl === DEFAULT_BASE_URL ? "Anthropic" : "a stand-in";
log(`sending to ${sentTo}, model ${model}, offering ${tools.map(({ name }) => name).join(", ")}`);

const outcomes: Partial<Record<ProbeName, CacheOutcome>> = {};
const did: Partial<Record<ProbeName, Did>> = {};
const sent: Array<{ probe: ProbeName; maxTokens: number; outcome: CacheOutcome; did: Did }> = [];

/** Sends one request and keeps what came back: the reply's blocks, for the turn that follows it. */
async function probe(
  name: ProbeName,
  messages: readonly ModelMessage[],
  picked: readonly string[] = [],
): Promise<readonly AssistantBlock[]> {
  const maxTokens = PROBES.find((each) => each.name === name)?.maxTokens ?? 1024;
  const response = await fetch(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify(bodyOf(model, tools, system, messages, maxTokens)),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await response.text();
  const outcome = readCache(response.status, body);
  outcomes[name] = outcome;
  let draft = EMPTY_DRAFT;
  if (response.status === 200) {
    for (const record of createSseParser().push(body)) {
      for (const event of toStreamEvents(record)) draft = applyStreamEvent(draft, event);
    }
  }
  const blocks = response.status === 200 ? completeReply(draft).blocks : [];
  const reply = didOf(blocks, askUser, picked);
  did[name] = reply;
  sent.push({ probe: name, maxTokens, outcome, did: reply });
  const counts = finalOf(outcome);
  const what = reply.asked === undefined ? "" : `, asked ${reply.asked.options.length} questions`;
  log(
    `${name}: ${outcome.error ?? `${counts.input ?? "?"} in, ${counts.read ?? "?"} read, ${counts.written ?? "?"} written, ${counts.output ?? "?"} out, ${outcome.stopReason ?? "?"}`}; calls [${reply.calls.join(", ")}]${what}`,
  );
  return blocks;
}

/** The results of a reply's calls: ask_user's from the tool's own run as `answered` says, every other not run. */
async function resultsOf(
  blocks: readonly AssistantBlock[],
  answered: Answered,
): Promise<ModelMessage> {
  const results: ModelBlock[] = [];
  for (const block of blocks) {
    if (block.type !== "tool_call") continue;
    if (block.name !== askUser.name) {
      const text = "Not run: this check runs no tool but ask_user.";
      results.push({ type: "tool_result", callId: block.callId, text, failed: true });
      continue;
    }
    const { text, failed } = await askUser.run(JSON.parse(block.input), AbortSignal.timeout(1000), {
      seen: () => undefined,
      ask: async () => answered,
    });
    results.push({ type: "tool_result", callId: block.callId, text, failed });
  }
  return { role: "tool", blocks: results };
}

const told = await probe("told", [user(PROMPTS.told)]);
const asked = did.told?.asked;
if (asked === undefined || asked.problems.length > 0) {
  log("told: no ask_user call that fits, so nothing more is sent");
} else {
  await probe("choice", [user(PROMPTS.choice)]);
  await probe("plain", [user(PROMPTS.plain)]);
  const questions = (asked.input as { readonly questions: Question[] }).questions.map(
    (question) => ({ ...question, multiple: question.multiple ?? false }),
  );
  const answers = answersFor(questions);
  const picked = answers.flatMap(({ chosen }) => chosen);
  log(`answering: ${JSON.stringify(answers)}`);
  const turn = [user(PROMPTS.told), { role: "assistant" as const, blocks: modelBlocksOf(told) }];
  await probe("answered", [...turn, await resultsOf(told, { by: "client", answers })], picked);
  await probe("nobody", [...turn, await resultsOf(told, { by: "nobody" })]);
}

const checks = checksOf(did);
for (const { probe: name, expects, held } of checks) {
  log(`${held ? "as hoped" : "DIFFERS"}: ${name} ${expects}`);
}
// What the requests cost, at Opus 5.5's prices of 2026-11-18, for the run's budget only: the program shows no money.
const spent = Object.values(outcomes).reduce(
  (sum, outcome) => {
    const counts = outcome === undefined ? {} : finalOf(outcome);
    return {
      input: sum.input + (counts.input ?? 0),
      read: sum.read + (counts.read ?? 0),
      written: sum.written + (counts.written ?? 0),
      output: sum.output + (counts.output ?? 0),
    };
  },
  { input: 0, read: 0, written: 0, output: 0 },
);
const dollars =
  (spent.input * 4 + spent.read * 0.2 + spent.written * 5 + spent.output * 20) / 1_000_000;
log(`in all: ${JSON.stringify(spent)}; about $${dollars.toFixed(4)} at Opus 5.5's prices`);
const report = {
  model,
  version: ANTHROPIC_VERSION,
  sentTo,
  tools: tools.map(({ name }) => name),
  tokens: spent,
  probes: sent,
  checks,
};
await writeFile(output, `${reportOf(JSON.stringify(report, null, 2))}\n`);
log(`wrote ${output}`);
