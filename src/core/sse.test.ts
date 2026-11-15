import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createSseParser, type SseRecord } from "./sse.ts";

/** Feeds the chunks to a fresh parser, in order, and collects every record. */
function parseAll(chunks: readonly string[]): SseRecord[] {
  const parser = createSseParser();
  return chunks.flatMap((chunk) => parser.push(chunk));
}

describe("createSseParser: fields", () => {
  test("a record is dispatched by the blank line that ends it", () => {
    expect(parseAll(["event: greeting\ndata: hello\n\n"])).toEqual([
      { event: "greeting", data: "hello" },
    ]);
  });

  test("a record without an event field is named message", () => {
    expect(parseAll(["data: hello\n\n"])).toEqual([{ event: "message", data: "hello" }]);
  });

  test("several data lines are joined with a newline", () => {
    expect(parseAll(["data: one\ndata: two\ndata: three\n\n"])).toEqual([
      { event: "message", data: "one\ntwo\nthree" },
    ]);
  });

  test("exactly one space after the colon is removed", () => {
    expect(parseAll(["data:none\n\n", "data:  two\n\n"])).toEqual([
      { event: "message", data: "none" },
      { event: "message", data: " two" },
    ]);
  });

  test("only the first colon separates field from value", () => {
    expect(parseAll(['data: {"a":"b: c"}\n\n'])).toEqual([
      { event: "message", data: '{"a":"b: c"}' },
    ]);
  });

  test("data is passed through untouched, trailing spaces included", () => {
    expect(parseAll(['data: {"index":0         }\n\n'])).toEqual([
      { event: "message", data: '{"index":0         }' },
    ]);
  });

  test("a field name with no colon has an empty value", () => {
    expect(parseAll(["data\n\n"])).toEqual([{ event: "message", data: "" }]);
  });
});

describe("createSseParser: what is ignored", () => {
  test("comment lines", () => {
    expect(parseAll([": keep-alive\n\n", "data: x\n: mid-record\n\n"])).toEqual([
      { event: "message", data: "x" },
    ]);
  });

  test("the retry field, and fields the standard does not define", () => {
    expect(parseAll(["retry: 3000\nfuture: thing\ndata: x\n\n"])).toEqual([
      { event: "message", data: "x" },
    ]);
  });

  test("keeps a record's id, which does not leak into the next", () => {
    expect(parseAll(["id: s1/7\ndata: x\n\n", "data: y\n\n"])).toEqual([
      { event: "message", data: "x", id: "s1/7" },
      { event: "message", data: "y" },
    ]);
  });

  test("a record with no data line, whose event name does not leak into the next", () => {
    expect(parseAll(["event: orphan\n\n", "data: x\n\n"])).toEqual([
      { event: "message", data: "x" },
    ]);
  });

  test("extra blank lines between records", () => {
    expect(parseAll(["\n\ndata: x\n\n\n\n"])).toEqual([{ event: "message", data: "x" }]);
  });
});

describe("createSseParser: line endings", () => {
  const expected = [
    { event: "a", data: "1\n2" },
    { event: "message", data: "3" },
  ];

  test("CRLF", () => {
    expect(parseAll(["event: a\r\ndata: 1\r\ndata: 2\r\n\r\ndata: 3\r\n\r\n"])).toEqual(expected);
  });

  test("bare CR", () => {
    expect(parseAll(["event: a\rdata: 1\rdata: 2\r\rdata: 3\r\r"])).toEqual(expected);
  });

  test("a CRLF cut between its two characters is still one line ending", () => {
    expect(parseAll(["event: a\r", "\ndata: 1\r", "", "\ndata: 2\r", "\n\r", "\n"])).toEqual([
      { event: "a", data: "1\n2" },
    ]);
  });
});

describe("createSseParser: chunking", () => {
  test("returns nothing until a record is complete", () => {
    const parser = createSseParser();

    expect(parser.push("event: gree")).toEqual([]);
    expect(parser.push("ting\ndata: hel")).toEqual([]);
    expect(parser.push("lo\n")).toEqual([]);
    expect(parser.push("\n")).toEqual([{ event: "greeting", data: "hello" }]);
  });

  test("one chunk can complete several records", () => {
    expect(parseAll(["data: 1\n\ndata: 2\n\ndata: 3\n\n"])).toHaveLength(3);
  });

  test("reports whether text is waiting for the rest of its record", () => {
    const parser = createSseParser();
    expect(parser.hasUnfinishedRecord()).toBe(false);

    parser.push("da");
    expect(parser.hasUnfinishedRecord()).toBe(true); // an unfinished line
    parser.push("ta: x\n");
    expect(parser.hasUnfinishedRecord()).toBe(true); // a finished line, an unfinished record
    parser.push("\n");
    expect(parser.hasUnfinishedRecord()).toBe(false);
  });
});

describe("createSseParser: the recorded Anthropic stream", () => {
  const recording = readFileSync(
    new URL("../../test/fixtures/anthropic/stream-thinking-summarized.sse", import.meta.url),
    "utf8",
  );
  const whole = parseAll([recording]);

  test("parses into the recorded sequence of events", () => {
    expect(whole.map((record) => record.event)).toEqual([
      "message_start",
      "content_block_start",
      "ping",
      ...Array(8).fill("content_block_delta"),
      "content_block_stop",
      "content_block_start",
      ...Array(3).fill("content_block_delta"),
      "content_block_stop",
      "message_delta",
      "message_stop",
    ]);
  });

  test("every record's data is JSON whose type repeats the event name", () => {
    for (const record of whole) {
      expect(JSON.parse(record.data)).toMatchObject({ type: record.event });
    }
  });

  test("leaves nothing unfinished at the end", () => {
    const parser = createSseParser();
    parser.push(recording);
    expect(parser.hasUnfinishedRecord()).toBe(false);
  });

  test("gives the same records wherever the text is cut in two", () => {
    for (let cut = 0; cut <= recording.length; cut++) {
      expect(parseAll([recording.slice(0, cut), recording.slice(cut)])).toEqual(whole);
    }
  });

  test("gives the same records with CRLF line endings, wherever the text is cut", () => {
    const crlf = recording.replaceAll("\n", "\r\n");
    for (let cut = 0; cut <= crlf.length; cut++) {
      expect(parseAll([crlf.slice(0, cut), crlf.slice(cut)])).toEqual(whole);
    }
  });

  test("gives the same records one character at a time", () => {
    expect(parseAll([...recording])).toEqual(whole);
  });
});
