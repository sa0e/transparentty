// Milestone 10's live probe (ADR-0031, decision 9): asks the Anthropic
// Messages API what it reads from and writes to its cache when a request
// carries the two markers the harness will place, and writes down the answers.
//
//   bun --env-file=<path to .env> scripts/probe-cache.ts <output-file>
//
// This makes seven real, billed requests, each short: a prompt; the same
// again; the conversation one turn on; a split of it; the same turn after its
// first prompt was edited; and, with a system prompt of its own and markers
// of an hour, a prompt and the same again (`PROBES`). Every request offers the
// program's tools and is built by the program's own wire builder; nothing runs
// a tool. It writes counts and the markers' places, never a header or a key;
// signatures and the provider's ids are taken out (`reportOf`).
//
// Set ANTHROPIC_BASE_URL to send everything to a stand-in instead.

import { writeFile } from "node:fs/promises";
import { anthropicOf, loadConfig } from "../src/config/config.ts";
import { withSettingsFile } from "../src/config/settings-file.ts";
import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "../src/core/accumulator.ts";
import type { ModelBlock, ModelMessage } from "../src/core/provider.ts";
import { createSseParser } from "../src/core/sse.ts";
import { dateText, fillPlaceholders } from "../src/core/system-prompt.ts";
import { offersOf } from "../src/core/tool.ts";
import { toStreamEvents } from "../src/providers/anthropic/stream.ts";
import { ANTHROPIC_VERSION, toMessagesRequest } from "../src/providers/anthropic/wire.ts";
import { openFolder } from "../src/tools/folder.ts";
import { createTools } from "../src/tools/tools.ts";
import {
  type CacheOutcome,
  checksOf,
  finalOf,
  HOUR_LINE,
  type Lifetime,
  PROMPTS,
  type ProbeName,
  readCache,
  withMarkers,
} from "./probe-cache-plan.ts";
import { modelBlocksOf, user } from "./probe-edits-plan.ts";
import { reportOf } from "./probe-tools-plan.ts";
import { RECORDED_TEMPLATE } from "./recorded-template.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";
const TIMEOUT_MS = 120_000;
/** Enough for a short reply after some reasoning; each probe asks for three words. */
const MAX_TOKENS = 256;

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [outputPath] = process.argv.slice(2);
if (outputPath === undefined) {
  log("Usage: bun --env-file=<path to .env> scripts/probe-cache.ts <output-file>");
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
const sent: Array<{
  probe: ProbeName;
  lifetime: Lifetime;
  messages: number;
  outcome: CacheOutcome;
}> = [];

/** Sends one probe and keeps what came back; the reply's blocks, for the turn that follows it. */
async function probe(
  name: ProbeName,
  messages: readonly ModelMessage[],
  lifetime: Lifetime,
  parts: readonly string[] = system,
): Promise<ModelBlock[]> {
  const request = toMessagesRequest(
    { model, maxTokens: MAX_TOKENS, tools, system: parts, messages },
    { thinking: "summarized" },
  );
  const response = await fetch(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify(withMarkers(request, lifetime)),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await response.text();
  const outcome = readCache(response.status, body);
  outcomes[name] = outcome;
  sent.push({ probe: name, lifetime, messages: messages.length, outcome });
  const counts = finalOf(outcome);
  log(
    `${name} (${lifetime}): ${outcome.error ?? `${counts.input ?? "?"} in, ${counts.read ?? "?"} read, ${counts.written ?? "?"} written, ${counts.output ?? "?"} out`}`,
  );
  if (response.status !== 200) return [];
  let draft = EMPTY_DRAFT;
  for (const record of createSseParser().push(body)) {
    for (const event of toStreamEvents(record)) draft = applyStreamEvent(draft, event);
  }
  return modelBlocksOf(completeReply(draft).blocks);
}

const reply = await probe("first", [user(PROMPTS.first)], "5m");
await probe("again", [user(PROMPTS.first)], "5m");
const grown: ModelMessage[] = [
  user(PROMPTS.first),
  { role: "assistant", blocks: reply },
  user(PROMPTS.second),
];
await probe("grown", grown, "5m");
await probe("split", [user(PROMPTS.split)], "5m");
// After an edit the program leaves out the reasoning written after it (ADR-0024); a reply of reasoning alone keeps a word.
const kept = reply.filter(({ type }) => type !== "thinking");
await probe(
  "edited",
  [
    user(PROMPTS.edited),
    { role: "assistant", blocks: kept.length > 0 ? kept : [{ type: "text", text: "Hello." }] },
    user(PROMPTS.second),
  ],
  "5m",
);
const hourly = [...system.slice(0, -1), `${system.at(-1) ?? ""}${HOUR_LINE}\n`];
await probe("hour", [user(PROMPTS.first)], "1h", hourly);
await probe("hour again", [user(PROMPTS.first)], "1h", hourly);

const checks = checksOf(outcomes);
for (const { probe: name, expects, held } of checks) {
  log(`${held ? "as expected" : "DIFFERS"}: ${name} ${expects}`);
}
// What the requests cost, at Opus 5.5's prices of 2026-11-16, for the run's budget only: the program shows no money.
const spent = Object.values(outcomes).reduce(
  (sum, outcome) => {
    const counts = outcome === undefined ? {} : finalOf(outcome);
    const five = counts.written5m ?? (counts.written1h === undefined ? (counts.written ?? 0) : 0);
    const hour = counts.written1h ?? 0;
    return {
      input: sum.input + (counts.input ?? 0),
      read: sum.read + (counts.read ?? 0),
      written5m: sum.written5m + five,
      written1h: sum.written1h + hour,
      output: sum.output + (counts.output ?? 0),
    };
  },
  { input: 0, read: 0, written5m: 0, written1h: 0, output: 0 },
);
const dollars =
  (spent.input * 4 +
    spent.read * 0.2 +
    spent.written5m * 5 +
    spent.written1h * 8 +
    spent.output * 20) /
  1_000_000;
log(`in all: ${JSON.stringify(spent)}; about $${dollars.toFixed(4)} at Opus 5.5's prices`);
const report = { model, version: ANTHROPIC_VERSION, sentTo, tokens: spent, probes: sent, checks };
await writeFile(output, `${reportOf(JSON.stringify(report, null, 2))}\n`);
log(`wrote ${output}`);
