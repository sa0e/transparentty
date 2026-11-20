// A2's live check (ADR-0044, increment 6): the scratch folder the run works in, sized to the
// window the owner's server loaded the model with, and the summary of the session it leaves.
// The run itself is the program, in the terminal, on the local endpoint alone:
//
//   bun --env-file=<path to .env> scripts/relief-live.ts setup <folder>
//   (cd <folder>/project && ANTHROPIC_API_KEY= OPENAI_MODEL=<model> \
//     TRANSPARENTTY_PROMPTS_DIR=<folder>/prompts TRANSPARENTTY_SESSIONS_DIR=<folder>/sessions \
//     bun --env-file=<path to .env> <checkout>/src/main.ts "<the prompt `setup` prints>")
//   RELIEF_FOLDER=<folder> bun scripts/relief-live.ts summary <session file> <files> <output file>
//
// `setup` asks only a server on the local network (`isLocalHost`): its list of models, loading
// the model with one short request when the list gives it no window, and one more request to
// count what a file costs. It prints the window, the count and the prompt, never the address.
// `summary` writes the run's counts, its reliefs and their summaries, the answer, and the checks;
// the folder's path and the providers' ids are taken out.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentEvent } from "../src/core/agent-event.ts";
import { isLocalHost } from "./probe-openai-plan.ts";
import { reportOf } from "./probe-tools-plan.ts";
import {
  checksOf,
  fileName,
  filesFor,
  fileText,
  promptFor,
  summaryOf,
} from "./relief-live-plan.ts";

const TIMEOUT_MS = 300_000;

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

/** The server's endpoint and the model, from the environment, on the local network only. */
function endpoint(): { root: string; model: string; headers: Record<string, string> } {
  const { OPENAI_BASE_URL: base, OPENAI_MODEL: model, OPENAI_API_KEY: key } = process.env;
  if (base === undefined || base === "" || model === undefined || model === "") {
    log("The OpenAI-compatible endpoint is not set up.");
    process.exit(2);
  }
  if (!isLocalHost(new URL(base).hostname)) {
    log("The endpoint is not on the local network; nothing sent.");
    process.exit(2);
  }
  const headers = {
    "content-type": "application/json",
    ...(key ? { authorization: `Bearer ${key}` } : {}),
  };
  return { root: base.replace(/\/$/, ""), model, headers };
}

/** The window the server's list gives the model now, if it gives one. */
async function windowOf(root: string, model: string, headers: Record<string, string>) {
  const response = await fetch(`${root}/models`, {
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const { data = [] } = (await response.json()) as {
    data?: { id?: string; context_length?: unknown }[];
  };
  const listed = data.find(({ id }) => id === model)?.context_length;
  return typeof listed === "number" ? listed : undefined;
}

/** What the server counted for a prompt of the text alone, asking for one token back. */
async function promptTokens(
  root: string,
  model: string,
  headers: Record<string, string>,
  text: string,
) {
  const response = await fetch(`${root}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: text }] }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const { usage } = (await response.json()) as { usage?: { prompt_tokens?: unknown } };
  return typeof usage?.prompt_tokens === "number" ? usage.prompt_tokens : undefined;
}

const [mode, first, second, third] = process.argv.slice(2);
if (mode === "setup" && first !== undefined) {
  const { root, model, headers } = endpoint();
  let window = await windowOf(root, model, headers);
  if (window === undefined) {
    log("the list gives the model no window, so it is loaded with one short request");
    await promptTokens(root, model, headers, "Say OK.");
    window = await windowOf(root, model, headers);
  }
  if (window === undefined) {
    log("the list still gives the model no window; nothing written");
    process.exit(1);
  }
  const bare = (await promptTokens(root, model, headers, "x")) ?? 0;
  const counted = await promptTokens(root, model, headers, fileText(1));
  if (counted === undefined) {
    log("the server counted no tokens for a file; nothing written");
    process.exit(1);
  }
  // A file as the read tool gives it carries a number on every line too, a little more than its text.
  const fileTokens = Math.ceil((counted - bare) * 1.1);
  const files = filesFor(window, fileTokens);
  for (const folder of ["project", "prompts", "sessions"])
    mkdirSync(join(first, folder), { recursive: true });
  for (let n = 1; n <= files; n += 1)
    writeFileSync(join(first, "project", fileName(n)), fileText(n));
  log(`${model}: a window of ${window}; a file about ${fileTokens} tokens; ${files} files written`);
  process.stdout.write(`${promptFor(files)}\n`);
} else if (
  mode === "summary" &&
  first !== undefined &&
  second !== undefined &&
  third !== undefined
) {
  const events = readFileSync(first, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as AgentEvent);
  const run = summaryOf(events, Number(second));
  const { reliefs, ...counts } = run;
  log(JSON.stringify({ ...counts, answer: run.answer.slice(0, 300) }));
  for (const relief of reliefs) {
    log(
      `relief (${relief.reason}): about ${relief.held} of ${relief.window}, ceiling ${relief.ceiling}; ${relief.applied ? `applied, ${relief.keysKept} of ${relief.readBefore} keys kept` : `not applied: ${relief.why}`}`,
    );
  }
  const checks = checksOf(run);
  for (const { expects, held } of checks) log(`${held ? "as hoped" : "DIFFERS"}: ${expects}`);
  // The folder's path, which the system prompt names, is taken out wherever a text repeats it.
  const { RELIEF_FOLDER: folder } = process.env;
  const masked = (text: string) =>
    folder === undefined || folder === "" ? text : text.split(folder).join("<folder>");
  writeFileSync(third, `${reportOf(masked(JSON.stringify({ ...run, checks }, null, 2)))}\n`);
  log(`wrote ${third}`);
} else {
  log("Usage: relief-live.ts setup <folder> | summary <session file> <files> <output file>");
  process.exit(2);
}
