/**
 * The `WireObserver` that writes what adapters report into the event log.
 *
 * Adapters pair their reports by passing the same `WireRequest` object. That
 * identity does not survive outside the process, so the recorder turns it
 * into ids: everything reported about a request is appended with the
 * request's own event as its parent.
 */

import { describeError, type EventId } from "./agent-event.ts";
import type { RequestOutline, RequestReader } from "./context.ts";
import type { EventLog } from "./event-log.ts";
import type { WireObserver, WireRequest } from "./wire-observer.ts";

/**
 * @param read when given, every request is also recorded as an outline of what
 *   it held (`context_sent`), right after the request itself and under it.
 * @param under the event every request this recorder is told of belongs under:
 *   the model call it was sent for. A recorder is made for one call.
 */
export function createWireRecorder(
  log: EventLog,
  read?: RequestReader,
  under?: EventId,
): WireObserver {
  const sent = new WeakMap<WireRequest, EventId>();

  /**
   * The id of the request's `wire_request_sent` event. A report about a request
   * that was never announced records the request first, late, rather than
   * losing the report or leaving it without a parent.
   */
  function exchange(request: WireRequest): EventId {
    const known = sent.get(request);
    if (known !== undefined) return known;
    const { id } = log.append({ kind: "wire_request_sent", request }, under);
    sent.set(request, id);
    if (read !== undefined) log.append({ kind: "context_sent", ...outline(read, request) }, id);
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

/** A reader that fails must not stop the request it was asked to describe. The failure is recorded instead. */
function outline(read: RequestReader, request: WireRequest): RequestOutline {
  try {
    return read(request);
  } catch (error) {
    return { settings: [], items: [], unread: describeError(error).message };
  }
}
