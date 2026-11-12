/**
 * Display text the panels share: pure functions from facts to strings.
 *
 * They are kept out of the components so they can be tested, and out of the
 * view models, which hold facts only.
 */

import type { AgentEvent } from "../../src/core/agent-event.ts";
import type { WireHeaders, WireRequest } from "../../src/core/wire-observer.ts";
import type { Exchange, ResponseStart } from "./exchanges.ts";

/** A request as it went out: request line, headers, a blank line, the body. */
export function requestText(request: WireRequest): string {
  const body = readableBody(request.body, headerOf(request.headers, "content-type"));
  return `${request.method} ${request.url}\n${headerLines(request.headers)}${body === "" ? "" : `\n${body}`}`;
}

/** A response as far as it has arrived: status, headers, a blank line, the body. */
export function responseText(response: ResponseStart, chunks: readonly string[]): string {
  const body = readableBody(chunks.join(""), headerOf(response.headers, "content-type"));
  return `${response.status}\n${headerLines(response.headers)}${body === "" ? "" : `\n${body}`}`;
}

/**
 * A body made easier to read without changing what it says. An event stream
 * is shown as it arrived; anything that parses as JSON is re-indented;
 * everything else is left alone. The terminal follows the same rule (ADR-0006).
 */
export function readableBody(body: string, contentType: string | undefined): string {
  if (contentType?.toLowerCase().startsWith("text/event-stream")) return body;
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

/** A header's value, whatever the capitals in its name. */
export function headerOf(headers: WireHeaders, name: string): string | undefined {
  const wanted = name.toLowerCase();
  return Object.entries(headers).find(([key]) => key.toLowerCase() === wanted)?.[1];
}

function headerLines(headers: WireHeaders): string {
  return Object.entries(headers)
    .map(([name, value]) => `${name}: ${value}\n`)
    .join("");
}

/** Where a request went, without the scheme: `api.example/v1/messages`. */
export function addressOf(url: string): string {
  try {
    const { host, pathname, search } = new URL(url);
    return `${host}${pathname}${search}`;
  } catch {
    return url;
  }
}

/** How long an exchange took, or has taken so far when `now` is given for an open one. */
export function elapsedOf(exchange: Exchange, now?: number): string {
  const until = exchange.end.status === "open" ? now : exchange.end.time;
  if (until === undefined) return "";
  const milliseconds = Math.max(0, until - exchange.sentAt);
  return milliseconds < 1000 ? `${milliseconds} ms` : `${(milliseconds / 1000).toFixed(1)} s`;
}

/** A count of characters, short enough for a column. */
export function sizeText(characters: number): string {
  return characters < 1000 ? `${characters} ch` : `${(characters / 1000).toFixed(1)}k ch`;
}

/** The time of day an event was recorded, in the reader's own time zone. */
export function clock(time: number): string {
  const at = new Date(time);
  const two = (value: number): string => String(value).padStart(2, "0");
  const thousandths = String(at.getMilliseconds()).padStart(3, "0");
  return `${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}.${thousandths}`;
}

/** An event's kind, and for a step of a reply the kind of step. */
export function labelOf(event: AgentEvent): string {
  return event.kind === "reply" ? `reply · ${event.event.type}` : event.kind;
}
