// Milestone 12's live comparison (ADR-0040, increment 3): the same requests
// through both Anthropic adapters, the hand-written client and the official
// SDK. What each sent and received and the events each produced are compared,
// then each one's bytes are replayed offline through the other's parser.
//
//   bun --env-file=<path to .env> scripts/sdk-compare.ts <output-file>
//
// Six real, billed requests (each of `CASES` through both adapters) and four
// free ones: each adapter's model list, and each one's request for a model
// that does not exist. A request is built as a new agent's first prompt (the
// stock system prompt, every tool, cache markers, high effort); nothing runs a
// tool. It writes no key and no response header's value; signatures and the
// provider's ids are taken out (`writtenOf`).
//
// Set ANTHROPIC_BASE_URL to send everything to a stand-in instead.

import { writeFile } from "node:fs/promises";
import { anthropicOf, loadConfig } from "../src/config/config.ts";
import type { ModelRequest, Provider } from "../src/core/provider.ts";
import type { StreamEvent } from "../src/core/stream-event.ts";
import { dateText, fillPlaceholders, STOCK_TEMPLATE } from "../src/core/system-prompt.ts";
import { offersOf } from "../src/core/tool.ts";
import type { UsageUpdate } from "../src/core/usage.ts";
import { AnthropicClient } from "../src/providers/anthropic/client.ts";
import { AnthropicProvider } from "../src/providers/anthropic/provider.ts";
import { AnthropicSdkProvider } from "../src/providers/anthropic-sdk/provider.ts";
import type { FetchLike } from "../src/providers/sse-stream.ts";
import { openFolder } from "../src/tools/folder.ts";
import { createTools } from "../src/tools/tools.ts";
import {
  CASES,
  centsOf,
  compareEvents,
  compareHeaders,
  type EventComparison,
  type Exchange,
  errorFactsOf,
  NO_SUCH_MODEL,
  recorder,
  replayOf,
  requestOf,
  shapeOf,
  writtenOf,
} from "./sdk-compare-plan.ts";

const TIMEOUT_MS = 120_000;
const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [outputPath] = process.argv.slice(2);
if (outputPath === undefined) {
  log("Usage: bun --env-file=<path to .env> scripts/sdk-compare.ts <output-file>");
  process.exit(2);
}
const output: string = outputPath;

const loaded = loadConfig(process.env);
const { apiKey, baseUrl, model, thinkingDisplay } = anthropicOf(loaded);
const settings = { thinking: thinkingDisplay };
const where = baseUrl === undefined ? {} : { baseUrl };
type Side = "ours" | "sdk";
/** Each adapter, sending for real, or answering from a replay. */
const adapterOf: Record<Side, (fetch?: FetchLike) => Provider> = {
  ours: (fetch) =>
    new AnthropicProvider(
      new AnthropicClient({ apiKey, ...where, ...(fetch && { fetch }) }),
      settings,
    ),
  sdk: (fetch) => new AnthropicSdkProvider({ apiKey, ...where, ...(fetch && { fetch }) }, settings),
};
const folder = await openFolder(process.cwd());
// The tools a new agent is offered; an agent's memory tool is not (ADR-0030, decision 8).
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
const system = [
  fillPlaceholders(STOCK_TEMPLATE, {
    folder: "/home/user/project",
    date: dateText(Date.now()),
    platform: "linux",
  }),
];
const base = { model, system, tools };
log(`sending to ${baseUrl ?? "Anthropic"}, model ${model}, offering ${tools.length} tools`);

type Call = { events: StreamEvent[]; error?: unknown; exchange?: Exchange };

/** One call through one adapter, live or replayed, with what its observer saw. */
async function call(provider: Provider, request: ModelRequest): Promise<Call> {
  const { observer, exchanges } = recorder(() => performance.now());
  const events: StreamEvent[] = [];
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    for await (const event of provider.stream(request, { observer, signal })) events.push(event);
    return { events, ...(exchanges[0] && { exchange: exchanges[0] }) };
  } catch (error) {
    return { events, error, ...(exchanges[0] && { exchange: exchanges[0] }) };
  }
}

/** One side's live call as written down: what came back, never a response header's value. */
function sideOf({ events, error, exchange }: Call) {
  const chunks = exchange?.chunks ?? [];
  return {
    status: exchange?.response?.status,
    responseHeaderNames: Object.keys(exchange?.response?.headers ?? {}).sort(),
    chunks: chunks.length,
    characters: chunks.join("").length,
    end: exchange?.end,
    firstChunkMs: Math.round(exchange?.firstChunkMs ?? Number.NaN),
    endMs: Math.round(exchange?.endMs ?? Number.NaN),
    shape: shapeOf(events),
    ...(error === undefined ? {} : { error: errorFactsOf(error) }),
    events,
  };
}

/** Replays one side's bytes through the other side's parser: the same events, or the same error. */
type Replay = {
  readonly replayed: boolean;
  readonly events?: EventComparison;
  readonly sameError?: boolean;
  readonly error?: Record<string, unknown>;
};

async function replayed(original: Call, through: Side, request: ModelRequest): Promise<Replay> {
  if (original.exchange === undefined) return { replayed: false };
  const again = await call(adapterOf[through](replayOf(original.exchange)), request);
  const [was, now] = [original.error, again.error].map((e) =>
    e === undefined ? undefined : errorFactsOf(e),
  );
  return {
    replayed: true,
    events: compareEvents(original.events, again.events),
    sameError: JSON.stringify(was) === JSON.stringify(now),
    ...(now === undefined ? {} : { error: now }),
  };
}

/** Both adapters on one request, then each one's bytes through the other. */
async function compare(request: ModelRequest) {
  const ours = await call(adapterOf.ours(), request);
  const sdk = await call(adapterOf.sdk(), request);
  const [a, b] = [ours.exchange?.request, sdk.exchange?.request];
  const usage = [ours, sdk].map(({ events }) => shapeOf(events).usage);
  return {
    usage,
    written: {
      bodiesIdentical: a !== undefined && a.body === b?.body,
      bodyCharacters: [a?.body.length, b?.body.length],
      urls: [a?.url, b?.url],
      requestHeaders: compareHeaders(a?.headers ?? {}, b?.headers ?? {}),
      ours: sideOf(ours),
      sdk: sideOf(sdk),
      oursThroughSdk: await replayed(ours, "sdk", request),
      sdkThroughOurs: await replayed(sdk, "ours", request),
    },
  };
}

const billed: UsageUpdate[] = [];
const cases = [];
for (const { name, prompt, maxTokens } of CASES) {
  const { usage, written } = await compare(requestOf(prompt, maxTokens, base));
  billed.push(...usage);
  cases.push({ case: name, prompt, maxTokens, ...written });
  const same = (r: Replay) =>
    r.events?.same === true && r.sameError === true ? "same" : "DIFFERS";
  log(
    `${name}: bodies ${written.bodiesIdentical ? "identical" : "DIFFER"}; ours ${written.ours.shape.blocks.join("+")} (${written.ours.shape.stop}), sdk ${written.sdk.shape.blocks.join("+")} (${written.sdk.shape.stop}); replays ${same(written.oursThroughSdk)} and ${same(written.sdkThroughOurs)}`,
  );
}

// The free extras: a request for a model no list holds, and each adapter's model list.
const { written: noSuchModel } = await compare(
  requestOf("Say hi.", 16, { ...base, model: NO_SUCH_MODEL }),
);
log(
  `no such model: ${JSON.stringify(noSuchModel.ours.error)} / ${JSON.stringify(noSuchModel.sdk.error)}`,
);
const listOf = async (side: Side) => {
  const { observer, exchanges } = recorder(() => performance.now());
  const models = (await adapterOf[side]().listModels?.({ observer })) ?? [];
  return { models, headers: exchanges[0]?.request.headers ?? {} };
};
const [ourList, sdkList] = [await listOf("ours"), await listOf("sdk")];
const modelLists = {
  counts: [ourList.models.length, sdkList.models.length],
  same: compareEvents(ourList.models, sdkList.models),
  requestHeaders: compareHeaders(ourList.headers, sdkList.headers),
};
log(
  `model lists: ${modelLists.counts.join(" and ")} models, ${modelLists.same.same ? "the same" : "DIFFERENT"}`,
);

const total = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
for (const usage of billed) {
  for (const count of Object.keys(total) as (keyof typeof total)[])
    total[count] += usage[count] ?? 0;
}
const cents = Math.round(centsOf(total) * 10) / 10;
log(`${billed.length} billed requests: ${JSON.stringify(total)}, about ${cents} cents`);
await writeFile(
  output,
  writtenOf({
    ranAt: new Date().toISOString(),
    model,
    tools: tools.length,
    billedRequests: billed.length,
    freeRequests: 4,
    usage: total,
    cents,
    cases,
    noSuchModel,
    modelLists,
  }),
);
log(`written to ${output}`);
