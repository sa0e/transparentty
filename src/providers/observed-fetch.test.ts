import { describe, expect, test } from "bun:test";
import { fakeFetch, names, recordingObserver, rejection } from "../../test/fixtures/wire.ts";
import { REDACTED } from "../core/wire-observer.ts";
import { observedFetch } from "./observed-fetch.ts";
import { ABANDONED } from "./sse-stream.ts";

describe("observedFetch", () => {
  test("reports the request with its key redacted, the response's start, each piece and the end", async () => {
    const { fetch } = fakeFetch(
      () => new Response("one two", { status: 200, headers: { "request-id": "r1" } }),
    );
    const { observer, reports } = recordingObserver();

    const response = await observedFetch(fetch, observer)("http://a.test/v1/messages", {
      method: "POST",
      headers: { "x-api-key": "secret", "content-type": "application/json" },
      body: '{"a":1}',
    });
    const text = await response.text();

    expect(text).toBe("one two");
    expect(names(reports)).toEqual(["sent", "started", "chunk", "ended"]);
    expect(reports[0]).toMatchObject({
      request: {
        method: "POST",
        url: "http://a.test/v1/messages",
        headers: { "x-api-key": REDACTED, "content-type": "application/json" },
        body: '{"a":1}',
      },
    });
    expect(reports[1]).toMatchObject({
      response: { status: 200, headers: { "request-id": "r1" } },
    });
    expect(reports[2]).toMatchObject({ text: "one two" });
  });

  test("reports a failed fetch, and lets it reach the caller", async () => {
    const cause = new TypeError("fetch failed");
    const { fetch } = fakeFetch(() => Promise.reject(cause));
    const { observer, reports } = recordingObserver();

    const error = await rejection(
      observedFetch(fetch, observer)(new URL("http://a.test/v1/models")),
    );

    expect(error).toBe(cause);
    expect(names(reports)).toEqual(["sent", "failed"]);
    expect(reports[0]).toMatchObject({ request: { method: "GET", body: "" } });
  });

  test("reports a reader that stops before the end as a failure, once", async () => {
    const { fetch } = fakeFetch(() => new Response("first piece"));
    const { observer, reports } = recordingObserver();

    const response = await observedFetch(fetch, observer)("http://a.test/v1/messages");
    await response.body?.cancel("enough");

    expect(names(reports)).toEqual(["sent", "started", "failed"]);
    expect(reports[2]).toMatchObject({ error: { message: ABANDONED } });
  });
});
