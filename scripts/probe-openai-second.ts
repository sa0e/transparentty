// The second probe of an OpenAI-compatible endpoint (Milestone 4, increment 1,
// ADR-0022). It keeps the order of each stream's chunks, and asks where a
// reply starts, whether the server counts earlier reasoning as input, what a
// tool call looks like, and whether two requests are answered together.
//
//   bun --env-file=<path to .env> scripts/probe-openai-second.ts <output-file> [model]
//
// It reads OPENAI_BASE_URL and OPENAI_API_KEY from the environment, and never
// prints the key. It sends anything only to a local host (`isLocalHost`), where
// nothing is billed, or when it was given a model's name. It writes bodies
// only, never a header, and two recordings for increment 4's tests into
// test/fixtures/openai-compatible/, with the endpoint's ids taken out.

import { writeFile } from "node:fs/promises";
import { isLocalHost, readChatOutcome, readModelIds, turnOf } from "./probe-openai-plan.ts";
import {
  type ChunkRun,
  COUNT_PROMPT,
  chunkRunsOf,
  overlapOf,
  reasoningCountProbes,
  recordingOf,
  type SecondProbe,
  SHORT_PROMPT,
  TIME_TOOL,
  type Timing,
  TOOL_PROMPT,
  toolAnswerProbe,
  toolCallOf,
  WITH_USAGE,
} from "./probe-openai-second-plan.ts";
import { PROMPTS } from "./probe-plan.ts";

/** A local model may have to be loaded before its first byte. */
const TIMEOUT_MS = 300_000;
/** A model that reasons spends its cap on reasoning first (the first probe). */
const TURN_MAX_TOKENS = 4000;
const FIXTURES = new URL("../test/fixtures/openai-compatible/", import.meta.url);

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [outputPath, named] = process.argv.slice(2);
const { OPENAI_BASE_URL: baseUrl, OPENAI_API_KEY: key } = process.env;
if (outputPath === undefined || baseUrl === undefined || baseUrl.trim() === "") {
  log("Usage: bun --env-file=<path to .env> scripts/probe-openai-second.ts <output-file> [model]");
  log("OPENAI_BASE_URL must be set. OPENAI_API_KEY is sent when it is set.");
  process.exit(2);
}
const base = baseUrl.trim().replace(/\/+$/, "");
const { hostname } = new URL(base);
const local = isLocalHost(hostname);
const headers = {
  "content-type": "application/json",
  ...(key === undefined || key.trim() === "" ? {} : { authorization: `Bearer ${key.trim()}` }),
};
log(
  `endpoint: ${local ? "a local host" : hostname}, key ${"authorization" in headers ? "sent" : "not set"}`,
);

const listed = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
const models = readModelIds(await listed.text());
const model = named ?? (local ? models[0] : undefined);
if (model === undefined) {
  log(
    local
      ? "The endpoint listed no model."
      : "The host is not local; give a model's name to send anything.",
  );
  process.exit(0);
}
const chosen: string = model;
log(`${models.length} model(s) listed; probing with ${chosen}`);

/** What one request did, as the results file keeps it. */
type Result = {
  id: string;
  sends: string;
  asks: string;
  request: object;
  status: number;
  runs?: ChunkRun[];
  done?: boolean;
  finishReason?: string;
  textLengths?: Record<string, number>;
  text?: string;
  usage?: unknown;
  error?: unknown;
  timing: Timing & { sent: number };
};

const started = performance.now();
const results: Result[] = [];

/** Sends one request and reads its stream, noting when the first and the last byte came. */
async function send(probe: SecondProbe): Promise<{ result: Result; body: string }> {
  const request = {
    model: chosen,
    stream: true,
    max_tokens: probe.maxTokens,
    ...probe.extra,
    messages: probe.messages,
  };
  const sent = performance.now();
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const decoder = new TextDecoder();
  let body = "";
  let firstByte: number | undefined;
  const reader = response.body?.getReader();
  for (;;) {
    const piece = await reader?.read();
    if (piece === undefined || piece.done) break;
    firstByte ??= performance.now() - sent;
    body += decoder.decode(piece.value, { stream: true });
  }
  body += decoder.decode();
  const end = performance.now() - sent;
  const timing = {
    sent: Math.round(sent - started),
    firstByte: Math.round(firstByte ?? end),
    end: Math.round(end),
  };

  const outcome = readChatOutcome(response.status, body);
  const { content } = outcome.texts ?? {};
  const { runs, done } =
    response.status === 200 ? chunkRunsOf(body) : { runs: undefined, done: undefined };
  const textLengths = Object.fromEntries(
    Object.entries(outcome.texts ?? {}).map(([field, text]) => [field, text.length]),
  );
  const result: Result = {
    id: probe.id,
    sends: probe.sends,
    asks: probe.asks,
    request,
    status: response.status,
    ...(runs === undefined ? {} : { runs, done }),
    ...(outcome.finishReason === undefined ? {} : { finishReason: outcome.finishReason }),
    textLengths,
    ...(content === undefined ? {} : { text: content }),
    ...(outcome.usage === undefined ? {} : { usage: outcome.usage }),
    ...(outcome.error === undefined ? {} : { error: outcome.error }),
    timing,
  };
  results.push(result);
  const shape = (runs ?? [])
    .map(({ shape, count }) => (count === 1 ? shape : `${shape} ×${count}`))
    .join(", ");
  log(
    `${probe.id.padEnd(3)} ${response.status} in ${timing.end} ms (first byte ${timing.firstByte} ms)` +
      `${outcome.usage === undefined ? "" : `, usage ${JSON.stringify(outcome.usage)}`}\n    ${shape || JSON.stringify(outcome.error)}`,
  );
  return { result, body };
}

const user = (content: string) => ({ role: "user", content });

// A: the raw chunks of one short reply, kept whole as a recording.
const short = await send({
  id: "A",
  sends: SHORT_PROMPT,
  asks: "Where does a reply start, and where do its parts change?",
  messages: [user(SHORT_PROMPT)],
  maxTokens: TURN_MAX_TOKENS,
  extra: WITH_USAGE,
});
if (short.result.status === 200) {
  await writeFile(new URL("stream-reasoning.sse", FIXTURES), recordingOf(short.body));
}

// S1, R1, R2: does the server count earlier reasoning as input?
const opening = await send({
  id: "S1",
  sends: PROMPTS.first,
  asks: "A first turn with reasoning, to send back",
  messages: [user(PROMPTS.first)],
  maxTokens: TURN_MAX_TOKENS,
  extra: WITH_USAGE,
});
const first = turnOf(PROMPTS.first, readChatOutcome(opening.result.status, opening.body));
if (first.text !== "") for (const probe of reasoningCountProbes(first)) await send(probe);
else log("The first turn held no text, so the reasoning counts were not asked.");

// T1, T2: a tool call, and its answer.
const asked = await send({
  id: "T1",
  sends: TOOL_PROMPT,
  asks: "What does a tool call look like in the stream?",
  messages: [user(TOOL_PROMPT)],
  maxTokens: TURN_MAX_TOKENS,
  extra: { ...WITH_USAGE, tools: [TIME_TOOL] },
});
const call = toolCallOf(asked.body);
if (asked.result.status === 200) {
  await writeFile(new URL("stream-tool-call.sse", FIXTURES), recordingOf(asked.body));
}
if (call !== undefined) await send(toolAnswerProbe(call));
else log("The model asked for no tool, so its answer was not tried.");

// C1, C2: two requests sent at the same moment.
const both = await Promise.all(
  ["C1", "C2"].map((id) =>
    send({
      id,
      sends: COUNT_PROMPT,
      asks: "Are two requests answered together, or one after the other?",
      messages: [user(COUNT_PROMPT)],
      maxTokens: 300,
      extra: WITH_USAGE,
    }),
  ),
);
const [c1, c2] = both.map(({ result }) => result.timing);
const together = c1 === undefined || c2 === undefined ? "not measured" : overlapOf(c1, c2);
log(`C1 and C2 were written ${together}`);

const report = {
  host: local ? "a host on the local network (192.168.1.0/24)" : "not local",
  model: chosen,
  modelsListed: models.length,
  toolCall: call === undefined ? null : { name: call.name, arguments: call.arguments },
  twoAtOnce: together,
  sent: results,
};
await writeFile(outputPath, `${recordingOf(JSON.stringify(report, null, 2))}\n`);
log(`wrote ${outputPath}, and the recordings in test/fixtures/openai-compatible/`);
