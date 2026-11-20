/**
 * Summaries of old turns, and pins (ADR-0032, decision 9). A run of whole
 * turns, named by the prompts that began the first and the last, is replaced
 * in what is sent by one summary, once the user accepts it. The history keeps
 * the turns; undoing the summary brings them back. A pinned item cannot be
 * summarized away. Pure: a fold the turn and the page share.
 */

import type { AgentEvent, EventId } from "./agent-event.ts";
import type { HistoryBlock } from "./history.ts";

/** A summary in force: its id is the `summary_accepted` event's. */
export type Summary = {
  readonly id: EventId;
  /** The prompts that began the first and the last turn it stands for. */
  readonly from: EventId;
  readonly to: EventId;
  readonly text: string;
};

/**
 * Relief in force (ADR-0044): a summary the harness put in place during a
 * turn, its id the `relief_applied` event's. It stands for the messages after
 * `after`, or from the start, through `through`, all but the turn's prompt,
 * which is kept whole with the summary after it.
 */
export type Relief = {
  readonly id: EventId;
  /** The id sent in the summary's place: the `relief_applied` event's, or its newest edit's. */
  readonly version: EventId;
  /** Whether it was made between rounds, or at a turn's start ahead of its prompt. */
  readonly shape: "round" | "start";
  readonly prompt: EventId;
  readonly through: EventId;
  readonly after?: EventId;
  readonly text: string;
};

/** A summary written and waiting to be accepted, by its `summary_proposed` id. */
export type Proposal = {
  /** The `summary_started` event of the call that wrote it. */
  readonly started: EventId;
  readonly conversation: EventId;
  readonly from: EventId;
  readonly to: EventId;
  readonly text: string;
};

export type SummaryState = {
  /** Each summarizing call's conversation and turns, by its `summary_started` id. */
  readonly started: ReadonlyMap<EventId, Omit<Proposal, "text" | "started">>;
  readonly proposals: ReadonlyMap<EventId, Proposal>;
  /** Each conversation's summaries in force, oldest first. */
  readonly accepted: ReadonlyMap<EventId, readonly Summary[]>;
  /** Each conversation's pinned items. */
  readonly pinned: ReadonlyMap<EventId, ReadonlySet<EventId>>;
  /** Why a summarizing call failed, by its `summary_started` id. */
  readonly failed: ReadonlyMap<EventId, string>;
  /** The proposals already accepted, which wait no more. */
  readonly taken: ReadonlySet<EventId>;
  /** Each relief asked for, by its `relief_started` id: its conversation and what it would stand for. */
  readonly reliefs: ReadonlyMap<
    EventId,
    { readonly conversation: EventId } & Omit<Relief, "id" | "version" | "text">
  >;
  /** Each conversation's reliefs in force, oldest first: the newest stands for the older ones too. */
  readonly relieved: ReadonlyMap<EventId, readonly Relief[]>;
};

export const NO_SUMMARIES: SummaryState = {
  started: new Map(),
  proposals: new Map(),
  accepted: new Map(),
  pinned: new Map(),
  failed: new Map(),
  taken: new Set(),
  reliefs: new Map(),
  relieved: new Map(),
};

export function applySummaryEvent(state: SummaryState, event: AgentEvent): SummaryState {
  switch (event.kind) {
    case "summary_started": {
      if (event.parent === undefined) return state;
      const { from, to } = event;
      const started = new Map(state.started).set(event.id, {
        conversation: event.parent,
        from,
        to,
      });
      return { ...state, started };
    }
    case "summary_proposed": {
      const begun = event.parent === undefined ? undefined : state.started.get(event.parent);
      if (begun === undefined) return state;
      const started = event.parent ?? 0;
      const proposals = new Map(state.proposals).set(event.id, {
        ...begun,
        started,
        text: event.text,
      });
      return { ...state, proposals };
    }
    case "summary_failed": {
      if (event.parent === undefined) return state;
      return { ...state, failed: new Map(state.failed).set(event.parent, event.error.message) };
    }
    case "summary_accepted": {
      const proposal = state.proposals.get(event.proposal);
      if (proposal === undefined) return state;
      const taken = new Set(state.taken).add(event.proposal);
      const { conversation, from, to } = proposal;
      const summary: Summary = { id: event.id, from, to, text: event.text };
      const accepted = new Map(state.accepted).set(conversation, [
        ...(state.accepted.get(conversation) ?? []),
        summary,
      ]);
      return { ...state, accepted, taken };
    }
    case "summary_undone": {
      const conversation = event.parent;
      if (conversation === undefined) return state;
      const kept = (state.accepted.get(conversation) ?? []).filter(
        ({ id }) => id !== event.summary,
      );
      return { ...state, accepted: new Map(state.accepted).set(conversation, kept) };
    }
    case "relief_started": {
      if (event.parent === undefined) return state;
      const { conversation, through, after, shape } = event;
      const asked = {
        conversation,
        prompt: event.parent,
        shape,
        through,
        ...(after === undefined ? {} : { after }),
      };
      return { ...state, reliefs: new Map(state.reliefs).set(event.id, asked) };
    }
    case "relief_applied": {
      const asked = event.parent === undefined ? undefined : state.reliefs.get(event.parent);
      if (asked === undefined) return state;
      const { conversation, ...stands } = asked;
      const relief: Relief = { id: event.id, version: event.id, ...stands, text: event.text };
      const relieved = [...(state.relieved.get(conversation) ?? []), relief];
      return { ...state, relieved: new Map(state.relieved).set(conversation, relieved) };
    }
    case "relief_edited":
    case "relief_undone": {
      const conversation = event.parent;
      if (conversation === undefined) return state;
      const relieved = (state.relieved.get(conversation) ?? []).flatMap((relief) =>
        relief.id !== event.relief
          ? [relief]
          : event.kind === "relief_undone"
            ? []
            : [{ ...relief, version: event.id, text: event.text }],
      );
      return { ...state, relieved: new Map(state.relieved).set(conversation, relieved) };
    }
    case "item_pinned":
    case "item_unpinned": {
      const conversation = event.parent;
      if (conversation === undefined) return state;
      const pins = new Set(state.pinned.get(conversation));
      if (event.kind === "item_pinned") pins.add(event.item);
      else pins.delete(event.item);
      return { ...state, pinned: new Map(state.pinned).set(conversation, pins) };
    }
    default:
      return state;
  }
}

/** A conversation's summaries in force, oldest first. */
export function summariesIn(state: SummaryState, conversation: EventId): readonly Summary[] {
  return state.accepted.get(conversation) ?? [];
}

/** A conversation's newest relief in force, when it has one (ADR-0044). */
export function reliefIn(state: SummaryState, conversation: EventId): Relief | undefined {
  return state.relieved.get(conversation)?.at(-1);
}

/** A conversation's pinned items. */
export function pinsIn(state: SummaryState, conversation: EventId): ReadonlySet<EventId> {
  return state.pinned.get(conversation) ?? new Set();
}

/**
 * Where a relief's messages stand in a list of messages: from `start` up to,
 * not including, `end`, and the message its summary goes after, `anchor`.
 * The anchor is the turn's prompt when it stands among them, or, for a
 * relief made at a turn's start, the prompt right after them, the summary
 * then going ahead of it; else the message
 * before them, when that is the user's or a tool's; else none, and the summary
 * goes out alone where they stood. `undefined` when a message it names is not there.
 */
export function reliefSpan(
  messages: readonly { readonly id: EventId; readonly role: string }[],
  relief: Relief,
):
  | {
      readonly start: number;
      readonly end: number;
      readonly anchor?: number;
      /** Whether the summary goes ahead of the anchor's blocks: a relief made at a turn's start. */
      readonly ahead?: true;
    }
  | undefined {
  const end = messages.findIndex(({ id }) => id === relief.through) + 1;
  const pinned =
    relief.after === undefined ? -1 : messages.findIndex(({ id }) => id === relief.after);
  if (end === 0 || (relief.after !== undefined && pinned < 0)) return undefined;
  const start = pinned + 1;
  const prompt = messages.findIndex(({ id }) => id === relief.prompt);
  if (prompt >= start && prompt < end) return { start, end, anchor: prompt };
  // At a turn's start the prompt comes right after what the summary stands for, and the summary goes ahead of it.
  if (relief.shape === "start" && prompt === end)
    return { start, end, anchor: prompt, ahead: true };
  const before = messages[start - 1];
  return before !== undefined && before.role !== "assistant"
    ? { start, end, anchor: start - 1 }
    : { start, end };
}

/**
 * Where a run of turns stands in a list of messages: from the message of the
 * prompt `from` up to, not including, the first prompt after the prompt `to`.
 * `undefined` when either prompt is not there, or `to` comes before `from`.
 */
export function turnsSpan(
  messages: readonly { readonly id: EventId; readonly role: string }[],
  from: EventId,
  to: EventId,
): { readonly start: number; readonly end: number } | undefined {
  const start = messages.findIndex(({ id, role }) => id === from && role === "user");
  const last = messages.findIndex(({ id, role }) => id === to && role === "user");
  if (start === -1 || last === -1 || last < start) return undefined;
  const next = messages.findIndex(({ role }, index) => index > last && role === "user");
  return { start, end: next === -1 ? messages.length : next };
}

/**
 * What a summarizing call is given (ADR-0032): the turns as plain text, each
 * item as the next request would send it, an edited one as its version.
 */
export function transcriptOf(
  messages: readonly { readonly role: string; readonly blocks: readonly HistoryBlock[] }[],
  textOf: (id: EventId) => string | undefined,
): string {
  const lines = messages.flatMap(({ role, blocks }) =>
    blocks.flatMap((block): string[] => {
      switch (block.type) {
        case "text":
          return [`${role === "user" ? "User" : "Assistant"}: ${textOf(block.id) ?? block.text}`];
        case "tool_call":
          return [`Assistant called ${block.name}: ${block.input}`];
        case "tool_result":
          return [`${block.name} gave:\n${textOf(block.id) ?? block.text}`];
        default:
          return [];
      }
    }),
  );
  return lines.join("\n\n");
}

/** A summarizing call of a conversation, as the page lists it: still writing, failed, or proposed and waiting. */
export type SummaryAsk =
  | {
      readonly state: "writing";
      readonly id: EventId;
      readonly from: EventId;
      readonly to: EventId;
    }
  | { readonly state: "failed"; readonly id: EventId; readonly why: string }
  | {
      readonly state: "proposed";
      readonly id: EventId;
      readonly proposal: EventId;
      readonly text: string;
    };

/** A conversation's summarizing calls that are not yet accepted, oldest first. */
export function asksIn(state: SummaryState, conversation: EventId): readonly SummaryAsk[] {
  return [...state.started].flatMap(([id, started]): SummaryAsk[] => {
    if (started.conversation !== conversation) return [];
    const why = state.failed.get(id);
    if (why !== undefined) return [{ state: "failed", id, why }];
    const proposed = [...state.proposals].find(([, proposal]) => proposal.started === id);
    if (proposed === undefined)
      return [{ state: "writing", id, from: started.from, to: started.to }];
    const [proposal, { text }] = proposed;
    return state.taken.has(proposal) ? [] : [{ state: "proposed", id, proposal, text }];
  });
}
