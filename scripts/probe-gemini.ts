// A probe of Google's Gemini API, before the Gemini provider's ADR. It asks
// the Interactions API and generateContent the same tool round, and the
// questions named in `probe-gemini-plan.ts`, which builds and reads every
// request.
//
//   bun --env-file=<a file holding GEMINI_API_KEY> scripts/probe-gemini.ts <output-file> [model]
//
// Without a model's name it lists the models and sends nothing else: every
// other request is billed, or counts against the free tier. The key goes in
// the `x-goog-api-key` header, never in the address, and is never printed or
// written. GEMINI_BASE_URL points it at another address, a stand-in on
// loopback, say. It writes bodies only, never a header, with Google's ids
// taken out and each signature cut to its length, and two recordings into
// test/fixtures/gemini/ for the provider's tests.

import { mkdir, writeFile } from "node:fs/promises";
import {
  answeredGenerates,
  answeredInteractions,
  firstGenerate,
  firstInteraction,
  GEMINI_BASE_URL,
  type GeminiProbe,
  generateCallOf,
  interactionCallOf,
  levelInteraction,
  modelsOf,
  type Outcome,
  outcomeOf,
  partsOf,
  type Run,
  recordingOf,
  runsOf,
  stepsOf,
} from "./probe-gemini-plan.ts";

/** A reply that thinks hard may take a while before its first byte. */
const TIMEOUT_MS = 300_000;
const FIXTURES = new URL("../test/fixtures/gemini/", import.meta.url);

const { GEMINI_API_KEY: given = "", GEMINI_BASE_URL: other = "" } = process.env;
const key = given.trim();
/** Whatever is printed or written, with the key taken out should Google ever echo it. */
const masked = (text: string): string => (key === "" ? text : text.replaceAll(key, "<key>"));
const log = (text: string): void => {
  process.stderr.write(`${masked(text)}\n`);
};

const [outputPath, model] = process.argv.slice(2);
if (outputPath === undefined || key === "") {
  log("Usage: bun --env-file=<file> scripts/probe-gemini.ts <output-file> [model]");
  log(
    "GEMINI_API_KEY must be set. Without a model, the models are listed and nothing else is sent.",
  );
  process.exit(2);
}
const base = (other.trim() || GEMINI_BASE_URL).replace(/\/+$/, "");
const headers = { "content-type": "application/json", "x-goog-api-key": key };
log(`address: ${base === GEMINI_BASE_URL ? "Google's" : new URL(base).host}, key set`);

const listed = await fetch(`${base}/models?pageSize=1000`, {
  headers,
  signal: AbortSignal.timeout(TIMEOUT_MS),
});
const listing = await listed.text();
if (!listed.ok) {
  log(
    `The list of models failed, ${listed.status}: ${JSON.stringify(outcomeOf(listed.status, listing).error)}`,
  );
  process.exit(1);
}
const models = modelsOf(listing);
const generating = models
  .filter(
    ({ supportedGenerationMethods: ways }) =>
      Array.isArray(ways) && ways.includes("generateContent"),
  )
  .map(({ name }) => String(name));
log(`${models.length} model(s) listed, ${generating.length} that generate content`);
if (model === undefined) {
  log(generating.join("\n"));
  log(
    "Give a model's name to send anything: each request is billed, or counts against the free tier.",
  );
  process.exit(0);
}

/** What one request did, as the results file keeps it: named `probe`, since every `id` is taken out. */
type Result = {
  probe: string;
  sends: string;
  asks: string;
  path: string;
  request: object;
  status: number;
  runs?: Run[];
  outcome: Outcome;
  timing: { sent: number; firstByte: number; end: number };
};
const results: Result[] = [];
const started = performance.now();

/** Sends one request and reads its stream, noting when the first and the last byte came. */
async function send(probe: GeminiProbe): Promise<{ status: number; body: string }> {
  const sent = performance.now();
  const response = await fetch(`${base}${probe.path}`, {
    method: "POST",
    headers: { ...headers, accept: "text/event-stream" },
    body: JSON.stringify(probe.body),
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
  const { status } = response;
  const outcome = outcomeOf(status, body);
  const runs = status === 200 ? runsOf(body) : undefined;
  const { id, sends, asks, path } = probe;
  const timing = {
    sent: Math.round(sent - started),
    firstByte: Math.round(firstByte ?? end),
    end: Math.round(end),
  };
  results.push({
    probe: id,
    sends,
    asks,
    path,
    request: probe.body,
    status,
    ...(runs ? { runs } : {}),
    outcome,
    timing,
  });
  const shape = (runs ?? [])
    .map(({ shape, count }) => (count === 1 ? shape : `${shape} ×${count}`))
    .join(", ");
  log(
    `${id} ${status} in ${timing.end} ms (first byte ${timing.firstByte} ms)\n    ${shape || JSON.stringify(outcome.error)}`,
  );
  return { status, body };
}

/** Keeps a stream as a recording for the provider's tests. */
async function keep(name: string, body: string): Promise<void> {
  await mkdir(FIXTURES, { recursive: true });
  await writeFile(new URL(name, FIXTURES), masked(recordingOf(body)));
}

// I1–I3: a tool round with nothing stored, sent back whole, then under a changed first prompt.
const asked = await send(firstInteraction(model));
if (asked.status === 200) await keep("interactions-tool-call.sse", asked.body);
const steps = stepsOf(asked.body);
const call = interactionCallOf(steps);
if (call !== undefined)
  for (const probe of answeredInteractions(model, steps, call)) await send(probe);
else log("I1 asked for no tool, so I2 and I3 were not sent.");

// I4: a thinking level the model may not take.
await send(levelInteraction(model));

// G1–G3: the same round through generateContent, then without its signatures.
const generated = await send(firstGenerate(model));
if (generated.status === 200) await keep("generate-tool-call.sse", generated.body);
const parts = partsOf(generated.body);
const generatedCall = generateCallOf(parts);
if (generatedCall !== undefined) {
  for (const probe of answeredGenerates(model, parts, generatedCall)) await send(probe);
} else log("G1 asked for no tool, so G2 and G3 were not sent.");

const report = {
  model,
  listed: models.find(({ name }) => name === model) ?? null,
  modelsListed: models.length,
  generating,
  sent: results,
};
await writeFile(outputPath, `${masked(recordingOf(JSON.stringify(report, null, 2)))}\n`);
log(`wrote ${outputPath}, and the recordings in test/fixtures/gemini/`);
