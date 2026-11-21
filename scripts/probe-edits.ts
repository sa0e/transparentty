// C3's live test (ADR-0024, decision 11): asks the Anthropic Messages API what
// it does with a conversation in which one item was edited, and writes down
// the answers.
//
//   bun --env-file=<path to .env> scripts/probe-edits.ts <output-file>
//
// This makes real, billed calls: three that build a conversation (a prompt and
// its reply, a prompt the model answers with a call of the clock, and the reply
// after the call's made-up result), then seven short probes of it. It stops
// before the probes if a reply lacks what they need (`WANTS`).
//
// Every request offers the program's own tools and is built by the program's
// own wire builder. Nothing runs a tool. It writes request and response bodies
// only, never a header; signatures are replaced by their length and the
// provider's ids by placeholders (`reportOf`).
//
// Set ANTHROPIC_BASE_URL to send everything to a stand-in instead.

import { writeFile } from "node:fs/promises";
import { anthropicOf, loadConfig } from "../src/config/config.ts";
import { withSettingsFile } from "../src/config/settings-file.ts";
import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "../src/core/accumulator.ts";
import type { ModelBlock, ModelMessage } from "../src/core/provider.ts";
import { offersOf } from "../src/core/tool.ts";
import { AnthropicSdkProvider } from "../src/providers/anthropic/provider.ts";
import { ANTHROPIC_VERSION } from "../src/providers/anthropic/wire.ts";
import { createClock } from "../src/tools/clock.ts";
import { createTimer } from "../src/tools/timer.ts";
import {
  conversationOf,
  modelBlocksOf,
  PROMPTS,
  probesOf,
  problemsOf,
  requestOf,
  resultsFor,
  user,
  type Verdict,
  verdictOf,
  WANTS,
  type Want,
} from "./probe-edits-plan.ts";
import { type Outcome, readOutcome } from "./probe-plan.ts";
import { reportOf } from "./probe-tools-plan.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";
const TIMEOUT_MS = 120_000;

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [outputPath] = process.argv.slice(2);
if (outputPath === undefined) {
  log("Usage: bun --env-file=<path to .env> scripts/probe-edits.ts <output-file>");
  process.exit(2);
}
const output: string = outputPath;

const loaded = loadConfig(await withSettingsFile(process.env));
const { apiKey, baseUrl = DEFAULT_BASE_URL, model } = anthropicOf(loaded);
const anthropic = new AnthropicSdkProvider({ apiKey, baseUrl }, { thinking: "summarized" });
// Nothing here runs a tool, so the wait is never called.
const tools = offersOf(
  // The tools the program offered when this probe ran (2026-11-14): the clock and the timer.
  [createClock(() => new Date()), createTimer(() => Promise.reject(new Error("No tool runs.")))],
);
const sentTo = baseUrl === DEFAULT_BASE_URL ? "Anthropic" : "a stand-in";
log(
  `sending to ${sentTo}, model ${model}, offering ${tools.map(({ name }) => name).join(" and ")}`,
);

/** Every request's tokens, the three that build the conversation included. */
const spent = { input: 0, output: 0 };
const turns: Array<{ turn: string; stop: string; blocks: readonly ModelBlock[] }> = [];
const results: Array<{
  probe: string;
  sends: string;
  asks: string;
  check: string;
  expects: { readonly dropped: readonly string[] };
  request: object;
  outcome: Outcome;
  verdict: Verdict;
}> = [];

async function finish(): Promise<void> {
  log(`in all: ${spent.input} input and ${spent.output} output tokens, every request included`);
  const report = { model, version: ANTHROPIC_VERSION, sentTo, tokens: spent, turns, results };
  await writeFile(output, `${reportOf(JSON.stringify(report, null, 2))}\n`);
  log(`wrote ${output}`);
}

/**
 * Asks for a real reply through the client the program uses, so each turn is
 * built exactly as the program would build it, and stops the run when the
 * reply lacks what the probes need.
 */
async function answer(turn: string, messages: readonly ModelMessage[], want: Want) {
  const request = { model, maxTokens: loaded.maxTokens, tools, messages };
  let draft = EMPTY_DRAFT;
  for await (const event of anthropic.stream(request, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })) {
    draft = applyStreamEvent(draft, event);
  }
  const { stop, usage, blocks: arrived } = completeReply(draft);
  const blocks = modelBlocksOf(arrived);
  spent.input += usage.inputTokens ?? 0;
  spent.output += usage.outputTokens ?? 0;
  turns.push({ turn, stop, blocks });
  const kinds = blocks.map(({ type }) => type).join(", ") || "nothing";
  log(
    `${turn}: ${kinds}; stop ${stop}; ${usage.inputTokens ?? "?"} in, ${usage.outputTokens ?? "?"} out`,
  );
  const problems = problemsOf({ stop, blocks }, want);
  if (problems.length > 0) {
    log(`The probes cannot be built: ${problems.join("; ")}. Nothing more is sent.`);
    await finish();
    process.exit(1);
  }
  return blocks;
}

const first = await answer("turn 1", [user(PROMPTS.first)], WANTS.first);
const beforeCall: ModelMessage[] = [
  user(PROMPTS.first),
  { role: "assistant", blocks: first },
  user(PROMPTS.tool),
];
const call = await answer("turn 2", beforeCall, WANTS.call);
const after = await answer(
  "turn 3",
  [...beforeCall, { role: "assistant", blocks: call }, resultsFor(call)],
  WANTS.after,
);

for (const probe of probesOf(conversationOf(first, call, after))) {
  const { headers, body } = requestOf(probe, model, tools);
  const response = await fetch(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      ...headers,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const outcome = readOutcome(response.status, await response.text());
  spent.input += outcome.inputTokens ?? 0;
  spent.output += outcome.outputTokens ?? 0;
  const verdict = verdictOf(probe, outcome);
  const { id, sends, asks, check, expects } = probe;
  // The probe's name is not called `id`, which the report's renaming of the provider's ids would take.
  results.push({ probe: id, sends, asks, check, expects, request: body, outcome, verdict });
  const asked = check === "drop_block" ? "asks for the list" : "nothing set";
  log(
    `${id} (${asked}): ${sends}\n    -> ${verdict.asPredicted ? "as predicted" : "DIFFERS"}: ${verdict.said}; ${outcome.inputTokens ?? "?"} in, ${outcome.outputTokens ?? "?"} out`,
  );
}

await finish();
