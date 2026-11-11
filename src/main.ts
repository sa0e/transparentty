// Composition root: the one place where concrete adapters get wired to the core,
// and the only file that touches `process`.

import { parseArgs } from "node:util";
import { ConfigError, type Environment, loadConfig } from "./config/config.ts";
import { ApiError, NetworkError } from "./core/errors.ts";
import { AnthropicClient } from "./providers/anthropic/client.ts";
import {
  buildMessagesRequest,
  extractText,
  MalformedResponseError,
} from "./providers/anthropic/wire.ts";
import { formatThinking, formatUnrecognizedBlock, formatUsage } from "./ui/reply-notes.ts";
import { createWirePrinter } from "./ui/wire-printer.ts";

const USAGE = `Usage: bun run start [--wire] <prompt>

  --wire   print the raw HTTP request and response to stderr
`;

/** Exit codes: 0 success, 1 the request failed, 2 the invocation or configuration was wrong. */
const EXIT_FAILED = 1;
const EXIT_USAGE = 2;

/** A stopgap so a blocked connection cannot hang forever; replaced in Milestone 3. */
const REQUEST_TIMEOUT_MS = 120_000;

const stderr = (text: string): void => {
  process.stderr.write(text);
};

async function main(argv: string[], env: Environment): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { wire: { type: "boolean", default: false } },
    allowPositionals: true,
  });
  const prompt = positionals.join(" ").trim();
  if (prompt === "") {
    stderr(USAGE);
    return EXIT_USAGE;
  }

  const config = loadConfig(env);
  const client = new AnthropicClient({
    apiKey: config.apiKey,
    ...(config.baseUrl === undefined ? {} : { baseUrl: config.baseUrl }),
    ...(values.wire ? { observer: createWirePrinter(stderr) } : {}),
  });

  const request = buildMessagesRequest({
    model: config.model,
    maxTokens: config.maxTokens,
    thinkingDisplay: config.thinkingDisplay,
    prompt,
  });
  const response = await client.createMessage(request, AbortSignal.timeout(REQUEST_TIMEOUT_MS));

  // The answer alone goes to stdout so it can be piped. Everything else the
  // response carried is stated on stderr, so nothing passes unseen.
  for (const block of response.content) {
    if (block.type === "thinking") stderr(formatThinking(block.thinking));
    if (block.type === "unrecognized") stderr(formatUnrecognizedBlock(block.wireType));
  }
  process.stdout.write(`${extractText(response)}\n`);
  if (response.stop_reason !== "end_turn") {
    stderr(`[the model stopped with reason: ${response.stop_reason}]\n`);
  }
  stderr(formatUsage(response.usage));
  return 0;
}

/** Turns an expected failure into a one-line message; anything else is a bug and propagates. */
function report(error: unknown): number {
  if (error instanceof ConfigError) {
    stderr(`${error.message}\n`);
    return EXIT_USAGE;
  }
  if (
    error instanceof TypeError &&
    "code" in error &&
    String(error.code).startsWith("ERR_PARSE_ARGS")
  ) {
    stderr(`${error.message}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  if (error instanceof NetworkError) {
    const cause =
      error.cause instanceof Error ? ` (${error.cause.name}: ${error.cause.message})` : "";
    stderr(`${error.message}${cause}\n`);
    return EXIT_FAILED;
  }
  if (error instanceof ApiError || error instanceof MalformedResponseError) {
    stderr(`${error.message}\n`);
    return EXIT_FAILED;
  }
  throw error;
}

try {
  process.exitCode = await main(process.argv.slice(2), process.env);
} catch (error) {
  process.exitCode = report(error);
}
