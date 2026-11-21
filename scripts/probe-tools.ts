// The probe of tool calls (Milestone 5, increment 1, ADR-0023). It asks each
// provider what a call looks like as it streams, whether a call can be
// answered, and what is refused.
//
//   bun --env-file=<path to .env> scripts/probe-tools.ts anthropic <output-file>
//   bun --env-file=<path to .env> scripts/probe-tools.ts endpoint <output-file>
//
// `anthropic` makes real, billed calls: A1, and A2 to A7 when A1 asked for the
// tool. Point ANTHROPIC_BASE_URL at the offline stand-in for a dry run; its
// reply asks for no tool, so the dry run ends after A1.
//
// `endpoint` reads OPENAI_BASE_URL, OPENAI_MODEL and OPENAI_API_KEY, and sends
// only to a local host, where nothing is billed. It never prints the key.
//
// It writes bodies only, never a header, with signatures and the providers' ids
// replaced (`reportOf`), and keeps the streams that held calls as recordings
// in test/fixtures/.

import { writeFile } from "node:fs/promises";
import { anthropicOf, loadConfig } from "../src/config/config.ts";
import { withSettingsFile } from "../src/config/settings-file.ts";
import { ANTHROPIC_VERSION } from "../src/providers/anthropic/wire.ts";
import { isLocalHost, readChatOutcome, readModelIds } from "./probe-openai-plan.ts";
import { chunkRunsOf } from "./probe-openai-second-plan.ts";
import {
  anthropicBodyOf,
  anthropicFollowUps,
  anthropicRecordingOf,
  chatCallsOf,
  chatFollowUps,
  chatRecordingOf,
  FIRST_ANTHROPIC,
  FIRST_CHAT,
  readAnthropic,
  reportOf,
  type ToolProbe,
} from "./probe-tools-plan.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";
/** A local model may have to be loaded before its first byte. */
const TIMEOUT_MS = 300_000;
const FIXTURES = new URL("../test/fixtures/", import.meta.url);

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [part, outputPath] = process.argv.slice(2);
if ((part !== "anthropic" && part !== "endpoint") || outputPath === undefined) {
  log(
    "Usage: bun --env-file=<path to .env> scripts/probe-tools.ts anthropic|endpoint <output-file>",
  );
  process.exit(2);
}

/**
 * What one request did, as the results file keeps it. The probe's name is not
 * called `id`, which the report's renaming of the providers' ids would take.
 */
type Result = { probe: string; sends: string; asks: string; request: object; reading: object };
const results: Result[] = [];
const labelOf = ({ id, sends, asks }: ToolProbe) => ({ probe: id, sends, asks });

async function keep(path: string, text: string): Promise<void> {
  await writeFile(new URL(path, FIXTURES), text);
  log(`    kept as test/fixtures/${path}`);
}

async function anthropicPart(): Promise<object> {
  const loaded = loadConfig(await withSettingsFile(process.env));
  const { apiKey, baseUrl = DEFAULT_BASE_URL, model } = anthropicOf(loaded);
  const real = baseUrl === DEFAULT_BASE_URL;
  log(`sending to ${real ? "Anthropic" : "a stand-in"}, model ${model}`);

  async function send(probe: ToolProbe) {
    const request = anthropicBodyOf(probe, model);
    const response = await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await response.text();
    const reading = readAnthropic(response.status, body);
    const { content, ...rest } = reading;
    const kinds = content.map((block) => {
      const { type } = block;
      return String(type);
    });
    results.push({ ...labelOf(probe), request, reading: { ...rest, blocks: kinds, content } });
    log(
      `${probe.id} ${reading.status}: ${reading.error === undefined ? `${kinds.join(", ")}; stop ${reading.stopReason}` : JSON.stringify(reading.error)}` +
        `; ${reading.inputTokens ?? "?"} in, ${reading.outputTokens ?? "?"} out`,
    );
    return { reading, body };
  }

  const first = await send(FIRST_ANTHROPIC);
  if (first.reading.calls.length === 0) {
    log("A1 asked for no tool, so A2 to A7 were not sent.");
  } else {
    if (real)
      await keep("anthropic/stream-tool-calls-two-cities.sse", anthropicRecordingOf(first.body));
    for (const probe of anthropicFollowUps(first.reading)) {
      const sent = await send(probe);
      if (real && probe.id === "A2" && sent.reading.status === 200) {
        await keep("anthropic/stream-after-tool-results.sse", anthropicRecordingOf(sent.body));
      }
    }
  }
  const total = (
    pick: (reading: { inputTokens?: number; outputTokens?: number }) => number | undefined,
  ) => results.reduce((sum, { reading }) => sum + (pick(reading) ?? 0), 0);
  const tokens = { input: total((r) => r.inputTokens), output: total((r) => r.outputTokens) };
  log(`in all: ${tokens.input} input and ${tokens.output} output tokens`);
  return {
    provider: "anthropic",
    sentTo: real ? "Anthropic" : "a stand-in",
    model,
    version: ANTHROPIC_VERSION,
    tokens,
  };
}

async function endpointPart(): Promise<object> {
  const { OPENAI_BASE_URL: baseUrl, OPENAI_API_KEY: key, OPENAI_MODEL: named } = process.env;
  if (baseUrl === undefined || baseUrl.trim() === "") {
    log("OPENAI_BASE_URL must be set.");
    process.exit(2);
  }
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (!isLocalHost(new URL(base).hostname)) {
    log("The endpoint is not on a local host, so nothing is sent: it may be billed.");
    process.exit(2);
  }
  const headers = {
    "content-type": "application/json",
    ...(key === undefined || key.trim() === "" ? {} : { authorization: `Bearer ${key.trim()}` }),
  };
  const listed = await fetch(`${base}/models`, {
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const model = named?.trim() || readModelIds(await listed.text())[0];
  if (model === undefined) {
    log("OPENAI_MODEL is not set and the endpoint listed no model.");
    process.exit(2);
  }
  log(
    `sending to a local host, model ${model}, key ${"authorization" in headers ? "sent" : "not set"}`,
  );

  async function send(probe: ToolProbe) {
    const request = {
      model,
      stream: true,
      max_tokens: probe.maxTokens,
      ...probe.extra,
      messages: probe.messages,
    };
    const response = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await response.text();
    const outcome = readChatOutcome(response.status, body);
    const calls = response.status === 200 ? chatCallsOf(body) : [];
    const { runs } = response.status === 200 ? chunkRunsOf(body) : { runs: [] };
    const { texts, ...rest } = outcome;
    const reading = { ...rest, runs, calls, ...(texts === undefined ? {} : { texts }) };
    results.push({ ...labelOf(probe), request, reading });
    const shape = runs.map(({ shape, count }) => (count === 1 ? shape : `${shape} ×${count}`));
    log(
      `${probe.id} ${response.status}: ${outcome.error === undefined ? shape.join(", ") : JSON.stringify(outcome.error)}`,
    );
    return { calls, body, status: response.status };
  }

  const first = await send(FIRST_CHAT);
  if (first.status === 200 && first.calls.length > 0) {
    await keep("openai-compatible/stream-tool-calls-two-cities.sse", chatRecordingOf(first.body));
  }
  for (const probe of chatFollowUps(first.calls)) await send(probe);
  return { provider: "openai-compatible", sentTo: "a host on the local network", model };
}

const about = part === "anthropic" ? await anthropicPart() : await endpointPart();
await writeFile(outputPath, `${reportOf(JSON.stringify({ ...about, sent: results }, null, 2))}\n`);
log(`wrote ${outputPath}`);
