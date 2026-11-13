/**
 * The page's side of the local protocol: follow the event stream, and send a
 * command. See ADR-0009 for the protocol and ADR-0010 for why the stream is
 * read with `fetch` and not with the browser's `EventSource`.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import type { Command } from "../../src/core/command.ts";
import { createSseParser } from "../../src/core/sse.ts";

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
  onEvent(event: AgentEvent): void;
  onStatus(status: ConnectionStatus): void;
  /** Aborting it ends the connection for good. */
  signal: AbortSignal;
  fetch?: typeof fetch;
  /** Waits before another attempt. Replaced in tests. */
  wait?: (milliseconds: number) => Promise<void>;
};

/** How long to wait before each attempt after the first; the last value repeats. */
const RETRY_DELAYS_MS = [500, 1000, 2000, 5000];

/**
 * Reads `GET /events` until `signal` is aborted or the token is refused. When
 * the stream breaks it connects again and sends `Last-Event-ID`, so the agent
 * resumes after the last event this page received.
 */
export async function followEvents(options: FollowOptions): Promise<void> {
  const { token, onEvent, onStatus, signal } = options;
  const fetcher = options.fetch ?? fetch;
  const wait = options.wait ?? sleep;
  let lastId = options.after;
  let failures = 0;

  while (!signal.aborted) {
    onStatus(failures === 0 ? "connecting" : "reconnecting");
    try {
      const response = await fetcher("/events", {
        headers: {
          authorization: `Bearer ${token}`,
          ...(lastId === 0 ? {} : { "last-event-id": String(lastId) }),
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

      const parser = createSseParser();
      const decoder = new TextDecoder();
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const record of parser.push(decoder.decode(value, { stream: true }))) {
          const event = JSON.parse(record.data) as AgentEvent;
          if (event.id <= lastId) continue; // already held
          lastId = event.id;
          onEvent(event);
        }
      }
    } catch {
      // A broken stream, a refused connection, an abort: all end this attempt.
    }
    if (signal.aborted) return;
    failures += 1;
    await wait(RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length) - 1] ?? 0);
  }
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
    return { ok: false, problem: "The agent could not be reached" };
  }
  if (response.status === 401) return { ok: false, problem: "The agent refused the token" };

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
