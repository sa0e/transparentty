// A2's live probe (ADR-0044, increment 3): asks Anthropic what a request
// after relief may look like, whether relief's summary call reads from the
// cache, and what a request too long for its window gets, and writes the
// answers down.
//
//   bun --env-file=<path to .env> scripts/probe-relief.ts <output-file>
//
// It makes eight real, billed requests (`REQUESTS`) and a few free counts of
// tokens: six on the model set up, Opus 5.5, of a few thousand tokens each;
// one to Claude Haiku 4.5 just past its window, which should be refused; and
// one near that window whose output limit runs past it, about 196,000 tokens
// in. Every Opus request offers the program's tools and is built by the
// program's own wire builder; nothing runs a tool, the script answers each
// read with its own file. It writes counts and short texts, never a header
// or a key; signatures and the provider's ids are taken out (`reportOf`).
//
// Set ANTHROPIC_BASE_URL to send everything to a stand-in instead.

import { writeFile } from "node:fs/promises";
import { anthropicOf, loadConfig } from "../src/config/config.ts";
import { withSettingsFile } from "../src/config/settings-file.ts";
import type { ModelMessage } from "../src/core/provider.ts";
import { dateText, fillPlaceholders, STOCK_TEMPLATE } from "../src/core/system-prompt.ts";
import { offersOf } from "../src/core/tool.ts";
import { ANTHROPIC_VERSION, type MessagesRequest } from "../src/providers/anthropic/wire.ts";
import { openFolder } from "../src/tools/folder.ts";
import { createTools } from "../src/tools/tools.ts";
import { user } from "./probe-edits-plan.ts";
import {
  afterRelief,
  CUT_ASK,
  CUT_MAX_TOKENS,
  CUT_TOKENS,
  callsIn,
  checksOf,
  dollarsOf,
  ESTIMATED_LINE_TOKENS,
  fillerOf,
  HAIKU,
  HAIKU_WINDOW,
  haikuBodyOf,
  linesFor,
  opusBodyOf,
  REFUSED_MAX_TOKENS,
  REFUSED_TOKENS,
  RELIEF_DRAFT,
  type Reading,
  type RequestName,
  readAnswer,
  resultsFor,
  SHAPES,
  TASK,
  withCall,
} from "./probe-relief-plan.ts";
import { reportOf } from "./probe-tools-plan.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";
const TIMEOUT_MS = 300_000;
/** What the shapes are sent with when the summary call gives no text, as the stand-in's does not. */
const FALLBACK_SUMMARY =
  "Summary of my work so far: the task is to find the one number in both notes-a.txt and " +
  "notes-b.txt. I read notes-a.txt, 240 shelves. I asked to read notes-b.txt. Next: compare.";

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [outputPath] = process.argv.slice(2);
if (outputPath === undefined) {
  log("Usage: bun --env-file=<path to .env> scripts/probe-relief.ts <output-file>");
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
// Today's stock prompt, filled as a conversation's start fills it.
const system = [
  fillPlaceholders(STOCK_TEMPLATE, {
    folder: "/home/user/project",
    date: dateText(Date.now()),
    platform: "linux",
  }),
];
const sentTo = baseUrl === DEFAULT_BASE_URL ? "Anthropic" : "a stand-in";
log(`sending to ${sentTo}, model ${model} and ${HAIKU}, offering ${tools.length} tools`);

const headers = {
  "content-type": "application/json",
  "x-api-key": apiKey,
  "anthropic-version": ANTHROPIC_VERSION,
};
const readings: Partial<Record<RequestName, Reading>> = {};

/** Sends one request, keeps what it said, and gives the reply's blocks and the answer's body. */
async function send(name: RequestName, body: MessagesRequest) {
  const response = await fetch(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  const { reading, blocks } = readAnswer(response.status, text);
  readings[name] = reading;
  const { input, read, written, output: out } = reading.counts;
  log(
    `${name}: ${reading.status} ${reading.error?.message ?? `${reading.stopReason ?? "?"}, ${input ?? "?"} in, ${read ?? 0} read, ${written ?? 0} written, ${out ?? "?"} out${reading.reads.length > 0 ? `, reads ${reading.reads.join(", ")}` : ""}`}`,
  );
  return { reading, blocks, text };
}

/** Haiku 4.5's count of a prompt, which costs nothing; nothing when it cannot be had. */
async function count(text: string): Promise<number | undefined> {
  try {
    const response = await fetch(`${baseUrl}/v1/messages/count_tokens`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: HAIKU, messages: [{ role: "user", content: text }] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const { input_tokens: tokens } = (await response.json()) as { input_tokens?: unknown };
    return typeof tokens === "number" ? tokens : undefined;
  } catch {
    return undefined;
  }
}

// Opus 5.5: two rounds of reads, the summary call relief would make, and the request after it in three shapes.
const first: ModelMessage[] = [user(TASK)];
const round1 = await send("round 1", opusBodyOf(model, tools, system, first));
const reply1 = withCall(round1.blocks, "notes-a.txt", 1);
const second: ModelMessage[] = [
  ...first,
  { role: "assistant", blocks: reply1 },
  resultsFor(reply1),
];
const round2 = await send("round 2", opusBodyOf(model, tools, system, second));
const reply2 = withCall(round2.blocks, "notes-b.txt", 2);
const asItStands: ModelMessage[] = [...second, { role: "assistant", blocks: reply2 }];
const summarized = await send(
  "summary",
  opusBodyOf(model, tools, system, [...asItStands, resultsFor(reply2, RELIEF_DRAFT)]),
);
const written = summarized.reading.text.trim();
const summary = written === "" ? FALLBACK_SUMMARY : written;
for (const shape of SHAPES) {
  await send(
    `shape ${shape}`,
    opusBodyOf(model, tools, system, afterRelief(shape, summary, reply2)),
  );
}

// Claude Haiku 4.5: a request just past its window, then one near it whose output limit runs past it.
const SAMPLE_LINES = 1000;
const sampled = await count(fillerOf(SAMPLE_LINES));
let per = { lines: SAMPLE_LINES, tokens: sampled ?? SAMPLE_LINES * ESTIMATED_LINE_TOKENS };
let refusedLines = linesFor(REFUSED_TOKENS, per);
let refusedCount = await count(fillerOf(refusedLines));
if (refusedCount !== undefined) {
  // The whole prompt's count corrects the sample's, so the request lands past the window and the next near it.
  per = { lines: refusedLines, tokens: refusedCount };
  if (refusedCount <= HAIKU_WINDOW) {
    refusedLines = linesFor(REFUSED_TOKENS, per);
    refusedCount = await count(fillerOf(refusedLines));
  }
}
log(`the refused request: ${refusedLines} lines, ${refusedCount ?? "not counted"} tokens`);
const refused = await send("refused", haikuBodyOf(fillerOf(refusedLines), REFUSED_MAX_TOKENS));
const cutText = `${fillerOf(linesFor(CUT_TOKENS, per))}\n\n${CUT_ASK}`;
const cutCount = await count(cutText);
log(`the cut request: ${cutCount ?? "not counted"} tokens, ${CUT_MAX_TOKENS} asked for`);
const cut =
  cutCount !== undefined && cutCount >= HAIKU_WINDOW
    ? undefined
    : await send("cut", haikuBodyOf(cutText, CUT_MAX_TOKENS));

const checks = checksOf(readings);
for (const { request, expects, held } of checks) {
  log(`${held === undefined ? "recorded" : held ? "as hoped" : "DIFFERS"}: ${request} ${expects}`);
}
const dollars = dollarsOf(readings);
log(
  `about $${dollars.toFixed(4)} in all, at Opus 5.5's and Haiku 4.5's prices; a refusal counted as free`,
);

/** An answer's text, cut to a length a report can carry; the summary's is kept whole. */
const shown = (name: RequestName, reading: Reading) =>
  name === "summary" || reading.text.length <= 600
    ? reading
    : { ...reading, text: `${reading.text.slice(0, 600)}…` };
const report = {
  model,
  haiku: HAIKU,
  version: ANTHROPIC_VERSION,
  sentTo,
  madeUp: {
    "round 1": callsIn(round1.blocks).length === 0,
    "round 2": callsIn(round2.blocks).length === 0,
    summary: written === "",
  },
  counted: { refused: refusedCount, cut: cutCount },
  readings: Object.fromEntries(
    Object.entries(readings).map(([name, reading]) => [
      name,
      reading === undefined ? reading : shown(name as RequestName, reading),
    ]),
  ),
  checks,
  // The two answers increment 1's tests stand in for: the refusal's body, and the cut's last delta.
  recorded: {
    refused: refused.reading.status === 200 ? undefined : refused.text,
    cut: cut?.text.split("\n").find((line) => line.includes('"type":"message_delta"')),
  },
  dollars,
};
await writeFile(output, `${reportOf(JSON.stringify(report, null, 2))}\n`);
log(`wrote ${output}`);
