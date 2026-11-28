/**
 * The page's side of the local protocol: follow the event stream, and send a
 * command. See ADR-0009 for the protocol and ADR-0010 for why the stream is
 * read with `fetch` and not with the browser's `EventSource`.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import type { Command } from "../../src/core/command.ts";
import type { SessionSummary } from "../../src/core/session.ts";
import type { SettingsListing } from "../../src/core/settings.ts";
import { createSseParser } from "../../src/core/sse.ts";
import type { ListedAgent, ListedPrompt } from "../../src/core/system-prompt.ts";
import type { TriedSessions } from "../../src/core/try-rules.ts";

export type ConnectionStatus =
  | "connecting"
  | "connected"
  /** The stream ended or could not be opened. Another attempt follows. */
  | "reconnecting"
  /** The agent did not accept the token. No further attempt is made. */
  | "refused";

export type FollowOptions = {
  token: string;
  /** The last event already held, so only later ones are asked for. */
  after: EventId;
  /**
   * The events that arrived together, in order. What the log already held
   * when the stream opened comes in one call, however many pieces it took;
   * after that, one call for each piece read.
   */
  onEvents(events: readonly AgentEvent[]): void;
  onStatus(status: ConnectionStatus): void;
  /**
   * The agent now runs another session than the one this page followed: it
   * was restarted (ADR-0027). Following stops; the page starts over.
   */
  onNewSession(): void;
  /** Aborting it ends the connection for good. */
  signal: AbortSignal;
  fetch?: typeof fetch;
  /** Waits before another attempt. Replaced in tests. */
  wait?: (milliseconds: number) => Promise<void>;
};

/** How long to wait before each attempt after the first; the last value repeats. */
const RETRY_DELAYS_MS = [500, 1000, 2000, 5000];

/**
 * Reads `GET /events` until `signal` is aborted, the token is refused, or the
 * agent turns out to run another session. When the stream breaks it connects
 * again and sends `Last-Event-ID`, which names the session, so the agent
 * resumes after the last event this page received, or starts it over. A
 * stream the agent ended after its session's last event, as it does when
 * another session opens, is no failure: it asks again at once, still connected.
 *
 * The agent says in `x-log-head` how far its log went when the stream opened.
 * Events up to there are held and handed on together, so the page draws a
 * session's history once, at its end, and not as a replay.
 */
export async function followEvents(options: FollowOptions): Promise<void> {
  const { token, onEvents, onStatus, onNewSession, signal } = options;
  const fetcher = options.fetch ?? fetch;
  const wait = options.wait ?? sleep;
  let lastId = options.after;
  /** The session the events so far belong to, from their ids on the stream. */
  let session: string | undefined;
  let failures = 0;
  // The last event held closed its session: the next session's stream follows at once.
  let switching = false;

  /** Events received and not yet handed on. */
  let held: AgentEvent[] = [];
  const handOn = (): void => {
    if (held.length === 0) return;
    const events = held;
    held = [];
    onEvents(events);
  };

  while (!signal.aborted) {
    if (!switching) onStatus(failures === 0 ? "connecting" : "reconnecting");
    switching = false;
    try {
      const response = await fetcher("/events", {
        headers: {
          authorization: `Bearer ${token}`,
          ...(lastId === 0
            ? {}
            : { "last-event-id": session === undefined ? `${lastId}` : `${session}/${lastId}` }),
        },
        signal,
      });
      if (response.status === 401) {
        onStatus("refused");
        return;
      }
      if (!response.ok || response.body === null) throw new Error(`HTTP ${response.status}`);
      onStatus("connected");
      failures = 0;
      const head = Number(response.headers.get("x-log-head") ?? 0) || 0;

      const parser = createSseParser();
      const decoder = new TextDecoder();
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const record of parser.push(decoder.decode(value, { stream: true }))) {
          const its = sessionOf(record.id);
          if (session !== undefined && its !== undefined && its !== session) {
            handOn();
            onNewSession();
            return;
          }
          session ??= its;
          const event = JSON.parse(record.data) as AgentEvent;
          if (event.id <= lastId) continue; // already held
          lastId = event.id;
          held.push(event);
          switching = event.kind === "session_closed";
        }
        if (lastId >= head) handOn();
      }
      handOn();
      if (switching) continue;
    } catch {
      // A broken stream, a refused connection, an abort: all end this attempt.
      switching = false;
      handOn(); // what a stream gave before it broke is kept
    }
    if (signal.aborted) return;
    failures += 1;
    await wait(RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length) - 1] ?? 0);
  }
}

/** The session an event id on the stream names, as `<session>/<id>`; none for a bare id. */
function sessionOf(id: string | undefined): string | undefined {
  const slash = id?.lastIndexOf("/") ?? -1;
  return slash <= 0 ? undefined : id?.slice(0, slash);
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export type CommandResult =
  /**
   * Taken. `events` are the ids of the events that recorded it: one, or for a
   * stop one per reply it stops. The result arrives as events.
   */
  | { readonly ok: true; readonly events: readonly EventId[] }
  | { readonly ok: false; readonly problem: string };

/** Sends one command with `POST /commands` and says whether the agent took it. */
export async function sendCommand(
  token: string,
  command: Command,
  fetcher: typeof fetch = fetch,
): Promise<CommandResult> {
  let response: Response;
  try {
    response = await fetcher("/commands", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(command),
    });
  } catch {
    return { ok: false, problem: "The harness could not be reached" };
  }
  if (response.status === 401) return { ok: false, problem: "The harness refused the token" };

  const answer = (await response.json().catch(() => ({}))) as {
    readonly event?: unknown;
    readonly events?: unknown;
    readonly problem?: unknown;
  };
  const events = typeof answer.event === "number" ? [answer.event] : answer.events;
  if (response.ok && Array.isArray(events) && events.every((id) => typeof id === "number")) {
    return { ok: true, events };
  }
  return {
    ok: false,
    problem: typeof answer.problem === "string" ? answer.problem : `HTTP ${response.status}`,
  };
}

export type SessionsResult =
  | { readonly ok: true; readonly sessions: readonly SessionSummary[] }
  | { readonly ok: false; readonly problem: string };

/** Reads every folder's saved sessions with `GET /sessions`, most recently used first (ADR-0028, ADR-0034). */
export async function fetchSessions(
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<SessionsResult> {
  const listed = await fetchList("/sessions", token, fetcher);
  return listed.ok ? { ok: true, sessions: listed.items as SessionSummary[] } : listed;
}

/** Reads the project's closed sessions with `GET /sessions/closed`. */
export async function fetchClosedSessions(
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<SessionsResult> {
  const listed = await fetchList("/sessions/closed", token, fetcher);
  return listed.ok ? { ok: true, sessions: listed.items as SessionSummary[] } : listed;
}

export type TryResult =
  | { readonly ok: true; readonly tried: TriedSessions }
  /** Every problem with the rules, in the check's own words, or why there is no answer. */
  | { readonly ok: false; readonly problems: readonly string[] };

/** Asks the agent what proposed rules would do with this folder's saved calls, with `POST /rules/try`. */
export async function tryRules(
  token: string,
  proposal: unknown,
  fetcher: typeof fetch = fetch,
): Promise<TryResult> {
  let response: Response;
  try {
    response = await fetcher("/rules/try", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(proposal),
    });
  } catch {
    return { ok: false, problems: ["The harness could not be reached"] };
  }
  if (response.status === 401) return { ok: false, problems: ["The harness refused the token"] };
  const answer = (await response.json().catch(() => undefined)) as
    | { readonly problem?: unknown; readonly problems?: unknown; readonly sessions?: unknown }
    | undefined;
  if (response.ok && Array.isArray(answer?.sessions)) {
    return { ok: true, tried: answer as unknown as TriedSessions };
  }
  const problems = Array.isArray(answer?.problems)
    ? answer.problems.filter((each): each is string => typeof each === "string")
    : [typeof answer?.problem === "string" ? answer.problem : `HTTP ${response.status}`];
  return { ok: false, problems };
}

export type PromptsResult =
  | { readonly ok: true; readonly prompts: readonly ListedPrompt[] }
  | { readonly ok: false; readonly problem: string };

/** Reads the project's prompts and the user's with `GET /prompts` (ADR-0030). */
export async function fetchPrompts(
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<PromptsResult> {
  const listed = await fetchList("/prompts", token, fetcher);
  return listed.ok ? { ok: true, prompts: listed.items as ListedPrompt[] } : listed;
}

/** Reads the project's agents and the user's, each with its memory, with `GET /agents` (ADR-0030). */
export async function fetchAgents(
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<
  | { readonly ok: true; readonly agents: readonly ListedAgent[] }
  | { readonly ok: false; readonly problem: string }
> {
  const listed = await fetchList("/agents", token, fetcher);
  return listed.ok ? { ok: true, agents: listed.items as ListedAgent[] } : listed;
}

export type SettingsResult =
  | { readonly ok: true; readonly listing: SettingsListing }
  | { readonly ok: false; readonly problem: string };

/** Reads every setting with `GET /settings`, a secret only as set or not (ADR-0049). */
export async function fetchSettings(
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<SettingsResult> {
  let response: Response;
  try {
    response = await fetcher("/settings", { headers: { authorization: `Bearer ${token}` } });
  } catch {
    return { ok: false, problem: "The harness could not be reached" };
  }
  if (response.status === 401) return { ok: false, problem: "The harness refused the token" };
  const answer = (await response.json().catch(() => undefined)) as
    | { readonly settings?: unknown }
    | undefined;
  if (!response.ok || !Array.isArray(answer?.settings)) {
    return { ok: false, problem: `HTTP ${response.status}` };
  }
  return { ok: true, listing: answer as SettingsListing };
}

/** A list the agent serves behind the token, or why it could not be read. */
async function fetchList(
  path: string,
  token: string,
  fetcher: typeof fetch,
): Promise<
  | { readonly ok: true; readonly items: readonly unknown[] }
  | { readonly ok: false; readonly problem: string }
> {
  let response: Response;
  try {
    response = await fetcher(path, { headers: { authorization: `Bearer ${token}` } });
  } catch {
    return { ok: false, problem: "The harness could not be reached" };
  }
  if (response.status === 401) return { ok: false, problem: "The harness refused the token" };
  const answer: unknown = await response.json().catch(() => undefined);
  if (!response.ok || !Array.isArray(answer))
    return { ok: false, problem: `HTTP ${response.status}` };
  return { ok: true, items: answer };
}
