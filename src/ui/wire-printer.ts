import type { WireHeaders, WireObserver } from "../core/wire-observer.ts";
import { indent } from "./text.ts";

/**
 * A `WireObserver` that prints each HTTP exchange as readable text.
 *
 * JSON bodies are re-indented for reading, so the output shows the same data
 * as the wire but not the same bytes. Anything that is not JSON is printed
 * exactly as received.
 *
 * @param write where the text goes; the caller decides (stderr, a file, a buffer).
 */
export function createWirePrinter(write: (text: string) => void): WireObserver {
  return {
    requestSent(request) {
      write(`──▶ ${request.method} ${request.url}\n`);
      write(details(request.headers, request.body));
    },
    responseReceived(_request, response) {
      write(`◀── ${response.status}\n`);
      write(details(response.headers, response.body));
    },
    requestFailed(_request, error) {
      write(`✖── no response: ${describeError(error)}\n\n`);
    },
  };
}

/** Headers, a blank line, then the body: the same layout HTTP itself uses. */
function details(headers: WireHeaders, body: string): string {
  const headerLines = Object.entries(headers).map(([name, value]) => `${name}: ${value}`);
  const sections = [headerLines.join("\n"), readable(body)].filter((section) => section !== "");

  return `${sections.map(indent).join("\n\n")}\n\n`;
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
