/**
 * The `WireObserver` that writes what adapters report into the event log.
 *
 * Adapters pair their reports by passing the same `WireRequest` object. That
 * identity does not survive outside the process, so the recorder turns it
 * into ids: everything reported about a request is appended with the
 * request's own event as its parent.
 */

import { describeError, type EventId } from "./agent-event.ts";
import type { EventLog } from "./event-log.ts";
import type { WireObserver, WireRequest } from "./wire-observer.ts";

export function createWireRecorder(log: EventLog): WireObserver {
  const sent = new WeakMap<WireRequest, EventId>();

  /**
   * The id of the request's `wire_request_sent` event. A report about a request
   * that was never announced records the request first, late, rather than
   * losing the report or leaving it without a parent.
   */
  function exchange(request: WireRequest): EventId {
    const known = sent.get(request);
    if (known !== undefined) return known;
    const { id } = log.append({ kind: "wire_request_sent", request });
    sent.set(request, id);
    return id;
  }

  return {
    requestSent(request) {
      exchange(request);
    },
    responseStarted(request, { status, headers }) {
      log.append({ kind: "wire_response_started", status, headers }, exchange(request));
    },
    responseChunk(request, text) {
      log.append({ kind: "wire_response_chunk", text }, exchange(request));
    },
    responseEnded(request) {
      log.append({ kind: "wire_response_ended" }, exchange(request));
    },
    requestFailed(request, error) {
      log.append({ kind: "wire_request_failed", error: describeError(error) }, exchange(request));
    },
  };
}
