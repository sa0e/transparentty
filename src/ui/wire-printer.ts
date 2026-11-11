import type { WireHeaders, WireObserver, WireRequest } from "../core/wire-observer.ts";
import { indent, indentPiece } from "./text.ts";

/** How far the printing of one response has got. */
type Progress = {
  /** True when the body is printed piece by piece as it arrives. */
  readonly live: boolean;
  /** Body text kept back to print at the end. Stays empty when `live`. */
  held: string;
  /** The last two characters written, which say whether a line or a blank line just ended. */
  tail: string;
};

/**
 * A `WireObserver` that prints each HTTP exchange as readable text.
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
 */
export function createWirePrinter(write: (text: string) => void): WireObserver {
  const responses = new WeakMap<WireRequest, Progress>();

  function emit(progress: Progress, text: string): void {
    write(text);
    progress.tail = (progress.tail + text).slice(-2);
  }

  /** Ends a response's text with exactly one blank line, wherever the body stopped. */
  function close(progress: Progress): void {
    if (progress.tail === "\n\n") return;
    emit(progress, progress.tail.endsWith("\n") ? "\n" : "\n\n");
  }

  return {
    requestSent(request) {
      write(`──▶ ${request.method} ${request.url}\n`);
      const sections = [headerLines(request.headers), readable(request.body)];
      write(
        `${sections
          .filter((section) => section !== "")
          .map(indent)
          .join("\n\n")}\n\n`,
      );
    },

    responseStarted(request, response) {
      write(`◀── ${response.status}\n`);
      const progress: Progress = { live: isEventStream(response.headers), held: "", tail: "\n" };
      responses.set(request, progress);

      const headers = headerLines(response.headers);
      if (headers !== "") emit(progress, `${indent(headers)}\n\n`);
    },

    responseChunk(request, text) {
      let progress = responses.get(request);
      if (progress === undefined) {
        // A chunk nobody announced breaks the protocol; print it rather than lose it.
        progress = { live: true, held: "", tail: "\n" };
        responses.set(request, progress);
      }

      if (progress.live) {
        emit(progress, indentPiece(text, progress.tail.endsWith("\n")));
      } else {
        progress.held += text;
      }
    },

    responseEnded(request) {
      const progress = responses.get(request);
      if (progress === undefined) return;
      responses.delete(request);

      if (progress.held !== "") emit(progress, indent(readable(progress.held)));
      close(progress);
    },

    requestFailed(request, error) {
      const progress = responses.get(request);
      if (progress === undefined) {
        write(`✖── no response: ${describeError(error)}\n\n`);
        return;
      }
      responses.delete(request);

      // A body that broke off is shown as far as it got, untouched.
      if (progress.held !== "") emit(progress, indent(progress.held));
      close(progress);
      write(`✖── response cut off: ${describeError(error)}\n\n`);
    },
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

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
