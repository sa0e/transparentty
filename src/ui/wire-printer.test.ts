import { describe, expect, test } from "bun:test";
import type { WireRequest } from "../core/wire-observer.ts";
import { createWirePrinter } from "./wire-printer.ts";

const REQUEST: WireRequest = {
  method: "POST",
  url: "https://api.example.com/v1/messages",
  headers: { "content-type": "application/json", "x-api-key": "[redacted]" },
  body: '{"model":"m","max_tokens":1}',
};

/** A printer whose output accumulates in a string the test can read. */
function capturingPrinter() {
  let output = "";
  const printer = createWirePrinter((text) => {
    output += text;
  });
  return { printer, read: () => output };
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

    printer.responseReceived(REQUEST, {
      status: 200,
      headers: { "request-id": "req_1" },
      body: '{"ok":true}',
    });

    expect(read()).toBe(
      ["◀── 200", "    request-id: req_1", "", "    {", '      "ok": true', "    }", "", ""].join(
        "\n",
      ),
    );
  });

  test("prints a body that is not JSON exactly as received", () => {
    const { printer, read } = capturingPrinter();

    printer.responseReceived(REQUEST, {
      status: 502,
      headers: {},
      body: "<html>\nBad Gateway\n</html>",
    });

    expect(read()).toBe(
      ["◀── 502", "    <html>", "    Bad Gateway", "    </html>", "", ""].join("\n"),
    );
  });

  test("leaves out the body section when there is no body", () => {
    const { printer, read } = capturingPrinter();

    printer.responseReceived(REQUEST, {
      status: 204,
      headers: { "request-id": "req_1" },
      body: "",
    });

    expect(read()).toBe(["◀── 204", "    request-id: req_1", "", ""].join("\n"));
  });

  test("prints a failure with the error's name and message", () => {
    const { printer, read } = capturingPrinter();

    printer.requestFailed(REQUEST, new TypeError("fetch failed"));

    expect(read()).toBe("✖── no response: TypeError: fetch failed\n\n");
  });
});
