// Asks an OpenAI-compatible Chat Completions endpoint what a stream looks like
// there, which message shapes it accepts, and whether anything ties a reply to
// what came before it. A companion to `probe-edited-history.ts`.
//
//   bun --env-file=<path to .env> scripts/probe-openai-compatible.ts <output-file> [model]
//
// It reads OPENAI_BASE_URL and OPENAI_API_KEY from the environment. It first
// asks the endpoint for its models, which generates nothing, and prints the
// endpoint's host name and the models' names. It never prints the key.
//
// It then sends the probes, with real generation, only when it was given a
// model's name, or when the host is local (`isLocalHost`), where nothing is
// billed; it then uses the first model listed. For any other host it stops
// after the list.
//
// It writes request and response bodies only, never a header.

import { writeFile } from "node:fs/promises";
import {
  type CapField,
  type ChatMessage,
  type ChatOutcome,
  chatBodyOf,
  chatProbesOf,
  isLocalHost,
  PROBE_MAX_TOKENS,
  readChatOutcome,
  readModelIds,
  redactChat,
  TURN_MAX_TOKENS,
  turnOf,
} from "./probe-openai-plan.ts";
import { PROMPTS } from "./probe-plan.ts";

/** A local model may have to be loaded before its first byte. */
const TIMEOUT_MS = 300_000;

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [outputPath, named] = process.argv.slice(2);
const { OPENAI_BASE_URL: baseUrl, OPENAI_API_KEY: key } = process.env;
if (outputPath === undefined || baseUrl === undefined || baseUrl.trim() === "") {
  log(
    "Usage: bun --env-file=<path to .env> scripts/probe-openai-compatible.ts <output-file> [model]",
  );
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
  `endpoint host: ${hostname} (${local ? "local" : "not local"}), key ${"authorization" in headers ? "sent" : "not set"}`,
);

const listed = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
const models = readModelIds(await listed.text());
log(
  `GET /models -> ${listed.status}, ${models.length} model(s)${models.length === 0 ? "" : `:\n  ${models.join("\n  ")}`}`,
);

const model = named ?? (local ? models[0] : undefined);
if (model === undefined) {
  log(
    local
      ? "The endpoint listed no model, so there is nothing to probe. Give a model's name as the second argument."
      : "The host is not local, so nothing more is sent. Run again with a model's name to send the probes.",
  );
  process.exit(0);
}
// Named again so that the functions below see a model that is certainly there.
const chosen: string = model;
log(`probing with model: ${chosen}`);

let cap: CapField = "max_tokens";
const sent: Array<{
  id: string;
  sends: string;
  asks: string;
  request: unknown;
  outcome: ChatOutcome;
}> = [];

async function send(
  id: string,
  sends: string,
  asks: string,
  messages: readonly ChatMessage[],
  options: { maxTokens: number; model?: string; extra?: Readonly<Record<string, unknown>> },
): Promise<ChatOutcome> {
  const request = chatBodyOf(messages, { model: chosen, cap, ...options });
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const outcome = readChatOutcome(response.status, await response.text());
  sent.push({ id, sends, asks, request, outcome });

  const { content = "", ...others } = outcome.texts ?? {};
  const said =
    outcome.error !== undefined
      ? `error ${JSON.stringify(outcome.error).slice(0, 300)}`
      : `${outcome.chunks} chunks, [DONE] ${outcome.done ? "seen" : "not seen"}, finish ${outcome.finishReason}, text ${content.length} characters` +
        `${Object.entries(others)
          .map(([field, text]) => `, ${field} ${text.length} characters`)
          .join("")}` +
        `, usage ${outcome.usage === undefined ? "absent" : JSON.stringify(outcome.usage)}`;
  log(`${id.padStart(2)}: ${sends}\n     -> ${outcome.status}, ${said}`);
  return outcome;
}

const user = (content: string): ChatMessage => ({ role: "user", content });

let opening = await send(
  "S1",
  "the first prompt",
  "What does a stream look like here?",
  [user(PROMPTS.first)],
  { maxTokens: TURN_MAX_TOKENS },
);
if (opening.status !== 200 && JSON.stringify(opening.error).includes("max_tokens")) {
  cap = "max_completion_tokens";
  log(`the endpoint refused max_tokens; trying ${cap} once`);
  opening = await send(
    "S1",
    "the first prompt, capped by max_completion_tokens",
    "What does a stream look like here?",
    [user(PROMPTS.first)],
    { maxTokens: TURN_MAX_TOKENS },
  );
}
const first = turnOf(PROMPTS.first, opening);
if (opening.status !== 200 || first.text === "") {
  log(
    "The first reply was refused or held no text, so there is nothing to build the probes from. Nothing more is sent.",
  );
} else {
  const next = await send(
    "S2",
    "turn 1 as plain text, then the second prompt",
    "Does a second turn work?",
    [user(first.prompt), { role: "assistant", content: first.text }, user(PROMPTS.second)],
    { maxTokens: TURN_MAX_TOKENS },
  );
  const second = turnOf(PROMPTS.second, next);
  if (next.status !== 200 || second.text === "") {
    log("The second reply was refused or held no text. Nothing more is sent.");
  } else {
    for (const probe of chatProbesOf(first, second)) {
      await send(probe.id, probe.sends, probe.asks, probe.messages, {
        maxTokens: PROBE_MAX_TOKENS,
        ...(probe.model === undefined ? {} : { model: probe.model }),
        ...(probe.extra === undefined ? {} : { extra: probe.extra }),
      });
    }
  }
}

const report = { host: hostname, local, model: chosen, cap, modelsListed: models, sent };
await writeFile(outputPath, `${redactChat(JSON.stringify(report, null, 2))}\n`);
log(`wrote ${outputPath}`);
