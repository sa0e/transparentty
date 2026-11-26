/**
 * The local protocol, as a function from a request to a response: events out
 * on `GET /events`, commands in on `POST /commands`, and the graphical
 * interface's own pages on any other `GET`.
 *
 * This is a security boundary. A web page in the user's browser and any other
 * user of the machine can both open a connection to loopback, so every
 * request passes checks on its headers before anything else is done, and
 * before a byte of its body is read. See ADR-0009 and ADR-0010.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import type { RefusalReason } from "../core/agent-event.ts";
import { type CommandHandler, parseCommand, type Refusal } from "../core/command.ts";
import type { EventLog } from "../core/event-log.ts";
import type { SessionSummary } from "../core/session.ts";
import type { SettingsListing } from "../core/settings.ts";
import type { ListedAgent, ListedPrompt } from "../core/system-prompt.ts";
import type { Pages } from "./pages.ts";

export type ProtocolHandlerOptions = {
  /**
   * The event log, or a function that gives the one open now, asked when
   * each request arrives: a client's stream keeps reading the log it began
   * on, even after the program opens another session (ADR-0028).
   */
  log: EventLog | (() => EventLog);
  /** The secret a client presents on every request, as `Authorization: Bearer <token>`. */
  token: string;
  /** The port the listener is bound to, which a request's `Host` header must name. */
  port: number;
  /** Takes a command that passed validation. Its result arrives as events. */
  submit: CommandHandler;
  /** The graphical interface's built files by path, or `undefined` when it has not been built. */
  pages?: Pages;
  /**
   * The session open now (ADR-0027, ADR-0028), asked at each request since it
   * can change while the program runs. With it, every event's id on the
   * stream names it, and a client whose `Last-Event-ID` names another starts
   * from the first event.
   */
  session?: () => string;
  /** This folder's saved sessions, for `GET /sessions`. Without it, nothing is served there. */
  sessions?: () => readonly SessionSummary[];
  /** The project's closed sessions, for `GET /sessions/closed`. Without it, nothing is served there. */
  closedSessions?: () => readonly SessionSummary[];
  /** The project's prompts and the user's, for `GET /prompts` (ADR-0030). Without it, nothing is served there. */
  prompts?: () => readonly ListedPrompt[];
  /** The project's agents and the user's, each with its problems, for `GET /agents` (ADR-0030). */
  agents?: () => readonly ListedAgent[];
  /** Every setting, a secret only as set or not, for `GET /settings` (ADR-0049). Without it, nothing is served there. */
  settings?: () => SettingsListing;
  /**
   * Tries proposed rules against this folder's saved sessions, for
   * `POST /rules/try` (ADR-0027, decision 4): the body's value in, what was
   * tried or the problems with the rules out. It records nothing, since it
   * changes nothing. Without it, nothing is served there.
   */
  tryRules?: (
    value: unknown,
  ) =>
    | { readonly ok: true; readonly tried: unknown }
    | { readonly ok: false; readonly problems: readonly string[] };
};

export type ProtocolHandler = (request: Request) => Promise<Response>;

/** The only address the server listens on. */
export const LOOPBACK = "127.0.0.1";

/** A hostile page can send refused requests without end; the log keeps this many of them. */
export const MAX_RECORDED_REFUSALS = 100;

const MAX_COMMAND_CHARS = 1_000_000;

/**
 * Sent with every page. A page may load scripts and styles from this server
 * and connect to it, and nothing else: no inline script, no other host. If
 * text from a model ever reached the page as markup, it could not run.
 */
const PAGE_HEADERS = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

export function createProtocolHandler(options: ProtocolHandlerOptions): ProtocolHandler {
  const {
    port,
    submit,
    pages,
    session,
    sessions,
    closedSessions,
    prompts,
    agents,
    settings,
    tryRules,
  } = options;
  const { log: given } = options;
  const logNow = typeof given === "function" ? given : () => given;
  const hosts = [`${LOOPBACK}:${port}`, `localhost:${port}`];
  const expected = digest(`Bearer ${options.token}`);
  let recorded = 0;

  /** Which of the two checks every request must pass it fails, if any: host first, then origin. */
  function failedAddressCheck(request: Request): RefusalReason | undefined {
    // A site that points its own name at 127.0.0.1 (DNS rebinding) still sends its own name here.
    const host = (request.headers.get("host") ?? "").toLowerCase();
    if (!hosts.includes(host)) return "host";
    // Browsers add Origin to every request a page makes to another site, and to
    // every POST. The only page allowed is one this server served itself.
    const origin = request.headers.get("origin");
    return origin === null || origin === `http://${host}` ? undefined : "origin";
  }

  function presentsToken(request: Request): boolean {
    // Digests have equal length, and comparing them takes the same time wherever they differ.
    return timingSafeEqual(digest(request.headers.get("authorization") ?? ""), expected);
  }

  /** Answers without saying which check failed; the reason goes to the log, for the user. */
  function refuse(reason: RefusalReason, request: Request): Response {
    if (recorded < MAX_RECORDED_REFUSALS) {
      recorded += 1;
      const origin = request.headers.get("origin");
      logNow().append({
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
    const failed = failedAddressCheck(request);
    if (failed !== undefined) return refuse(failed, request);

    const { pathname } = new URL(request.url);
    // The list of sessions holds prompts, and a try what the calls named, so both are behind the token like the events.
    const isProtocol =
      pathname === "/events" ||
      pathname === "/commands" ||
      pathname === "/sessions" ||
      pathname === "/sessions/closed" ||
      pathname === "/prompts" ||
      pathname === "/agents" ||
      pathname === "/settings" ||
      pathname === "/rules/try";
    // A page is this program's own code and holds no secret. It is served
    // without the token, because a browser cannot send one when an address is opened.
    if (!isProtocol && request.method === "GET") return servePage(pages, pathname);

    if (!presentsToken(request)) return refuse("token", request);
    if (request.method === "GET" && pathname === "/events") {
      return streamEvents(logNow(), request, session?.());
    }
    if (request.method === "GET" && pathname === "/sessions" && sessions !== undefined) {
      return json(200, sessions());
    }
    if (
      request.method === "GET" &&
      pathname === "/sessions/closed" &&
      closedSessions !== undefined
    ) {
      return json(200, closedSessions());
    }
    if (request.method === "GET" && pathname === "/prompts" && prompts !== undefined) {
      return json(200, prompts());
    }
    if (request.method === "GET" && pathname === "/agents" && agents !== undefined) {
      return json(200, agents());
    }
    if (request.method === "GET" && pathname === "/settings" && settings !== undefined) {
      return json(200, settings());
    }
    if (request.method === "POST" && pathname === "/commands") {
      return receiveCommand(request, submit);
    }
    if (request.method === "POST" && pathname === "/rules/try" && tryRules !== undefined) {
      return receiveTry(request, tryRules);
    }
    return problem(404, "Nothing is served at this path");
  };
}

/** Answers with a built file, looked up by its exact path. No file is read while serving. */
function servePage(pages: Pages | undefined, pathname: string): Response {
  if (pages === undefined) {
    return problem(404, "The graphical interface is not built. Run: bun run gui:build");
  }
  const page = pages.get(pathname === "/" ? "/index.html" : pathname);
  if (page === undefined) return problem(404, "Nothing is served at this path");
  return new Response(page.body, { headers: { ...PAGE_HEADERS, "content-type": page.type } });
}

function digest(text: string): Buffer {
  return createHash("sha256").update(text).digest();
}

/**
 * How many bytes of records a client's stream holds before it waits for the
 * client to take them. Past that, what the client has not read yet stays in
 * the log, which keeps every event anyway.
 */
export const STREAM_HIGH_WATER_BYTES = 1 << 20;

/**
 * The log as server-sent events, one record per event: what is already in it
 * (after `Last-Event-ID`, when the client sends one), then every event as it
 * is appended, until the client goes away.
 *
 * The stream is a cursor into the log. An event is read and encoded only when
 * the client has room for it, so a client that stops reading costs a place in
 * the log and no more (the review of 2026-11-14, a note on ADR-0009).
 *
 * The `x-log-head` header is the id of the log's last event as the stream
 * opens: a client knows from it when it has caught up, and can draw what was
 * already there once instead of event by event (a note on ADR-0009).
 */
function streamEvents(log: EventLog, request: Request, session?: string): Response {
  const lastSeen = request.headers.get("last-event-id") ?? "0";
  const named = /^(?:(.{1,100})\/)?(\d{1,15})$/.exec(lastSeen);
  if (named === null) return problem(400, "Last-Event-ID must be an event id");
  const [, itsSession, itsId = "0"] = named;
  // An id from another session means nothing in this log: that client starts again from the first event.
  // One that names no session is taken at its word, as before sessions.
  const ours = itsSession === undefined || itsSession === session;

  const head = log.lastId();
  const encoder = new TextEncoder();
  /** The id of the last event this client was given. */
  let cursor = ours ? Number(itsId) : 0;
  const idOf = (id: number): string => (session === undefined ? `${id}` : `${session}/${id}`);
  let closed = false;
  /** Wakes a read that found nothing new, once an event is appended or the client goes away. */
  let wake = (): void => {};
  let unsubscribe = (): void => {};
  const body = new ReadableStream<Uint8Array>(
    {
      start() {
        unsubscribe = log.subscribe(() => wake());
      },
      // Called each time the client has room: gives the next event, waiting for one if need be.
      async pull(controller) {
        let [event] = log.since(cursor, 1);
        while (event === undefined) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          if (closed) return;
          [event] = log.since(cursor, 1);
        }
        cursor = event.id;
        // JSON never contains a raw line break, so one `data:` line always holds an event.
        controller.enqueue(
          encoder.encode(`id: ${idOf(event.id)}\ndata: ${JSON.stringify(event)}\n\n`),
        );
        // A session's last event in this run: the client reconnects, and is given the next one (ADR-0028).
        if (event.kind === "session_closed") {
          closed = true;
          unsubscribe();
          controller.close();
        }
      },
      cancel() {
        closed = true;
        unsubscribe();
        wake();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: STREAM_HIGH_WATER_BYTES }),
  );
  return new Response(body, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      "x-log-head": `${head}`,
    },
  });
}

/** Tries the rules a client proposes; a problem with them is a 400 that lists each one. */
async function receiveTry(
  request: Request,
  tryRules: NonNullable<ProtocolHandlerOptions["tryRules"]>,
): Promise<Response> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return problem(415, "Rules to try must be sent as application/json");
  }
  const text = await readText(request, MAX_COMMAND_CHARS);
  if (text === undefined) return problem(413, "The rules are too large");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return problem(400, "The rules are not valid JSON");
  }
  const result = tryRules(value);
  if (!result.ok) {
    return json(400, { problem: "The rules do not fit", problems: result.problems });
  }
  return json(200, result.tried);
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

  const outcome = await submit(parsed.command);
  if ("refused" in outcome) {
    const { refused, detail } = outcome;
    return problem(
      409,
      detail === undefined ? REFUSALS[refused] : `${REFUSALS[refused]}: ${detail}`,
    );
  }
  const { accepted } = outcome;
  // A stop can be recorded by several events, one per reply it stops.
  return json(202, typeof accepted === "number" ? { event: accepted } : { events: accepted });
}

/** What a client is told when a command is well-formed and cannot be taken now. */
const REFUSALS: Record<Refusal, string> = {
  busy: "A prompt is already being answered by that agent",
  idle: "No reply is being awaited",
  stopping: "The reply is already being stopped",
  unknown_item: "That agent holds no item with that id",
  no_change: "The item is already in that state",
  unknown_conversation: "The log holds no agent with that id",
  arriving: "The reply that holds that item is still arriving",
  unknown_provider: "No provider of that name is set up",
  not_editable: "That item cannot be edited: reasoning is signed, and a call already ran",
  not_waiting: "No ask or question with that id is waiting for an answer",
  wrong_count: "Give one answer per question, in the order they were asked",
  unknown_option: "A label picked is not one of its question's options",
  repeated_option: "A label is picked twice in one answer",
  one_only: "That question takes one pick, and your own words count as one",
  no_answer: "Each answer needs a pick or your own words",
  unknown_session: "No saved session has that name",
  already_open: "That session is the one open",
  answering: "A reply is being written or an ask waits; a session opens once nothing is going",
  in_use: "Another run of the program has that session open",
  no_lock: "No lock can be taken on that session, so it was not opened",
  unreadable_session:
    "That session's file cannot be read back: a line in its middle is not an event",
  already_new: "The open session is new: it holds no agent yet",
  unknown_prompt: "No prompt of that name can be read, in the project's prompts or yours",
  unwritable_prompt: "Your prompts folder cannot be written",
  stock_prompt:
    "That prompt is one the program ships, so it is reset to its stock template, not deleted: save the template over it",
  unusable_settings: "The settings were not saved",
  provider_in_use:
    "An agent is answering, and the save would take away the provider it asks; stop it or wait, then save. The provider",
  unwritable_settings:
    "The settings file cannot be written, or no config folder can be named for it",
  unknown_agent: "No profile of that name, in the project's profiles or yours",
  unusable_agent: "That profile does not fit; the list of profiles says why",
  unwritable_agent: "Your profiles folder, or the folder of memories, cannot be written",
  pinned: "A pinned item stands in those turns; let it go first, or summarize around it",
  provider_not_set_up:
    "That agent is answered by a provider this run has not set up; split it to go on with another",
  no_provider: "No provider is set up: set one up in Settings, behind the gear",
  unknown_model:
    "That provider has no such model: it is neither the one set up for it nor one its newest list holds",
  unknown_effort:
    "That model does not take that effort level: its provider's newest list does not give it, or gives none",
  needs_words:
    'A rule for a command needs "command": the words it allows, which begin the command that waits',
  not_its_words:
    '"command" must be the first words of the command that waits, and a rule for a file takes none',
  not_simple:
    "That command chains, substitutes or redirects, and an allow rule matches one simple command only",
  no_rule:
    "No rule can be made from that call: it has no plain path or command; a path with *, ? or { would be read as a glob",
  already_begun:
    "The session has begun, so its folder is fixed; start a new session to work elsewhere",
  unusable_folder: "That is not a folder the harness can read, or its rules file does not fit",
  folder_gone: "This session's folder is gone, so it can be read and nothing new runs in it",
  no_conversation_named: "Start an agent first, then send it the prompt",
  in_chat: "This is a chat: it has no folder, and it starts from no profile",
  closed: "That agent is closed for good: it takes no more prompts",
  unwritable_name: "The session's name cannot be written",
  no_account_key: "No Admin key is set: set one in Settings, under Anthropic",
};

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
