import { describe, expect, test } from "bun:test";
import { REDACTED, redactHeaders, silentWireObserver, type WireRequest } from "./wire-observer.ts";

describe("redactHeaders", () => {
  test("replaces credential headers and leaves the rest alone", () => {
    const headers = redactHeaders(
      Object.entries({
        "content-type": "application/json",
        "x-api-key": "secret-key",
        authorization: "Bearer secret-token",
        "x-goog-api-key": "secret-google-key",
        "anthropic-version": "2026-10-21",
      }),
    );

    expect(headers).toEqual({
      "content-type": "application/json",
      "x-api-key": REDACTED,
      authorization: REDACTED,
      "x-goog-api-key": REDACTED,
      "anthropic-version": "2026-10-21",
    });
  });

  test("matches header names without regard to case", () => {
    const headers = redactHeaders([
      ["X-Api-Key", "secret-key"],
      ["Set-Cookie", "session=abc"],
    ]);

    expect(headers).toEqual({ "X-Api-Key": REDACTED, "Set-Cookie": REDACTED });
  });

  test("accepts a fetch Headers object", () => {
    const headers = redactHeaders(new Headers({ "request-id": "req_1", cookie: "a=b" }));

    expect(headers).toEqual({ "request-id": "req_1", cookie: REDACTED });
  });
});

describe("silentWireObserver", () => {
  test("accepts every report without effect", () => {
    const request: WireRequest = { method: "POST", url: "http://x", headers: {}, body: "" };

    expect(() => {
      silentWireObserver.requestSent(request);
      silentWireObserver.responseStarted(request, { status: 200, headers: {} });
      silentWireObserver.responseChunk(request, "body");
      silentWireObserver.responseEnded(request);
      silentWireObserver.requestFailed(request, new Error("boom"));
    }).not.toThrow();
  });
});
