import type { ErrorDescription, EventId, WireEvent } from "../core/agent-event.ts";
import type { WireHeaders } from "../core/wire-observer.ts";
import { createLineWriter, indent, type LineWriter } from "./text.ts";

/** How far the printing of one response has got. */
type Progress = {
  /** True when the body is printed piece by piece as it arrives. */
  readonly live: boolean;
  /** Body text kept back to print at the end. Stays empty when `live`. */
  held: string;
  /** Where this response's text goes; it tracks whether a line or a blank line just ended. */
  readonly out: LineWriter;
};

/**
 * Prints each HTTP exchange recorded in the event log as readable text.
 *
 * How a response body is printed depends on its `content-type`:
 *
 *  - `text/event-stream` is printed as each chunk arrives, exactly as
 *    received, so a stream can be watched while it runs.
 *  - Anything else is kept until the response ends. A JSON body is then
 *    re-indented for reading, so the output shows the same data as the wire
 *    but not the same bytes; any other body is printed exactly as received.
 *
 * Request bodies are complete when reported and follow the second rule.
 *
 * @param write where the text goes; the caller decides (stderr, a file, a buffer).
 * @returns a function to hand every wire event to, in the order of the log.
 */
export function createWirePrinter(write: (text: string) => void): (event: WireEvent) => void {
  /** Responses that have started and not ended, by the id of their request's event. */
  const responses = new Map<EventId | undefined, Progress>();

  return (event) => {
    switch (event.kind) {
      case "wire_request_sent": {
        const { request } = event;
        write(`──▶ ${request.method} ${request.url}\n`);
        const sections = [headerLines(request.headers), readable(request.body)];
        write(
          `${sections
            .filter((section) => section !== "")
            .map(indent)
            .join("\n\n")}\n\n`,
        );
        return;
      }

      case "wire_response_started": {
        write(`◀── ${event.status}\n`);
        const progress: Progress = {
          live: isEventStream(event.headers),
          held: "",
          out: createLineWriter(write),
        };
        responses.set(event.parent, progress);

        const headers = headerLines(event.headers);
        if (headers !== "") progress.out.write(`${indent(headers)}\n\n`);
        return;
      }

      case "wire_response_chunk": {
        let progress = responses.get(event.parent);
        if (progress === undefined) {
          // A chunk nobody announced breaks the protocol; print it rather than lose it.
          progress = { live: true, held: "", out: createLineWriter(write) };
          responses.set(event.parent, progress);
        }

        if (progress.live) {
          progress.out.writeIndented(event.text);
        } else {
          progress.held += event.text;
        }
        return;
      }

      case "wire_response_ended": {
        const progress = responses.get(event.parent);
        if (progress === undefined) return;
        responses.delete(event.parent);

        if (progress.held !== "") progress.out.write(indent(readable(progress.held)));
        progress.out.endBlock();
        return;
      }

      case "wire_request_failed": {
        const progress = responses.get(event.parent);
        if (progress === undefined) {
          write(`✖── no response: ${nameAndMessage(event.error)}\n\n`);
          return;
        }
        responses.delete(event.parent);

        // A body that broke off is shown as far as it got, untouched.
        if (progress.held !== "") progress.out.write(indent(progress.held));
        progress.out.endBlock();
        write(`✖── response cut off: ${nameAndMessage(event.error)}\n\n`);
        return;
      }
    }
  };
}

function headerLines(headers: WireHeaders): string {
  return Object.entries(headers)
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n");
}

function isEventStream(headers: WireHeaders): boolean {
  return Object.entries(headers).some(
    ([name, value]) =>
      name.toLowerCase() === "content-type" &&
      value.trim().toLowerCase().startsWith("text/event-stream"),
  );
}

function readable(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function nameAndMessage(error: ErrorDescription): string {
  return `${error.name}: ${error.message}`;
}
