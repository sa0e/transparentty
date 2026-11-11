/**
 * The local protocol, as a function from a request to a response: events out
 * on `GET /events`, commands in on `POST /commands`.
 *
 * This is a security boundary. A web page in the user's browser and any other
 * user of the machine can both open a connection to loopback, so every
 * request passes three checks on its headers before anything else is done,
 * and before a byte of its body is read. See ADR-0009.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import type { AgentEvent, RefusalReason } from "../core/agent-event.ts";
import { type CommandHandler, parseCommand } from "../core/command.ts";
import type { EventLog } from "../core/event-log.ts";

export type ProtocolHandlerOptions = {
  log: EventLog;
  /** The secret a client presents on every request, as `Authorization: Bearer <token>`. */
  token: string;
  /** The port the listener is bound to, which a request's `Host` header must name. */
  port: number;
  /** Takes a command that passed validation. Its result arrives as events. */
  submit: CommandHandler;
};

export type ProtocolHandler = (request: Request) => Promise<Response>;

/** The only address the server listens on. */
export const LOOPBACK = "127.0.0.1";

/** A hostile page can send refused requests without end; the log keeps this many of them. */
export const MAX_RECORDED_REFUSALS = 100;

const MAX_COMMAND_CHARS = 1_000_000;

export function createProtocolHandler(options: ProtocolHandlerOptions): ProtocolHandler {
  const { log, port, submit } = options;
  const hosts = [`${LOOPBACK}:${port}`, `localhost:${port}`];
  const expected = digest(`Bearer ${options.token}`);
  let recorded = 0;

  /** The first check the request fails, in the order host, origin, token. */
  function failedCheck(request: Request): RefusalReason | undefined {
    // A site that points its own name at 127.0.0.1 (DNS rebinding) still sends its own name here.
    if (!hosts.includes((request.headers.get("host") ?? "").toLowerCase())) return "host";
    // Browsers add Origin to every request a page makes to another site. No page is allowed yet.
    if (request.headers.has("origin")) return "origin";
    // Digests have equal length, and comparing them takes the same time wherever they differ.
    const presented = digest(request.headers.get("authorization") ?? "");
    return timingSafeEqual(presented, expected) ? undefined : "token";
  }

  /** Answers without saying which check failed; the reason goes to the log, for the user. */
  function refuse(reason: RefusalReason, request: Request): Response {
    if (recorded < MAX_RECORDED_REFUSALS) {
      recorded += 1;
      const origin = request.headers.get("origin");
      log.append({
        kind: "server_request_refused",
        reason,
        method: request.method,
        path: new URL(request.url).pathname.slice(0, 200),
        ...(origin === null ? {} : { origin: origin.slice(0, 200) }),
        ...(recorded === MAX_RECORDED_REFUSALS ? { last: true } : {}),
      });
    }
    return reason === "token"
      ? new Response(null, { status: 401, headers: { "www-authenticate": "Bearer" } })
      : new Response(null, { status: 403 });
  }

  return async (request) => {
    const failed = failedCheck(request);
    if (failed !== undefined) return refuse(failed, request);

    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/events") return streamEvents(log, request);
    if (request.method === "POST" && pathname === "/commands") {
      return receiveCommand(request, submit);
    }
    return problem(404, "Nothing is served at this path");
  };
}

function digest(text: string): Buffer {
  return createHash("sha256").update(text).digest();
}

/**
 * The log as server-sent events, one record per event: what is already in it
 * (after `Last-Event-ID`, when the client sends one), then every event as it
 * is appended, until the client goes away.
 */
function streamEvents(log: EventLog, request: Request): Response {
  const lastSeen = request.headers.get("last-event-id") ?? "0";
  if (!/^\d{1,15}$/.test(lastSeen)) return problem(400, "Last-Event-ID must be an event id");

  const encoder = new TextEncoder();
  let unsubscribe = (): void => {};
  const body = new ReadableStream<Uint8Array>({
    // Runs before the constructor returns, so nothing is appended between the two steps.
    start(controller) {
      // JSON never contains a raw line break, so one `data:` line always holds an event.
      const send = (event: AgentEvent): void =>
        controller.enqueue(encoder.encode(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`));
      for (const event of log.since(Number(lastSeen))) send(event);
      unsubscribe = log.subscribe(send);
    },
    cancel() {
      unsubscribe();
    },
  });
  return new Response(body, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
  });
}

async function receiveCommand(request: Request, submit: CommandHandler): Promise<Response> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return problem(415, "A command must be sent as application/json");
  }
  const text = await readText(request, MAX_COMMAND_CHARS);
  if (text === undefined) return problem(413, "The command is too large");

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return problem(400, "The command is not valid JSON");
  }
  const parsed = parseCommand(value);
  if (!parsed.ok) return problem(400, parsed.problem);

  const outcome = submit(parsed.command);
  return "accepted" in outcome
    ? json(202, { event: outcome.accepted })
    : problem(409, "A prompt is already being answered");
}

/** The request's body as text, or `undefined` once it is longer than `limit` characters. */
async function readText(request: Request, limit: number): Promise<string | undefined> {
  if (request.body === null) return "";
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of request.body) {
    text += decoder.decode(chunk, { stream: true });
    if (text.length > limit) return undefined;
  }
  return text + decoder.decode();
}

function json(status: number, value: unknown): Response {
  return new Response(`${JSON.stringify(value)}\n`, {
    status,
    headers: { "content-type": "application/json" },
  });
}

function problem(status: number, text: string): Response {
  return json(status, { problem: text });
}
