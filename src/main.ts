// Composition root: the one place where concrete adapters get wired to the core,
// and the only file that touches `process`.

import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ConfigError, type Environment, loadConfig } from "./config/config.ts";
import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "./core/accumulator.ts";
import { describeError, type PromptSource, replyCompleted } from "./core/agent-event.ts";
import type { CommandOutcome } from "./core/command.ts";
import { ApiError, NetworkError, StreamProtocolError } from "./core/errors.ts";
import { createEventLog } from "./core/event-log.ts";
import { createWireRecorder } from "./core/wire-recorder.ts";
import { AnthropicClient } from "./providers/anthropic/client.ts";
import { outlineMessagesRequest } from "./providers/anthropic/outline.ts";
import { buildMessagesRequest, MalformedResponseError } from "./providers/anthropic/wire.ts";
import { LOOPBACK } from "./server/handler.ts";
import { startProtocolServer } from "./server/listener.ts";
import { loadPages } from "./server/pages.ts";
import { formatOpenAddress } from "./ui/server-notes.ts";
import { createTerminalView } from "./ui/terminal-view.ts";

const USAGE = `Usage: bun run start [--wire] <prompt>
       bun run start [--wire] --serve [<prompt>]

  --wire   print the raw HTTP request and response to stderr as they happen;
           the reply is then shown once the response has ended
  --serve  also listen on a loopback port and serve the graphical interface
           there. The address to open is printed to stderr. Runs until
           interrupted
`;

/** Exit codes: 0 success, 1 the request failed, 2 the invocation or configuration was wrong. */
const EXIT_FAILED = 1;
const EXIT_USAGE = 2;

/** Where `bun run gui:build` puts the graphical interface's files. */
const GUI_DIRECTORY = fileURLToPath(new URL("../gui/dist/", import.meta.url));

/** A stopgap so a blocked connection cannot hang forever. It bounds the whole stream; replaced in Milestone 3. */
const REQUEST_TIMEOUT_MS = 120_000;

const stdout = (text: string): void => {
  process.stdout.write(text);
};
const stderr = (text: string): void => {
  process.stderr.write(text);
};

async function main(argv: string[], env: Environment): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      wire: { type: "boolean", default: false },
      serve: { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  const prompt = positionals.join(" ").trim();
  if (prompt === "" && !values.serve) {
    stderr(USAGE);
    return EXIT_USAGE;
  }

  const config = loadConfig(env);
  // Everything that happens during the call is appended to the log, and the
  // terminal prints from the log alone. The answer goes to stdout so it can be
  // piped; everything else goes to stderr. `--wire` changes what is printed,
  // not what is recorded.
  const log = createEventLog(Date.now);
  log.subscribe(createTerminalView({ answer: stdout, notes: stderr, showWire: values.wire }));
  const client = new AnthropicClient({
    apiKey: config.apiKey,
    ...(config.baseUrl === undefined ? {} : { baseUrl: config.baseUrl }),
    observer: createWireRecorder(log, outlineMessagesRequest),
  });

  /** Sends one prompt and records everything about the call. Resolves to whether a whole reply arrived. */
  async function answer(text: string): Promise<boolean> {
    const request = buildMessagesRequest({
      model: config.model,
      maxTokens: config.maxTokens,
      thinkingDisplay: config.thinkingDisplay,
      prompt: text,
    });
    try {
      let draft = EMPTY_DRAFT;
      const events = client.streamMessage(request, AbortSignal.timeout(REQUEST_TIMEOUT_MS));
      for await (const event of events) {
        // Recorded before it is folded, so an event that breaks the fold is still on the record.
        log.append({ kind: "reply", event });
        draft = applyStreamEvent(draft, event);
      }
      log.append(replyCompleted(completeReply(draft)));
      return true;
    } catch (error) {
      log.append({ kind: "reply_failed", error: describeError(error) });
      if (isCallFailure(error)) return false;
      throw error; // a bug, or the stopgap timeout: let it be seen in full
    }
  }

  if (!values.serve) {
    log.append({ kind: "prompt_submitted", text: prompt, source: "command_line" });
    return (await answer(prompt)) ? 0 : EXIT_FAILED;
  }

  // One prompt at a time: there is no conversation yet for a second one to wait in.
  let busy = false;
  function take(text: string, source: PromptSource): CommandOutcome {
    if (busy) return { refused: "busy" };
    busy = true;
    const { id } = log.append({ kind: "prompt_submitted", text, source });
    // Not awaited: the reply arrives as events. An unexpected failure still ends the program.
    void answer(text).finally(() => {
      busy = false;
    });
    return { accepted: id };
  }

  // A token made here exists only in this process and on the user's terminal. No token is ever appended to the log.
  const token = config.serverToken ?? randomBytes(32).toString("base64url");
  const pages = await loadPages(GUI_DIRECTORY);
  const server = await startProtocolServer(
    {
      log,
      token,
      submit: (command) => take(command.text, "client"),
      ...(pages === undefined ? {} : { pages }),
    },
    config.serverPort,
  ).catch((error: unknown) => {
    if (!(error instanceof Error && "code" in error && error.code === "EADDRINUSE")) throw error;
    throw new ConfigError(
      `Port ${config.serverPort} on ${LOOPBACK} is already in use. Stop the program that holds it, or change TRANSPARENTTY_SERVER_PORT.`,
    );
  });
  stderr(
    formatOpenAddress(LOOPBACK, server.port, config.serverToken === undefined ? token : undefined),
  );
  if (prompt !== "") take(prompt, "command_line");
  return new Promise<never>(() => {}); // the listener keeps the process alive until it is interrupted
}

/** A failure of the call that is expected to happen sometimes, and that the log has already shown. */
function isCallFailure(error: unknown): boolean {
  return (
    error instanceof NetworkError ||
    error instanceof ApiError ||
    error instanceof MalformedResponseError ||
    error instanceof StreamProtocolError
  );
}

/** Turns a wrong invocation or configuration into a message; anything else is a bug and propagates. */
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
  throw error;
}

try {
  process.exitCode = await main(process.argv.slice(2), process.env);
} catch (error) {
  process.exitCode = report(error);
}
