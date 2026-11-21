// The effort setting's live check (ADR-0037, increment 3): asks the Anthropic
// Messages API whether it takes the effort level beside the program's cache
// markers, and what a change of level costs in what it reads from and writes
// to its cache, and writes down the answers.
//
//   bun --env-file=<path to .env> scripts/probe-effort.ts <output-file>
//
// This makes four real, billed requests, each short (`PROBES`): a prompt at
// high; the conversation a turn on, at high; a turn further, at low; and
// another first prompt at low. Every request offers the program's tools and
// is built by the program's own wire builder, markers and level included;
// nothing runs a tool. It writes counts, never a header or a key; signatures
// and the provider's ids are taken out (`reportOf`).
//
// Set ANTHROPIC_BASE_URL to send everything to a stand-in instead.

import { writeFile } from "node:fs/promises";
import { anthropicOf, loadConfig } from "../src/config/config.ts";
import { withSettingsFile } from "../src/config/settings-file.ts";
import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "../src/core/accumulator.ts";
import type { Effort } from "../src/core/effort.ts";
import type { ModelBlock, ModelMessage } from "../src/core/provider.ts";
import { createSseParser } from "../src/core/sse.ts";
import { dateText, fillPlaceholders } from "../src/core/system-prompt.ts";
import { offersOf } from "../src/core/tool.ts";
import { toStreamEvents } from "../src/providers/anthropic/stream.ts";
import { ANTHROPIC_VERSION } from "../src/providers/anthropic/wire.ts";
import { openFolder } from "../src/tools/folder.ts";
import { createTools } from "../src/tools/tools.ts";
import { type CacheOutcome, finalOf, readCache } from "./probe-cache-plan.ts";
import { modelBlocksOf, user } from "./probe-edits-plan.ts";
import { bodyOf, changeCostOf, checksOf, PROMPTS, type ProbeName } from "./probe-effort-plan.ts";
import { reportOf } from "./probe-tools-plan.ts";
import { RECORDED_TEMPLATE } from "./recorded-template.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";
const TIMEOUT_MS = 120_000;

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [outputPath] = process.argv.slice(2);
if (outputPath === undefined) {
  log("Usage: bun --env-file=<path to .env> scripts/probe-effort.ts <output-file>");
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
// The stock template as the probe ran with it, filled as a conversation's start fills it, and a project's AGENTS.md.
const system = [
  fillPlaceholders(RECORDED_TEMPLATE, {
    folder: "/home/user/project",
    date: dateText(Date.now()),
    platform: "linux",
  }),
  "Run bun run check before saying anything is done.\n",
];
const sentTo = baseUrl === DEFAULT_BASE_URL ? "Anthropic" : "a stand-in";
log(`sending to ${sentTo}, model ${model}, offering ${tools.length} tools`);

const outcomes: Partial<Record<ProbeName, CacheOutcome>> = {};
const sent: Array<{ probe: ProbeName; effort: Effort; messages: number; outcome: CacheOutcome }> =
  [];

/** Sends one request and keeps what came back; the reply's blocks, for the turn that follows it. */
async function probe(
  name: ProbeName,
  messages: readonly ModelMessage[],
  effort: Effort,
): Promise<ModelBlock[]> {
  const response = await fetch(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify(bodyOf(model, tools, system, messages, effort)),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await response.text();
  const outcome = readCache(response.status, body);
  outcomes[name] = outcome;
  sent.push({ probe: name, effort, messages: messages.length, outcome });
  const counts = finalOf(outcome);
  log(
    `${name} (${effort}): ${outcome.error ?? `${counts.input ?? "?"} in, ${counts.read ?? "?"} read, ${counts.written ?? "?"} written, ${counts.output ?? "?"} out`}`,
  );
  if (response.status !== 200) return [];
  let draft = EMPTY_DRAFT;
  for (const record of createSseParser().push(body)) {
    for (const event of toStreamEvents(record)) draft = applyStreamEvent(draft, event);
  }
  return modelBlocksOf(completeReply(draft).blocks);
}

const first = await probe("first", [user(PROMPTS.first)], "high");
const grown: ModelMessage[] = [
  user(PROMPTS.first),
  { role: "assistant", blocks: first },
  user(PROMPTS.second),
];
const second = await probe("grown", grown, "high");
await probe(
  "changed",
  [...grown, { role: "assistant", blocks: second }, user(PROMPTS.third)],
  "low",
);
await probe("other", [user(PROMPTS.other)], "low");

const checks = checksOf(outcomes);
for (const { probe: name, expects, held } of checks) {
  log(`${held ? "as expected" : "DIFFERS"}: ${name} ${expects}`);
}
const cost = changeCostOf(outcomes);
if (cost !== undefined) {
  log(`the change wrote ${cost.written} tokens; the desk would have said up to ${cost.deskSaid}`);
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
  tokens: spent,
  probes: sent,
  checks,
  change: cost,
};
await writeFile(output, `${reportOf(JSON.stringify(report, null, 2))}\n`);
log(`wrote ${output}`);
