/**
 * The desk: what the next request will hold, computed from the event log.
 *
 * The desk is sorted into piles by kind: what the user said, the model's
 * reasoning, its replies. A pile shows what takes up the room; the order the
 * items are sent in is kept inside each pile and is otherwise not drawn.
 *
 * Nothing here was sent. It is worked out in the page with the function the
 * agent uses when it builds a request (`selectContext`), from the same three
 * things: the history, what the user threw away, and the provider's policy
 * for reasoning. So the desk cannot disagree with what is then sent
 * (ADR-0018, ADR-0019, ADR-0020).
 *
 * Like the other view models this is a fold and holds no display text.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import {
  applyHistoryEvent,
  EMPTY_HISTORY,
  type History,
  type HistoryBlock,
  type Message,
} from "../../src/core/history.ts";
import type { ReasoningPolicy } from "../../src/core/reasoning.ts";
import {
  applyEditEvent,
  type ContextEdits,
  NO_EDITS,
  type OmissionReason,
  selectContext,
} from "../../src/core/selection.ts";

export type DeskView = {
  readonly history: History;
  readonly edits: ContextEdits;
  /** The policy of the provider that was asked last, as its model call recorded it. `undefined` before any call. */
  readonly reasoning: ReasoningPolicy | undefined;
};

export const EMPTY_DESK_VIEW: DeskView = {
  history: EMPTY_HISTORY,
  edits: NO_EDITS,
  reasoning: undefined,
};

/** The view after one more event. An event that says nothing new returns the view it was given. */
export function applyDeskEvent(view: DeskView, event: AgentEvent): DeskView {
  if (event.kind === "model_call_started") {
    return event.reasoning === view.reasoning ? view : { ...view, reasoning: event.reasoning };
  }
  const history = applyHistoryEvent(view.history, event);
  const edits = applyEditEvent(view.edits, event);
  return history === view.history && edits === view.edits ? view : { ...view, history, edits };
}

/**
 * What an item is, which decides the pile it lies in: something the user
 * said, the model's reasoning, the model's reply, or a block of a kind the
 * harness does not model.
 */
export type ItemKind = "you" | "reasoning" | "reply" | "other";

/** The piles in the order they are laid out. */
const KINDS: readonly ItemKind[] = ["you", "reasoning", "reply", "other"];

/** One item of the history: a prompt, or a block of a reply. Its id is what a removal names. */
export type DeskItem = {
  readonly id: EventId;
  readonly kind: ItemKind;
  readonly role: Message["role"];
  readonly block: HistoryBlock;
  /** How much text it holds, which is what its tile is sized by. */
  readonly characters: number;
};

/** The items of one kind that are on the desk, oldest first, and how much text they hold together. */
export type Pile = {
  readonly kind: ItemKind;
  readonly items: readonly DeskItem[];
  readonly characters: number;
};

/** An item that will not be sent, and why. */
export type OffItem = DeskItem & { readonly reason: OmissionReason };

export type Desk = {
  /** What will be sent, sorted into piles by kind. A kind with nothing on the desk has no pile. */
  readonly piles: readonly Pile[];
  /** What will not, in the order the history has it. */
  readonly off: readonly OffItem[];
  /** How many items are on the desk, and how many characters they hold together. */
  readonly items: number;
  readonly characters: number;
};

/** The desk as it stands. `undefined` until a model has been asked once: before that there is no policy to apply. */
export function deskOf(view: DeskView): Desk | undefined {
  const { history, edits, reasoning } = view;
  if (reasoning === undefined) return undefined;
  const selection = selectContext(history, { ...edits, reasoning });
  const sent = new Set(selection.sent);
  const reasons = new Map(selection.omitted.map(({ id, reason }) => [id, reason]));

  const on: DeskItem[] = [];
  const off: OffItem[] = [];
  for (const message of history.messages) {
    for (const block of message.blocks) {
      const item: DeskItem = {
        id: block.id,
        kind: kindOf(message.role, block),
        role: message.role,
        block,
        characters: sizeOf(block),
      };
      if (sent.has(block.id)) {
        on.push(item);
        continue;
      }
      // A block's own reason comes before its message's: it says more.
      const reason = reasons.get(block.id) ?? reasons.get(message.id);
      if (reason !== undefined) off.push({ ...item, reason });
    }
  }
  const piles = KINDS.map((kind): Pile => {
    const items = on.filter((item) => item.kind === kind);
    return { kind, items, characters: total(items) };
  }).filter(({ items }) => items.length > 0);
  return { piles, off, items: on.length, characters: total(on) };
}

function kindOf(role: Message["role"], block: HistoryBlock): ItemKind {
  if (block.type === "unrecognized") return "other";
  if (role === "user") return "you";
  return block.type === "thinking" ? "reasoning" : "reply";
}

function total(items: readonly DeskItem[]): number {
  return items.reduce((sum, { characters }) => sum + characters, 0);
}

/** The text a block holds. A block the harness does not model holds none it can show a size for. */
function sizeOf(block: HistoryBlock): number {
  return block.type === "unrecognized" ? 0 : block.text.length;
}

/**
 * How large an item's tile is drawn: how wide it wants to be, in pixels, and
 * how many lines of its text it shows. Both grow with the text and stop at a
 * limit, so a very long item is the largest thing on the desk without
 * covering it. An item at the limit also takes whatever room is left beside
 * it; a smaller one keeps its own size, so a short prompt stays small.
 */
export function tileShape(characters: number): { basis: number; lines: number; fills: boolean } {
  const basis = Math.min(WIDEST, NARROWEST + Math.round(characters * 0.4));
  return {
    basis,
    lines: Math.min(10, Math.max(2, Math.ceil(characters / 160))),
    fills: basis === WIDEST,
  };
}

/** The widths, in pixels, of the smallest tile, which still has to hold its heading, and of the largest. */
const NARROWEST = 140;
const WIDEST = 640;
