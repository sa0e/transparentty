import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { applyWireEvent, EMPTY_EXCHANGES, type Exchanges } from "./exchanges.ts";

const REQUEST = {
  method: "POST",
  url: "https://api.example/v1/messages",
  headers: { "x-api-key": "[redacted]" },
  body: '{"model":"m"}',
};

/** Gives each body the id of its position, counted from 1, and a time of 100 per id. */
function fold(...bodies: (EventBody & { parent?: number })[]): Exchanges {
  return bodies
    .map((body, index) => ({ ...body, id: index + 1, time: (index + 1) * 100 }) as AgentEvent)
    .reduce(applyWireEvent, EMPTY_EXCHANGES);
}

describe("applyWireEvent", () => {
  test("opens an exchange for a request, with nothing received yet", () => {
    const { list } = fold({ kind: "wire_request_sent", request: REQUEST });

    expect(list).toEqual([
      {
        id: 1,
        call: undefined,
        sentAt: 100,
        request: REQUEST,
        response: undefined,
        chunks: [],
        characters: 0,
        end: { status: "open" },
      },
    ]);
  });

  test("puts a whole exchange back together from its five kinds of event", () => {
    const { list, strays } = fold(
      { kind: "wire_request_sent", request: REQUEST },
      { kind: "wire_response_started", status: 200, headers: { "content-type": "x" }, parent: 1 },
      { kind: "wire_response_chunk", text: "event: a\n", parent: 1 },
      { kind: "wire_response_chunk", text: "data: {}\n\n", parent: 1 },
      { kind: "wire_response_ended", parent: 1 },
    );

    expect(list[0]).toMatchObject({
      response: { status: 200, headers: { "content-type": "x" }, time: 200 },
      chunks: ["event: a\n", "data: {}\n\n"],
      characters: 19,
      end: { status: "ended", time: 500 },
    });
    expect(strays).toBe(0);
  });

  test("keeps what arrived when an exchange fails part-way", () => {
    const error = { name: "NetworkError", message: "The connection was closed" };
    const { list } = fold(
      { kind: "wire_request_sent", request: REQUEST },
      { kind: "wire_response_started", status: 200, headers: {}, parent: 1 },
      { kind: "wire_response_chunk", text: "half", parent: 1 },
      { kind: "wire_request_failed", error, parent: 1 },
    );

    expect(list[0]?.chunks).toEqual(["half"]);
    expect(list[0]?.end).toEqual({ status: "failed", time: 400, error });
  });

  test("records a request that fails before any response", () => {
    const error = { name: "NetworkError", message: "Could not connect" };
    const { list } = fold(
      { kind: "wire_request_sent", request: REQUEST },
      { kind: "wire_request_failed", error, parent: 1 },
    );

    expect(list[0]?.response).toBeUndefined();
    expect(list[0]?.end.status).toBe("failed");
  });

  test("gives each event to the exchange it names, when two overlap", () => {
    const { list } = fold(
      { kind: "wire_request_sent", request: REQUEST },
      { kind: "wire_request_sent", request: { ...REQUEST, body: "second" } },
      { kind: "wire_response_chunk", text: "for the second", parent: 2 },
      { kind: "wire_response_chunk", text: "for the first", parent: 1 },
    );

    expect(list.map((exchange) => exchange.chunks)).toEqual([
      ["for the first"],
      ["for the second"],
    ]);
  });

  test("leaves the other exchanges as the very same objects", () => {
    const before = fold(
      { kind: "wire_request_sent", request: REQUEST },
      { kind: "wire_request_sent", request: REQUEST },
    );

    const after = applyWireEvent(before, {
      id: 3,
      time: 300,
      kind: "wire_response_ended",
      parent: 2,
    });

    expect(after.list[0]).toBe(before.list[0] as (typeof before.list)[number]);
    expect(after.list[1]).not.toBe(before.list[1]);
  });

  test("counts a wire event that names no exchange in the log", () => {
    const { list, strays } = fold(
      { kind: "wire_response_chunk", text: "lost", parent: 9 },
      { kind: "wire_response_ended" },
    );

    expect(list).toEqual([]);
    expect(strays).toBe(2);
  });

  test("returns the same value for an event of another kind", () => {
    const before = fold({ kind: "wire_request_sent", request: REQUEST });

    const after = applyWireEvent(before, {
      id: 2,
      time: 200,
      kind: "prompt_submitted",
      text: "hi",
      source: "client",
    });

    expect(after).toBe(before);
  });
});
