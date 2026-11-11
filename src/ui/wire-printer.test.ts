import { describe, expect, test } from "bun:test";
import { describeError, type WireEvent } from "../core/agent-event.ts";
import type { WireObserver, WireRequest } from "../core/wire-observer.ts";
import { createWirePrinter } from "./wire-printer.ts";

const REQUEST: WireRequest = {
  method: "POST",
  url: "https://api.example.com/v1/messages",
  headers: { "content-type": "application/json", "x-api-key": "[redacted]" },
  body: '{"model":"m","max_tokens":1}',
};

/**
 * A printer whose output accumulates in a string the test can read. It is
 * driven through the observer's calls, each turned into the event the recorder
 * would append. Everything is about one exchange, whose request has id 1.
 */
function capturingPrinter() {
  let output = "";
  const print = createWirePrinter((text) => {
    output += text;
  });
  const about = { id: 2, time: 0, parent: 1 } as const;
  const printer: WireObserver = {
    requestSent: (request) => print({ id: 1, time: 0, kind: "wire_request_sent", request }),
    responseStarted: (_request, { status, headers }) =>
      print({ ...about, kind: "wire_response_started", status, headers }),
    responseChunk: (_request, text) => print({ ...about, kind: "wire_response_chunk", text }),
    responseEnded: () => print({ ...about, kind: "wire_response_ended" }),
    requestFailed: (_request, error) =>
      print({ ...about, kind: "wire_request_failed", error: describeError(error) }),
  };
  return { printer, print, read: () => output };
}

describe("createWirePrinter", () => {
  test("prints a request as method and URL, headers, then the body re-indented", () => {
    const { printer, read } = capturingPrinter();

    printer.requestSent(REQUEST);

    expect(read()).toBe(
      [
        "──▶ POST https://api.example.com/v1/messages",
        "    content-type: application/json",
        "    x-api-key: [redacted]",
        "",
        "    {",
        '      "model": "m",',
        '      "max_tokens": 1',
        "    }",
        "",
        "",
      ].join("\n"),
    );
  });

  test("prints a response as its status, headers, then the body", () => {
    const { printer, read } = capturingPrinter();

    printer.responseStarted(REQUEST, { status: 200, headers: { "request-id": "req_1" } });
    printer.responseChunk(REQUEST, '{"ok":true}');
    printer.responseEnded(REQUEST);

    expect(read()).toBe(
      ["◀── 200", "    request-id: req_1", "", "    {", '      "ok": true', "    }", "", ""].join(
        "\n",
      ),
    );
  });

  test("prints the status and headers as soon as the response starts", () => {
    const { printer, read } = capturingPrinter();

    printer.responseStarted(REQUEST, { status: 200, headers: { "request-id": "req_1" } });

    expect(read()).toBe(["◀── 200", "    request-id: req_1", "", ""].join("\n"));
  });

  test("keeps a body that is not an event stream until it ends, then re-indents it whole", () => {
    const { printer, read } = capturingPrinter();
    printer.responseStarted(REQUEST, { status: 400, headers: {} });

    printer.responseChunk(REQUEST, '{"type":"err');
    printer.responseChunk(REQUEST, 'or"}');
    expect(read()).toBe("◀── 400\n");

    printer.responseEnded(REQUEST);
    expect(read()).toBe(["◀── 400", "    {", '      "type": "error"', "    }", "", ""].join("\n"));
  });

  test("prints a body that is not JSON exactly as received", () => {
    const { printer, read } = capturingPrinter();

    printer.responseStarted(REQUEST, { status: 502, headers: {} });
    printer.responseChunk(REQUEST, "<html>\nBad Gateway\n</html>");
    printer.responseEnded(REQUEST);

    expect(read()).toBe(
      ["◀── 502", "    <html>", "    Bad Gateway", "    </html>", "", ""].join("\n"),
    );
  });

  test("leaves out the body section when there is no body", () => {
    const { printer, read } = capturingPrinter();

    printer.responseStarted(REQUEST, { status: 204, headers: { "request-id": "req_1" } });
    printer.responseEnded(REQUEST);

    expect(read()).toBe(["◀── 204", "    request-id: req_1", "", ""].join("\n"));
  });

  test("prints a failure with the error's name and message", () => {
    const { printer, read } = capturingPrinter();

    printer.requestFailed(REQUEST, new TypeError("fetch failed"));

    expect(read()).toBe("✖── no response: TypeError: fetch failed\n\n");
  });

  test("prints what arrived of a body that broke off, then says it was cut off", () => {
    const { printer, read } = capturingPrinter();

    printer.responseStarted(REQUEST, { status: 200, headers: {} });
    printer.responseChunk(REQUEST, '{"partial":');
    printer.requestFailed(REQUEST, new TypeError("terminated"));

    expect(read()).toBe(
      [
        "◀── 200",
        '    {"partial":',
        "",
        "✖── response cut off: TypeError: terminated",
        "",
        "",
      ].join("\n"),
    );
  });
});

describe("createWirePrinter: an event stream", () => {
  const STREAM = { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8" } };
  const HEAD = ["◀── 200", "    Content-Type: text/event-stream; charset=utf-8", "", ""].join("\n");

  test("prints each chunk as it arrives, exactly as received", () => {
    const { printer, read } = capturingPrinter();
    printer.responseStarted(REQUEST, STREAM);

    printer.responseChunk(REQUEST, 'event: ping\ndata: {"type": "ping"}\n\n');
    expect(read()).toBe(`${HEAD}    event: ping\n    data: {"type": "ping"}\n\n`);

    printer.responseChunk(REQUEST, "event: message_stop\n");
    expect(read()).toBe(
      `${HEAD}    event: ping\n    data: {"type": "ping"}\n\n    event: message_stop\n`,
    );
  });

  test("indents each line once when chunks split in the middle of a line", () => {
    const { printer, read } = capturingPrinter();
    printer.responseStarted(REQUEST, STREAM);

    printer.responseChunk(REQUEST, "event: pi");
    printer.responseChunk(REQUEST, "ng\nda");
    printer.responseChunk(REQUEST, "ta: {}\n");
    printer.responseChunk(REQUEST, "\nevent: x\n\n");

    expect(read()).toBe(`${HEAD}    event: ping\n    data: {}\n\n    event: x\n\n`);
  });

  test("ends with exactly one blank line, wherever the stream stopped", () => {
    const afterBlankLine = capturingPrinter();
    afterBlankLine.printer.responseStarted(REQUEST, STREAM);
    afterBlankLine.printer.responseChunk(REQUEST, "data: 1\n\n");
    afterBlankLine.printer.responseEnded(REQUEST);
    expect(afterBlankLine.read()).toBe(`${HEAD}    data: 1\n\n`);

    const midLine = capturingPrinter();
    midLine.printer.responseStarted(REQUEST, STREAM);
    midLine.printer.responseChunk(REQUEST, "data: 1");
    midLine.printer.responseEnded(REQUEST);
    expect(midLine.read()).toBe(`${HEAD}    data: 1\n\n`);
  });

  test("says a stream was cut off after the part that arrived", () => {
    const { printer, read } = capturingPrinter();
    printer.responseStarted(REQUEST, STREAM);

    printer.responseChunk(REQUEST, "event: content_block_delta\ndata: {");
    printer.requestFailed(REQUEST, new TypeError("terminated"));

    expect(read()).toBe(
      `${HEAD}    event: content_block_delta\n    data: {\n\n✖── response cut off: TypeError: terminated\n\n`,
    );
  });

  test("keeps two responses apart when their chunks interleave", () => {
    const { print, read } = capturingPrinter();
    const events: WireEvent[] = [
      { id: 3, time: 0, parent: 1, kind: "wire_response_started", ...STREAM },
      { id: 4, time: 0, parent: 2, kind: "wire_response_started", status: 200, headers: {} },
      { id: 5, time: 0, parent: 2, kind: "wire_response_chunk", text: '{"held":' },
      { id: 6, time: 0, parent: 1, kind: "wire_response_chunk", text: "data: live\n" },
      { id: 7, time: 0, parent: 2, kind: "wire_response_chunk", text: "true}" },
      { id: 8, time: 0, parent: 2, kind: "wire_response_ended" },
    ];

    for (const event of events) print(event);

    expect(read()).toBe(
      [
        "◀── 200",
        "    Content-Type: text/event-stream; charset=utf-8",
        "",
        "◀── 200",
        "    data: live",
        "    {",
        '      "held": true',
        "    }",
        "",
        "",
      ].join("\n"),
    );
  });

  test("prints a chunk that no response start announced rather than dropping it", () => {
    const { printer, read } = capturingPrinter();

    printer.responseChunk(REQUEST, "data: 1\n");

    expect(read()).toBe("    data: 1\n");
  });
});
