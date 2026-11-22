/**
 * What the inspector panel shows, computed from the event log: every HTTP
 * exchange with a provider, put back together from the five `wire_*` events
 * that reported it.
 *
 * Like `conversation.ts` this is a view model: `applyWireEvent` is a pure step
 * function and the list of exchanges is its fold. It holds no display text.
 */

import type { AgentEvent, ErrorDescription, EventId } from "../../src/core/agent-event.ts";
import type { WireHeaders, WireRequest } from "../../src/core/wire-observer.ts";

export type ExchangeEnd =
  | { readonly status: "open" }
  | { readonly status: "ended"; readonly time: number }
  | { readonly status: "failed"; readonly time: number; readonly error: ErrorDescription };

/** What is known of a response once its status and headers have arrived. */
export type ResponseStart = {
  readonly status: number;
  readonly headers: WireHeaders;
  readonly time: number;
};

/** One request and what came back for it, as far as it has arrived. */
export type Exchange = {
  /** The id of the `wire_request_sent` event, which the events that follow name as their parent. */
  readonly id: EventId;
  /** The model call it was sent for: the parent its event names, if it names one. */
  readonly call: EventId | undefined;
  readonly sentAt: number;
  /** The request exactly as sent. Its credentials were redacted before it reached the log. */
  readonly request: WireRequest;
  /** `undefined` until the status and headers arrive. */
  readonly response: ResponseStart | undefined;
  /**
   * The body as far as it has arrived, its pieces put end to end. One text
   * rather than a list of pieces, so a piece costs the same at the end of a
   * long reply as at its start.
   */
  readonly text: string;
  /** How many pieces the body arrived in. */
  readonly chunks: number;
  /** How many characters of body have arrived. Characters after decoding, not bytes on the network. */
  readonly characters: number;
  readonly end: ExchangeEnd;
};

export type Exchanges = {
  readonly list: readonly Exchange[];
  /** Wire events that name an exchange the log does not hold. Counted, so they do not pass unseen. */
  readonly strays: number;
};

export const EMPTY_EXCHANGES: Exchanges = { list: [], strays: 0 };

/** The exchanges after one more event. Kinds this panel does not show return them unchanged. */
export function applyWireEvent(exchanges: Exchanges, event: AgentEvent): Exchanges {
  switch (event.kind) {
    case "wire_request_sent":
      return {
        ...exchanges,
        list: [...exchanges.list, open(event.id, event.parent, event.time, event.request)],
      };
    case "wire_response_started": {
      const { status, headers, time } = event;
      return change(exchanges, event.parent, (exchange) => ({
        ...exchange,
        response: { status, headers, time },
      }));
    }
    case "wire_response_chunk":
      return change(exchanges, event.parent, (exchange) => ({
        ...exchange,
        text: exchange.text + event.text,
        chunks: exchange.chunks + 1,
        characters: exchange.characters + event.text.length,
      }));
    case "wire_response_ended":
      return change(exchanges, event.parent, (exchange) => ({
        ...exchange,
        end: { status: "ended", time: event.time },
      }));
    case "wire_request_failed":
      return change(exchanges, event.parent, (exchange) => ({
        ...exchange,
        end: { status: "failed", time: event.time, error: event.error },
      }));
    default:
      return exchanges;
  }
}

function open(
  id: EventId,
  call: EventId | undefined,
  sentAt: number,
  request: WireRequest,
): Exchange {
  return {
    id,
    call,
    sentAt,
    request,
    response: undefined,
    text: "",
    chunks: 0,
    characters: 0,
    end: { status: "open" },
  };
}

/**
 * Changes the exchange an event belongs to. Every other exchange keeps its
 * identity. It is looked for from the end, since nearly every event belongs
 * to the newest exchange.
 */
function change(
  exchanges: Exchanges,
  parent: EventId | undefined,
  alter: (exchange: Exchange) => Exchange,
): Exchanges {
  const at = exchanges.list.findLastIndex((exchange) => exchange.id === parent);
  const found = exchanges.list[at];
  if (found === undefined) return { ...exchanges, strays: exchanges.strays + 1 };
  return { ...exchanges, list: exchanges.list.with(at, alter(found)) };
}
