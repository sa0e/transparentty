/**
 * A watch on one attempt of a model call: when nothing has arrived for longer
 * than the limit, it ends the attempt.
 *
 * "Arrived" means bytes on the wire, a keep-alive included. A connection that
 * is slow but alive is left alone; one that has gone quiet is not. A stream
 * that sends keep-alives and nothing else is alive by this rule, and only a
 * person stops it.
 *
 * The watch ends an attempt through a switch of its own, joined with the
 * turn's, so the turn can tell its two ways of ending a call apart: asked to
 * stop, or silent for too long. The core does not read the clock, so the time
 * and the wait are handed in.
 */

import { SilenceError } from "./errors.ts";
import { silentWireObserver, type WireObserver } from "./wire-observer.ts";

export type SilenceOptions = {
  /** How long an attempt may receive nothing, in milliseconds. */
  readonly limitMs: number;
  /** Settles after `ms` milliseconds, or rejects as soon as the signal is set off. */
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
  /** The time now, in milliseconds. Only the difference between two readings is used. */
  readonly now: () => number;
};

export type SilenceWatch = {
  /** For the provider: set off when the turn is stopped, or when this watch ends the attempt. */
  readonly signal: AbortSignal;
  /** For the provider: passes every report on to the observer it wraps, and notes each arrival. */
  readonly observer: WireObserver;
  /** Notes that something arrived, so the count starts again. */
  heard(): void;
  /** The reason, once this watch has ended the attempt. */
  fired(): SilenceError | undefined;
  /** Stops watching. To be called when the attempt is over, however it ended. */
  stop(): void;
};

/** The longest a timer can wait, 2^31 - 1 milliseconds: one asked to wait longer fires at once. */
export const LONGEST_WAIT_MS = 2_147_483_647;

/**
 * Starts counting at once. `turn` is the signal that stops the whole turn;
 * `observer` is where the attempt's traffic is reported, if anywhere.
 */
export function watchForSilence(
  options: SilenceOptions,
  turn: AbortSignal,
  observer: WireObserver = silentWireObserver,
): SilenceWatch {
  const { limitMs, wait, now } = options;
  const attempt = new AbortController();
  const over = new AbortController();
  let lastHeard = now();
  let error: SilenceError | undefined;
  const heard = (): void => {
    lastHeard = now();
  };

  /** Sleeps until the limit would be reached, then looks again: something may have arrived meanwhile. */
  async function watch(): Promise<void> {
    const stopWaiting = AbortSignal.any([turn, over.signal]);
    for (;;) {
      const left = limitMs - (now() - lastHeard);
      if (left <= 0) {
        error = new SilenceError(limitMs);
        attempt.abort(error);
        return;
      }
      try {
        // No timer holds more than about 24.8 days; a longer limit is slept through in pieces.
        await wait(Math.min(left, LONGEST_WAIT_MS), stopWaiting);
      } catch {
        return; // the attempt is over, or the turn was stopped
      }
    }
  }
  void watch();

  return {
    signal: AbortSignal.any([turn, attempt.signal]),
    observer: {
      requestSent: (request) => observer.requestSent(request),
      responseStarted(request, response) {
        heard();
        observer.responseStarted(request, response);
      },
      responseChunk(request, text) {
        heard();
        observer.responseChunk(request, text);
      },
      responseEnded: (request) => observer.responseEnded(request),
      requestFailed: (request, failure) => observer.requestFailed(request, failure),
    },
    heard,
    fired: () => error,
    stop: () => over.abort(),
  };
}
