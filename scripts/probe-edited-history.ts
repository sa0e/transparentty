// Asks the Anthropic Messages API what it does with a conversation that was
// edited after the fact, and writes down the answers (ADR-0018).
//
//   bun --env-file=<path to .env> scripts/probe-edited-history.ts <output-file>
//
// This makes real, billed API calls: two that build a conversation with a
// thinking block in each reply, and eleven short probes of it. It stops after
// the first two if either reply came back without a thinking block.
//
// It writes request and response bodies only. No header is written: request
// headers carry the key and response headers carry account identifiers.
// Thinking signatures are replaced by their length, and the provider's ids for
// messages and requests by placeholders.
//
// Set ANTHROPIC_BASE_URL to send everything to a stand-in instead.

import { writeFile } from "node:fs/promises";
import { anthropicOf, loadConfig } from "../src/config/config.ts";
import { withSettingsFile } from "../src/config/settings-file.ts";
import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "../src/core/accumulator.ts";
import type { ModelMessage } from "../src/core/provider.ts";
import { AnthropicSdkProvider } from "../src/providers/anthropic/provider.ts";
import { ANTHROPIC_VERSION } from "../src/providers/anthropic/wire.ts";
import {
  type Outcome,
  PROMPTS,
  probesOf,
  readOutcome,
  redact,
  requestOf,
  type Turn,
} from "./probe-plan.ts";

const DEFAULT_BASE_URL = "https://api.anthropic.com";
const TIMEOUT_MS = 120_000;

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [outputPath] = process.argv.slice(2);
if (outputPath === undefined) {
  log("Usage: bun --env-file=<path to .env> scripts/probe-edited-history.ts <output-file>");
  process.exit(2);
}

const loaded = loadConfig(await withSettingsFile(process.env));
// These scripts only ever talk to Anthropic.
const config = { ...anthropicOf(loaded), maxTokens: loaded.maxTokens };
const baseUrl = config.baseUrl ?? DEFAULT_BASE_URL;
const anthropic = new AnthropicSdkProvider(
  { apiKey: config.apiKey, baseUrl },
  { thinking: "summarized" },
);
log(`sending to ${baseUrl}, model ${config.model}`);

/** A turn, the reply as the harness holds it, and what the provider counted for the call. */
type Answered = Turn & {
  readonly reply: ModelMessage;
  readonly tokens: { readonly input: number; readonly output: number };
};

/**
 * Asks for a real reply to a conversation, through the client the harness
 * uses, so the turn is built exactly as the harness would build it.
 */
async function answer(messages: ModelMessage[], prompt: string): Promise<Answered> {
  const asked: ModelMessage[] = [
    ...messages,
    { role: "user", blocks: [{ type: "text", text: prompt }] },
  ];
  const request = { model: config.model, maxTokens: config.maxTokens, messages: asked };
  let draft = EMPTY_DRAFT;
  for await (const event of anthropic.stream(request, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })) {
    draft = applyStreamEvent(draft, event);
  }
  const { blocks, usage } = completeReply(draft);
  const thinking = blocks.find((block) => block.type === "thinking");
  const words = blocks.find((block) => block.type === "text");
  const { signature } = (thinking?.providerMetadata ?? {}) as { signature?: unknown };
  if (thinking === undefined || typeof signature !== "string" || words === undefined) {
    log(
      `The reply to "${prompt}" has no signed thinking block or no text. Its blocks: ${blocks.map((block) => block.type).join(", ") || "none"}.`,
    );
    log("The probes need a thinking block in both replies, so nothing more is sent.");
    process.exit(1);
  }
  return {
    prompt,
    thinking: { type: "thinking", thinking: thinking.text, signature },
    text: words.text,
    tokens: { input: usage.inputTokens ?? 0, output: usage.outputTokens ?? 0 },
    reply: {
      role: "assistant",
      blocks: [
        { type: "thinking", text: thinking.text, providerMetadata: thinking.providerMetadata },
        { type: "text", text: words.text },
      ],
    },
  };
}

const first = await answer([], PROMPTS.first);
log(
  `turn 1 answered: thinking ${first.thinking.thinking.length} characters, signature ${first.thinking.signature.length}, ${first.tokens.input} input and ${first.tokens.output} output tokens`,
);
const second = await answer(
  [{ role: "user", blocks: [{ type: "text", text: first.prompt }] }, first.reply],
  PROMPTS.second,
);
log(
  `turn 2 answered: thinking ${second.thinking.thinking.length} characters, signature ${second.thinking.signature.length}, ${second.tokens.input} input and ${second.tokens.output} output tokens`,
);

const results: Array<{
  id: string;
  sends: string;
  asks: string;
  check: string;
  request: unknown;
  outcome: Outcome;
}> = [];
for (const probe of probesOf(first, second)) {
  const { headers, body } = requestOf(probe, config.model);
  const response = await fetch(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": config.apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      ...headers,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const outcome = readOutcome(response.status, await response.text());
  results.push({
    id: probe.id,
    sends: probe.sends,
    asks: probe.asks,
    check: probe.check,
    request: body,
    outcome,
  });

  const said =
    outcome.error !== undefined
      ? `${outcome.error.type}: ${outcome.error.message}`
      : outcome.transformations === undefined
        ? `stop ${outcome.stopReason}, no list`
        : `stop ${outcome.stopReason}, list in ${outcome.transformations.in}: ${JSON.stringify(outcome.transformations.entries)}`;
  log(
    `probe ${probe.id.padStart(2)} (${probe.check}): ${probe.sends}\n         -> ${outcome.status}, ${said}`,
  );
}

const total = (pick: (outcome: Outcome) => number | undefined): number =>
  results.reduce((sum, { outcome }) => sum + (pick(outcome) ?? 0), 0);
const input = first.tokens.input + second.tokens.input + total((outcome) => outcome.inputTokens);
const output =
  first.tokens.output + second.tokens.output + total((outcome) => outcome.outputTokens);
log(`in all: ${input} input and ${output} output tokens, the two turns included`);

const report = {
  model: config.model,
  version: ANTHROPIC_VERSION,
  turns: [first, second].map(({ prompt, thinking, text, tokens }) => ({
    prompt,
    thinking,
    text,
    tokens,
  })),
  results,
};
await writeFile(outputPath, `${redact(JSON.stringify(report, null, 2))}\n`);
log(`wrote ${outputPath}`);
