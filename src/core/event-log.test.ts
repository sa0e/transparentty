import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "./agent-event.ts";
import { createEventLog } from "./event-log.ts";

const chunk = (text: string): EventBody => ({ kind: "wire_response_chunk", text });

/** A clock that advances 10 ms each time it is read, starting at 1000. */
function steppingClock(): () => number {
  let now = 990;
  return () => {
    now += 10;
    return now;
  };
}

describe("append", () => {
  test("numbers events from 1 in the order they were appended and stamps each with the clock", () => {
    const log = createEventLog(steppingClock());

    const first = log.append(chunk("a"));
    const second = log.append(chunk("b"));

    expect(first).toStrictEqual({ id: 1, time: 1000, kind: "wire_response_chunk", text: "a" });
    expect(second).toStrictEqual({ id: 2, time: 1010, kind: "wire_response_chunk", text: "b" });
  });

  test("records the parent when one is given and leaves the field out otherwise", () => {
    const log = createEventLog(() => 0);

    const root = log.append(chunk("a"));
    const child = log.append(chunk("b"), root.id);

    expect("parent" in root).toBe(false);
    expect(child.parent).toBe(1);
  });

  test.each([0, 2, 99, -1, 1.5, Number.NaN])(
    "refuses parent %p, which is not an earlier event",
    (parent) => {
      const log = createEventLog(() => 0);
      log.append(chunk("a"));

      expect(() => log.append(chunk("b"), parent)).toThrow(RangeError);
      expect(log.since()).toHaveLength(1);
    },
  );

  test("gives events with the same time an order through their ids", () => {
    const log = createEventLog(() => 5);

    log.append(chunk("a"));
    log.append(chunk("b"));

    expect(log.since().map((event) => [event.id, event.time])).toEqual([
      [1, 5],
      [2, 5],
    ]);
  });
});

describe("lastId", () => {
  test("is 0 for an empty log and the newest event's id after that", () => {
    const log = createEventLog(() => 0);
    expect(log.lastId()).toBe(0);

    for (const text of ["a", "b"]) log.append(chunk(text));

    expect(log.lastId()).toBe(2);
  });
});

describe("since", () => {
  test("returns everything when no id is given, and only later events after an id", () => {
    const log = createEventLog(() => 0);
    for (const text of ["a", "b", "c"]) log.append(chunk(text));

    expect(log.since().map((event) => event.id)).toEqual([1, 2, 3]);
    expect(log.since(1).map((event) => event.id)).toEqual([2, 3]);
    expect(log.since(3)).toEqual([]);
  });

  test("returns at most `limit` events, so a reader far behind can take a piece at a time", () => {
    const log = createEventLog(() => 0);
    for (const text of ["a", "b", "c", "d"]) log.append(chunk(text));

    expect(log.since(0, 2).map((event) => event.id)).toEqual([1, 2]);
    expect(log.since(2, 1).map((event) => event.id)).toEqual([3]);
    expect(log.since(3, 5).map((event) => event.id)).toEqual([4]);
    expect(log.since(4, 1)).toEqual([]);
  });

  test("returns a copy, so a caller cannot change the log", () => {
    const log = createEventLog(() => 0);
    log.append(chunk("a"));

    (log.since() as AgentEvent[]).length = 0;

    expect(log.since()).toHaveLength(1);
  });
});

describe("subscribe", () => {
  test("tells a listener of later events only; earlier ones are read with since()", () => {
    const log = createEventLog(() => 0);
    log.append(chunk("before"));
    const seen: AgentEvent[] = [];

    const caughtUp = log.since();
    log.subscribe((event) => seen.push(event));
    log.append(chunk("after"));

    expect([...caughtUp, ...seen].map((event) => event.id)).toEqual([1, 2]);
  });

  test("stops telling a listener once it has unsubscribed", () => {
    const log = createEventLog(() => 0);
    const seen: number[] = [];
    const unsubscribe = log.subscribe((event) => seen.push(event.id));

    log.append(chunk("a"));
    unsubscribe();
    log.append(chunk("b"));

    expect(seen).toEqual([1]);
  });

  test("treats two subscriptions of the same function as two", () => {
    const log = createEventLog(() => 0);
    const seen: number[] = [];
    const listener = (event: AgentEvent): void => {
      seen.push(event.id);
    };
    const unsubscribeFirst = log.subscribe(listener);
    log.subscribe(listener);

    log.append(chunk("a"));
    unsubscribeFirst();
    log.append(chunk("b"));

    expect(seen).toEqual([1, 1, 2]);
  });

  test("lets a listener unsubscribe while it is being told", () => {
    const log = createEventLog(() => 0);
    const seen: number[] = [];
    const unsubscribe = log.subscribe((event) => {
      seen.push(event.id);
      unsubscribe();
    });

    log.append(chunk("a"));
    log.append(chunk("b"));

    expect(seen).toEqual([1]);
  });

  test("keeps the event when a listener throws, and passes the error to whoever appended", () => {
    const log = createEventLog(() => 0);
    log.subscribe(() => {
      throw new Error("listener broke");
    });

    expect(() => log.append(chunk("a"))).toThrow("listener broke");
    expect(log.since()).toHaveLength(1);
    // The log still works afterwards.
    expect(() => log.append(chunk("b"))).toThrow("listener broke");
    expect(log.since()).toHaveLength(2);
  });

  test("refuses an append made by a listener, which would reorder what later listeners see", () => {
    const log = createEventLog(() => 0);
    log.subscribe(() => {
      log.append(chunk("from a listener"));
    });

    expect(() => log.append(chunk("a"))).toThrow("A listener appended");
    expect(log.since().map((event) => event.id)).toEqual([1]);
  });
});
