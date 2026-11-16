import { describe, expect, test } from "bun:test";
import { fakeClock, settled } from "../../test/fixtures/fake-clock.ts";
import { SilenceError } from "./errors.ts";
import { LONGEST_WAIT_MS, watchForSilence } from "./silence.ts";
import type { WireObserver, WireRequest } from "./wire-observer.ts";

const REQUEST: WireRequest = { method: "POST", url: "u", headers: {}, body: "{}" };
const LIMIT = 60_000;

function setup(observer?: WireObserver) {
  const clock = fakeClock();
  const turn = new AbortController();
  const watch = watchForSilence({ limitMs: LIMIT, ...clock }, turn.signal, observer);
  return { clock, turn, watch };
}

describe("watchForSilence", () => {
  test("never asks to wait longer than a timer can, for a limit of months", async () => {
    const asked: number[] = [];
    const turn = new AbortController();
    const limitMs = 9_999_999_000;
    const watch = watchForSilence(
      {
        limitMs,
        now: () => 0,
        wait: (ms) => {
          asked.push(ms);
          return new Promise(() => {});
        },
      },
      turn.signal,
    );
    await Promise.resolve();

    expect(asked).toEqual([LONGEST_WAIT_MS]);
    expect(watch.signal.aborted).toBe(false);
    turn.abort();
  });

  test("ends the attempt when nothing has arrived for the limit, and says why", async () => {
    const { clock, watch } = setup();

    await clock.advance(LIMIT - 1);
    expect(watch.signal.aborted).toBe(false);
    expect(watch.fired()).toBeUndefined();
    await clock.advance(1);

    expect(watch.signal.aborted).toBe(true);
    expect(watch.fired()).toBeInstanceOf(SilenceError);
    expect(watch.signal.reason).toBe(watch.fired());
    expect(watch.fired()).toMatchObject({
      limitMs: LIMIT,
      message: "Nothing arrived for 60 s, so the call was ended",
    });
  });

  test("starts the count again with everything that arrives", async () => {
    const { clock, watch } = setup();

    await clock.advance(LIMIT - 1);
    watch.heard();
    await clock.advance(LIMIT - 1);
    expect(watch.signal.aborted).toBe(false);
    await clock.advance(1);

    expect(watch.fired()).toBeInstanceOf(SilenceError);
  });

  test("counts the start of a response and each piece of it as an arrival, and nothing else", async () => {
    const { clock, watch } = setup();
    const { observer } = watch;

    await clock.advance(LIMIT - 1);
    observer.responseStarted(REQUEST, { status: 200, headers: {} });
    await clock.advance(LIMIT - 1);
    observer.responseChunk(REQUEST, "event: ping\n\n");
    await clock.advance(LIMIT - 1);
    expect(watch.signal.aborted).toBe(false);

    // Sending a request, and being told a response is over, are not arrivals.
    observer.requestSent(REQUEST);
    observer.responseEnded(REQUEST);
    await clock.advance(1);

    expect(watch.fired()).toBeInstanceOf(SilenceError);
  });

  test("passes every report on to the observer it wraps", () => {
    const seen: string[] = [];
    const inner: WireObserver = {
      requestSent: () => seen.push("sent"),
      responseStarted: () => seen.push("started"),
      responseChunk: (_request, text) => seen.push(`chunk ${text}`),
      responseEnded: () => seen.push("ended"),
      requestFailed: (_request, error) => seen.push(`failed ${String(error)}`),
    };
    const { observer } = setup(inner).watch;

    observer.requestSent(REQUEST);
    observer.responseStarted(REQUEST, { status: 200, headers: {} });
    observer.responseChunk(REQUEST, "x");
    observer.responseEnded(REQUEST);
    observer.requestFailed(REQUEST, "why");

    expect(seen).toEqual(["sent", "started", "chunk x", "ended", "failed why"]);
  });

  test("stops watching when told to, and leaves no wait running", async () => {
    const { clock, watch } = setup();
    expect(clock.waiting()).toBe(1);

    watch.stop();
    await settled();
    await clock.advance(LIMIT * 2);

    expect(clock.waiting()).toBe(0);
    expect(watch.signal.aborted).toBe(false);
    expect(watch.fired()).toBeUndefined();
  });

  test("is set off by the turn's own signal, without calling that silence", async () => {
    const { clock, turn, watch } = setup();
    const reason = new Error("asked to stop");

    turn.abort(reason);
    await settled();

    expect(watch.signal.aborted).toBe(true);
    expect(watch.signal.reason).toBe(reason);
    expect(watch.fired()).toBeUndefined();
    expect(clock.waiting()).toBe(0);
  });
});
