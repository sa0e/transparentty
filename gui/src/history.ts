/**
 * What the history panel shows, computed from the event log: everything that
 * was said, and for one request, which of it was sent.
 *
 * The history is core's own reading of the log (`applyHistoryEvent`), the one
 * the agent builds its requests from, so the panel cannot disagree with the
 * agent about what was said. What a request took from it is in the
 * `context_selected` event of the same model call (ADR-0013, ADR-0014).
 *
 * Like the other view models this is a fold and holds no display text.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import {
  applyHistoryEvent,
  EMPTY_HISTORY,
  firstConversation,
  type History,
  type HistoryBlock,
  lineOf,
  type Message,
} from "../../src/core/history.ts";
import type { OmissionReason } from "../../src/core/selection.ts";

/** What was chosen for one request, as its `context_selected` event recorded it. */
export type Choice = {
  /** The id of the `context_selected` event. */
  readonly id: EventId;
  /** The model call it was made for: the parent its event names, if it names one. */
  readonly call: EventId | undefined;
  readonly sent: ReadonlySet<EventId>;
  /** The items of `sent` that went out as an edited version: by item, the version's id. */
  readonly edited: ReadonlyMap<EventId, EventId>;
  readonly omitted: ReadonlyMap<EventId, OmissionReason>;
};

export type HistoryView = {
  readonly history: History;
  readonly choices: readonly Choice[];
  /** Every request sent, in order. */
  readonly requests: readonly SentRequest[];
  /** The text of every edited version, by the id of the edit that made it (ADR-0024). */
  readonly versions: ReadonlyMap<EventId, string>;
};

export type SentRequest = {
  /** The id of the `wire_request_sent` event, which the other panels know the request by. */
  readonly id: EventId;
  /** The model call it was sent for: the parent its event names, if it names one. */
  readonly call: EventId | undefined;
};

export const EMPTY_HISTORY_VIEW: HistoryView = {
  history: EMPTY_HISTORY,
  choices: [],
  requests: [],
  versions: new Map(),
};

/** The view after one more event. An event that says nothing new returns the view it was given. */
export function applyHistoryViewEvent(view: HistoryView, event: AgentEvent): HistoryView {
  switch (event.kind) {
    case "context_selected": {
      const omitted = new Map(event.omitted.map(({ id, reason }) => [id, reason]));
      const { edited = [] } = event;
      const choice: Choice = {
        id: event.id,
        call: event.parent,
        sent: new Set(event.sent),
        edited: new Map(edited.map(({ item, version }) => [item, version])),
        omitted,
      };
      return { ...view, choices: [...view.choices, choice] };
    }
    case "context_item_edited":
      return { ...view, versions: new Map(view.versions).set(event.id, event.text) };
    case "wire_request_sent":
      return { ...view, requests: [...view.requests, { id: event.id, call: event.parent }] };
    default: {
      const history = applyHistoryEvent(view.history, event);
      return history === view.history ? view : { ...view, history };
    }
  }
}

/** The choice whose marks are shown, and the request that carried it. */
export type Shown = {
  /** `undefined` when the log holds no choice for the request. */
  readonly choice: Choice | undefined;
  /** `undefined` when the newest choice has not been sent, or never was. */
  readonly request: EventId | undefined;
  /** Where the request stands among all requests, counted from 1. 0 without a request. */
  readonly position: number;
  readonly total: number;
  readonly previous: EventId | undefined;
  readonly next: EventId | undefined;
};

/**
 * What to show for the request the reader chose, or for the newest choice
 * when they chose none.
 *
 * A request and a choice belong together when they name the same model call.
 * A call that is sent more than once has several requests and one choice. A
 * request that names no call has no choice the log can point to.
 */
export function shownOf(
  view: HistoryView,
  chosen: EventId | undefined,
  conversation?: EventId,
): Shown {
  // Only the choices and requests of the conversation shown; with none shown, all of them.
  const inIt = (call: EventId | undefined) =>
    conversation === undefined ||
    (call !== undefined && view.history.callsIn.get(call) === conversation);
  const choices = view.choices.filter(({ call }) => inIt(call));
  const requests = view.requests.filter(({ call }) => inIt(call));
  const newest = choices.at(-1);
  const request =
    chosen === undefined
      ? requests.findLast((sent) => sent.call !== undefined && sent.call === newest?.call)
      : requests.find((sent) => sent.id === chosen);
  const choice =
    chosen === undefined
      ? newest
      : choices.findLast((made) => made.call !== undefined && made.call === request?.call);
  const index = request === undefined ? -1 : requests.indexOf(request);
  return {
    choice,
    request: chosen ?? request?.id,
    position: index + 1,
    total: requests.length,
    // With no request to stand on, "previous" is the newest request there is.
    previous: (index === -1 ? requests.at(-1) : requests[index - 1])?.id,
    next: index === -1 ? undefined : requests[index + 1]?.id,
  };
}

/**
 * The line the panel lists: the conversation the reader chose, or the first,
 * where a prompt that names none goes.
 */
export function shownLineOf(view: HistoryView, conversation?: EventId): History {
  return lineOf(view.history, conversation ?? firstConversation(view.history));
}

/** What a choice did with one thing in the history. */
export type Mark =
  /** `version`, when it went out as an edited version: the id of the edit that made it. */
  | { readonly status: "sent"; readonly version?: EventId }
  | { readonly status: "omitted"; readonly reason: OmissionReason }
  /** It entered the history after the choice was made. */
  | { readonly status: "newer" }
  /** It was there when the choice was made, and the choice does not mention it. */
  | { readonly status: "unrecorded" };

/** The mark of one block of a message. `undefined` when there is no choice to read it from. */
export function markOf(
  choice: Choice | undefined,
  message: Message,
  block: HistoryBlock,
): Mark | undefined {
  if (choice === undefined) return undefined;
  if (choice.sent.has(block.id)) {
    const version = choice.edited.get(block.id);
    return version === undefined ? { status: "sent" } : { status: "sent", version };
  }
  // A block's own reason comes before its message's: it says more.
  const reason = choice.omitted.get(block.id) ?? choice.omitted.get(message.id);
  if (reason !== undefined) return { status: "omitted", reason };
  return block.id > choice.id ? { status: "newer" } : { status: "unrecorded" };
}

/** The mark of a message that has no blocks to carry one. */
export function markOfEmpty(choice: Choice | undefined, message: Message): Mark | undefined {
  if (choice === undefined) return undefined;
  const reason = choice.omitted.get(message.id);
  if (reason !== undefined) return { status: "omitted", reason };
  return message.id > choice.id ? { status: "newer" } : { status: "unrecorded" };
}

/**
 * How many things in the history carry each mark, for the line under the list.
 * A thing is a block, or a message with no blocks, which carries a mark itself.
 */
export type Tally = {
  readonly items: number;
  readonly sent: number;
  readonly omitted: number;
  readonly newer: number;
};

export function tallyOf(history: History, choice: Choice | undefined): Tally {
  const tally = { items: 0, sent: 0, omitted: 0, newer: 0 };
  for (const message of history.messages) {
    const marks =
      message.blocks.length === 0
        ? [markOfEmpty(choice, message)]
        : message.blocks.map((block) => markOf(choice, message, block));
    for (const mark of marks) {
      tally.items += 1;
      if (mark !== undefined && mark.status !== "unrecorded") tally[mark.status] += 1;
    }
  }
  return tally;
}
