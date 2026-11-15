/**
 * A parser for server-sent events (SSE), the text framing both providers use
 * for streamed responses. It follows the WHATWG HTML standard's "event stream
 * interpretation" and knows nothing about what the records mean.
 *
 * The standard calls each unit an "event". Here it is a *record*, to keep it
 * apart from the provider's events and the harness's own stream events, which
 * are both built from these.
 */

/** One dispatched SSE unit: its event name and its data, exactly as sent. */
export type SseRecord = {
  /** The `event:` field, or `message` when the record had none. */
  readonly event: string;
  /** The `data:` lines joined with `\n`. Never trimmed or reinterpreted. */
  readonly data: string;
  /** The `id:` field, when the record had one. */
  readonly id?: string;
};

export type SseParser = {
  /**
   * Feeds the next piece of decoded text and returns the records it completed,
   * which may be none. Chunks may be cut anywhere, even inside a line ending.
   */
  push(chunk: string): SseRecord[];
  /**
   * True while text has been received that belongs to a record not yet
   * dispatched. If the stream ends in this state, that record is lost: the
   * standard says to discard it, and the caller should treat it as truncation.
   */
  hasUnfinishedRecord(): boolean;
};

/** The standard allows three line endings; CRLF must be tried before its halves. */
const LINE_ENDING = /\r\n|\r|\n/;

/** The event name the standard assigns to a record with no `event:` field. */
const DEFAULT_EVENT = "message";

export function createSseParser(): SseParser {
  /** The text of the current line, which has no line ending yet. */
  let partialLine = "";
  /** The last chunk ended with CR, so a leading LF in the next one is the same line ending. */
  let endedWithCr = false;
  let event = "";
  let id: string | undefined;
  let dataLines: string[] = [];

  /** A blank line ends a record. One without any `data:` line is not dispatched. */
  function endRecord(completed: SseRecord[]): void {
    if (dataLines.length > 0) {
      const named = event === "" ? DEFAULT_EVENT : event;
      completed.push({
        event: named,
        data: dataLines.join("\n"),
        ...(id === undefined ? {} : { id }),
      });
    }
    event = "";
    id = undefined;
    dataLines = [];
  }

  function takeLine(line: string, completed: SseRecord[]): void {
    if (line === "") {
      endRecord(completed);
      return;
    }
    if (line.startsWith(":")) return; // a comment, used by servers as a keep-alive

    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const rest = colon === -1 ? "" : line.slice(colon + 1);
    const value = rest.startsWith(" ") ? rest.slice(1) : rest;

    if (field === "event") event = value;
    else if (field === "data") dataLines.push(value);
    // The local server's stream names each event by session and id (ADR-0027); a provider sends none.
    else if (field === "id") id = value;
    // Ignored on purpose: `retry` serves automatic reconnection, which no
    // stream here offers, and the standard says to skip unknown fields.
  }

  return {
    push(chunk) {
      const text = endedWithCr && chunk.startsWith("\n") ? chunk.slice(1) : chunk;
      if (chunk !== "") endedWithCr = chunk.endsWith("\r");

      const lines = (partialLine + text).split(LINE_ENDING);
      partialLine = lines.pop() ?? "";

      const completed: SseRecord[] = [];
      for (const line of lines) takeLine(line, completed);
      return completed;
    },
    hasUnfinishedRecord() {
      return partialLine !== "" || event !== "" || dataLines.length > 0;
    },
  };
}
