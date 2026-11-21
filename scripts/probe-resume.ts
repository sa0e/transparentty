// Milestone 8 increment 3's probe of the tools rule (ADR-0027, decision 12):
// asks the Anthropic Messages API whether reasoning written with one set of
// tools still fits a request that offers the same tools, the same in another
// order, or one tool changed, and writes down the answers.
//
//   bun --env-file=<path to .env> scripts/probe-resume.ts <output-file>
//
// This makes real, billed calls: one that reasons and answers, then four short
// probes of it. It stops before the probes if the reply lacks signed reasoning
// and a text (`WANTS.first`), or if the changed tools differ in anything but
// `run_command`.
//
// Every request offers the program's own tools, built as the program builds
// them, and is built by the program's own wire builder. Nothing runs a tool. It
// writes request and response bodies only, never a header; signatures are
// replaced by their length and the provider's ids by placeholders (`reportOf`).
//
// Set ANTHROPIC_BASE_URL to send everything to a stand-in instead.

import { writeFile } from "node:fs/promises";
import { anthropicOf, loadConfig, MAX_COMMAND_SECONDS } from "../src/config/config.ts";
import { withSettingsFile } from "../src/config/settings-file.ts";
import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "../src/core/accumulator.ts";
import type { ModelMessage, ToolOffer } from "../src/core/provider.ts";
import { offersOf } from "../src/core/tool.ts";
import { AnthropicSdkProvider } from "../src/providers/anthropic/provider.ts";
import { ANTHROPIC_VERSION } from "../src/providers/anthropic/wire.ts";
import { openFolder } from "../src/tools/folder.ts";
import { createTools } from "../src/tools/tools.ts";
import { modelBlocksOf, PROMPTS, problemsOf, requestOf, user, WANTS } from "./probe-edits-plan.ts";
import { type Outcome, readOutcome } from "./probe-plan.ts";
import {
  differing,
  otherSeconds,
  probesOf,
  resumeVerdictOf,
  toolsOf,
} from "./probe-resume-plan.ts";
import { reportOf } from "./probe-tools-plan.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";
const TIMEOUT_MS = 120_000;

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [outputPath] = process.argv.slice(2);
if (outputPath === undefined) {
  log("Usage: bun --env-file=<path to .env> scripts/probe-resume.ts <output-file>");
  process.exit(2);
}
const output: string = outputPath;

const loaded = loadConfig(await withSettingsFile(process.env));
const { apiKey, baseUrl = DEFAULT_BASE_URL, model } = anthropicOf(loaded);
const anthropic = new AnthropicSdkProvider({ apiKey, baseUrl }, { thinking: "summarized" });
const folder = await openFolder(process.cwd());

/**
 * The program's tools as it offers them to a conversation that is not an
 * agent's, with the given time limit for a command. Nothing here runs one.
 */
function offered(seconds: number): readonly ToolOffer[] {
  return offersOf(
    createTools({
      now: () => new Date(),
      wait: () => Promise.reject(new Error("No tool runs.")),
      folder,
      resultChars: loaded.resultChars,
      searchSeconds: loaded.searchSeconds,
      commands: { env: {}, seconds, maxSeconds: MAX_COMMAND_SECONDS },
    }).filter(({ memory }) => memory !== true),
  );
}
const usual = offered(loaded.commandSeconds);
const other = otherSeconds(loaded.commandSeconds);
const changed = offered(other);
const sentTo = baseUrl === DEFAULT_BASE_URL ? "Anthropic" : "a stand-in";
log(
  `sending to ${sentTo}, model ${model}, offering ${usual.length} tools; run_command ${loaded.commandSeconds} s, changed to ${other} s`,
);
const differ = differing(usual, changed);
if (differ.length !== 1 || differ[0] !== "run_command") {
  log(
    `The changed tools differ in ${differ.join(", ") || "nothing"}, not run_command alone. Nothing is sent.`,
  );
  process.exit(1);
}

/** Every request's tokens, the turn included. */
const spent = { input: 0, output: 0 };
const turns: Array<{ turn: string; stop: string; blocks: readonly unknown[] }> = [];
const results: Array<{
  probe: string;
  sends: string;
  asks: string;
  tools: string;
  check: string;
  expects: object;
  request: object;
  outcome: Outcome;
  verdict: { asPredicted: boolean; said: string };
}> = [];

async function finish(): Promise<void> {
  log(`in all: ${spent.input} input and ${spent.output} output tokens, every request included`);
  const report = {
    model,
    version: ANTHROPIC_VERSION,
    sentTo,
    commandSeconds: { usual: loaded.commandSeconds, changed: other },
    tokens: spent,
    turns,
    results,
  };
  await writeFile(output, `${reportOf(JSON.stringify(report, null, 2))}\n`);
  log(`wrote ${output}`);
}

// One real reply through the client the program uses, offering the program's tools.
const messages: ModelMessage[] = [user(PROMPTS.first)];
const request = { model, maxTokens: loaded.maxTokens, tools: usual, messages };
let draft = EMPTY_DRAFT;
for await (const event of anthropic.stream(request, {
  signal: AbortSignal.timeout(TIMEOUT_MS),
})) {
  draft = applyStreamEvent(draft, event);
}
const { stop, usage, blocks: arrived } = completeReply(draft);
const first = modelBlocksOf(arrived);
spent.input += usage.inputTokens ?? 0;
spent.output += usage.outputTokens ?? 0;
turns.push({ turn: "turn 1", stop, blocks: first });
log(
  `turn 1: ${first.map(({ type }) => type).join(", ") || "nothing"}; stop ${stop}; ${usage.inputTokens ?? "?"} in, ${usage.outputTokens ?? "?"} out`,
);
const problems = problemsOf({ stop, blocks: first }, WANTS.first);
if (problems.length > 0) {
  log(`The probes cannot be built: ${problems.join("; ")}. Nothing more is sent.`);
  await finish();
  process.exit(1);
}

for (const probe of probesOf(first)) {
  const { headers, body } = requestOf(probe, model, toolsOf(probe.tools, usual, changed));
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
  const verdict = resumeVerdictOf(probe, outcome);
  const { id, sends, asks, tools, check, expects } = probe;
  // The probe's name is not called `id`, which the report's renaming of the provider's ids would take.
  results.push({ probe: id, sends, asks, tools, check, expects, request: body, outcome, verdict });
  const asked = check === "drop_block" ? "asks for the list" : "nothing set";
  log(
    `${id} (${asked}): ${sends}\n    -> ${verdict.asPredicted ? "as predicted" : "DIFFERS"}: ${verdict.said}; ${outcome.inputTokens ?? "?"} in, ${outcome.outputTokens ?? "?"} out`,
  );
}

await finish();
