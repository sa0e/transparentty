/**
 * What the conversation panel shows, computed from the event log.
 *
 * This is the panel's view model: `applyAgentEvent` is a pure step function,
 * and the conversation after any number of events is their fold. It holds no
 * display text; the component words things.
 *
 * A turn is a prompt and the reply to it. A reply's events name their model
 * call, and the call names its prompt (ADR-0014), which is how a reply finds
 * its turn while another conversation's reply is arriving too. Events that
 * name no call go to the newest turn that is still open.
 *
 * A turn that used tools has a reply per round (ADR-0023): each new model
 * call for its prompt starts the next round, and the one before is kept,
 * whole, in `earlier`.
 */

import { applyStreamEvent, EMPTY_DRAFT, type ReplyDraft } from "../../src/core/accumulator.ts";
import type {
  AgentEvent,
  ErrorDescription,
  EventId,
  UsageReport,
} from "../../src/core/agent-event.ts";
import type { History, ToolResultBlock } from "../../src/core/history.ts";
import type { AssistantBlock, StopKind } from "../../src/core/reply.ts";

export type Outcome =
  | { readonly status: "arriving" }
  | {
      readonly status: "completed";
      readonly stop: StopKind;
      readonly stopReason: string;
      readonly usage: UsageReport;
    }
  | { readonly status: "failed"; readonly error: ErrorDescription }
  /** Stopped on request. What had arrived stays in the draft. */
  | { readonly status: "cancelled" };

/** An attempt that failed and is to be made again, as its `retry_scheduled` event recorded it. */
export type Retry = Pick<
  Extract<AgentEvent, { kind: "retry_scheduled" }>,
  "attempt" | "maxAttempts" | "waitMs" | "waitFrom" | "error"
>;

/** The reply of one round: its model call, what arrived, and how it ended. */
export type Round = {
  readonly call: EventId | undefined;
  readonly draft: ReplyDraft;
  readonly outcome: Outcome;
  /** For each block of the draft, by its index, the id of the event that started it: what a run names. */
  readonly starts: ReadonlyMap<number, EventId>;
  /** What the harness told the model after this round's reply, when it told it anything (ADR-0043). */
  readonly sent?: HarnessMessage;
  /** The next prompt this round's reply suggested, when it ended its turn with one (ADR-0055). */
  readonly suggested?: string;
  /** Whether this round's reply gave the session its title (ADR-0059). */
  readonly titled?: true;
  /** Relief after this round's results, when the context neared the window (ADR-0044). */
  readonly relief?: ReliefNote;
};

/**
 * Relief after a round (ADR-0044): what the harness reckoned and set it
 * against, and what came of the summary call: still writing, a summary in
 * force, or none, and why.
 */
export type ReliefNote = {
  /** The `relief_started` event's id. */
  readonly id: EventId;
  readonly reason: "ceiling" | "refused";
  /** Made between rounds, or at a turn's start, ahead of its first request. */
  readonly shape: "round" | "start";
  readonly held: number;
  readonly window: number;
  readonly ceiling: number;
  /** The prompt file it was asked with, by name. */
  readonly prompt: string;
  readonly state: "writing" | "applied" | "failed";
  /** The summary, once in force. */
  readonly text?: string;
  /** Why no summary was put in place, and the call's error when it failed. */
  readonly why?: "failed" | "empty" | "asked_for_tools" | "not_shorter";
  readonly error?: string;
};

/** A message the harness added after a reply: the prompt file it is from, and its text as sent. */
export type HarnessMessage = { readonly prompt: string; readonly text: string };

/** One prompt and the reply to it, as far as it has arrived. */
export type Turn = {
  /** The id of the event that opened the turn: its prompt's, when it has one. */
  readonly id: EventId;
  /** The newest model call made for it. `undefined` before one was started. */
  readonly call: EventId | undefined;
  /** `undefined` when the log holds a reply with no prompt before it. */
  readonly prompt: string | undefined;
  readonly draft: ReplyDraft;
  readonly outcome: Outcome;
  /** The attempts that failed before the reply, or before the failure that ended the turn. */
  readonly retries: readonly Retry[];
  /** Whether the turn is between two attempts: one failed, and the next has not been sent. */
  readonly waiting: boolean;
  /** Stream events the harness could not translate. Counted, so they do not pass unseen. */
  readonly unrecognizedEvents: number;
  /** For each block of the newest round's draft, the id of the event that started it. */
  readonly starts: ReadonlyMap<number, EventId>;
  /** What the harness told the model after the newest round's reply, if anything. */
  readonly sent: HarnessMessage | undefined;
  /** The next prompt the newest round's reply suggested, if it did (ADR-0055). */
  readonly suggested: string | undefined;
  /** Whether the newest round's reply gave the session its title (ADR-0059). */
  readonly titled: boolean;
  /** Relief after the newest round's results, if any. */
  readonly relief: ReliefNote | undefined;
  /** Relief made before the turn's first request, shown at its top (ADR-0044, increment 7). */
  readonly opening: ReliefNote | undefined;
  /** The rounds before the newest, oldest first: each asked for tools, which ran before the next. */
  readonly earlier: readonly Round[];
};

export type Conversation = {
  readonly turns: readonly Turn[];
  /** For each model call, the id of the turn it answers. */
  readonly turnOfCall: ReadonlyMap<EventId, EventId>;
};

export const EMPTY_CONVERSATION: Conversation = { turns: [], turnOfCall: new Map() };

/** The conversation after one more event. Kinds this panel does not show return it unchanged. */
export function applyAgentEvent(conversation: Conversation, event: AgentEvent): Conversation {
  switch (event.kind) {
    case "prompt_submitted":
      return { ...conversation, turns: [...conversation.turns, openTurn(event.id, event.text)] };
    case "model_call_started": {
      const prompt = event.parent;
      const at = conversation.turns.findIndex((turn) => turn.id === prompt);
      const turn = conversation.turns[at];
      if (prompt === undefined || turn === undefined) return conversation;
      // A second call for the prompt is its next round: the round before is kept as it ended.
      const next: Turn =
        turn.call === undefined
          ? { ...turn, call: event.id }
          : {
              ...turn,
              earlier: [...turn.earlier, roundOf(turn)],
              call: event.id,
              draft: EMPTY_DRAFT,
              outcome: { status: "arriving" },
              starts: new Map(),
              sent: undefined,
              suggested: undefined,
              titled: false,
              relief: undefined,
              waiting: false,
            };
      return {
        turns: conversation.turns.with(at, next),
        turnOfCall: new Map(conversation.turnOfCall).set(event.id, prompt),
      };
    }
    case "reply":
      return onTurn(conversation, event, (turn) => ({
        ...turn,
        draft: fold(turn.draft, event),
        unrecognizedEvents: turn.unrecognizedEvents + (event.event.type === "unrecognized" ? 1 : 0),
        starts:
          event.event.type === "block_start"
            ? new Map(turn.starts).set(event.event.index, event.id)
            : turn.starts,
      }));
    case "reply_completed": {
      const { stop, stopReason, usage } = event;
      return onTurn(conversation, event, (turn) => ({
        ...turn,
        outcome: { status: "completed", stop, stopReason, usage },
      }));
    }
    case "harness_message_sent": {
      const { prompt, text } = event;
      return onTurn(conversation, event, (turn) => ({ ...turn, sent: { prompt, text } }));
    }
    case "prompt_suggested":
      return onTurn(conversation, event, (turn) => ({ ...turn, suggested: event.text }));
    case "session_titled":
      return onTurn(conversation, event, (turn) => ({ ...turn, titled: true }));
    // Relief hangs under the turn's prompt, before its next call: the round it follows is the newest.
    case "relief_started": {
      const at = conversation.turns.findIndex((turn) => turn.id === event.parent);
      const turn = conversation.turns[at];
      if (turn === undefined) return conversation;
      const { id, reason, shape, held, window, ceiling, prompt } = event;
      const relief: ReliefNote = {
        id,
        reason,
        shape,
        held,
        window,
        ceiling,
        prompt,
        state: "writing",
      };
      // Before the turn's first request there is no round yet: it opens the turn.
      const next = turn.call === undefined ? { ...turn, opening: relief } : { ...turn, relief };
      return { ...conversation, turns: conversation.turns.with(at, next) };
    }
    case "relief_applied":
    case "relief_failed": {
      const at = conversation.turns.findIndex(
        (turn) => turn.relief?.id === event.parent || turn.opening?.id === event.parent,
      );
      const turn = conversation.turns[at];
      const asked = turn?.opening?.id === event.parent ? turn?.opening : turn?.relief;
      if (turn === undefined || asked === undefined) return conversation;
      const done: ReliefNote =
        event.kind === "relief_applied"
          ? { ...asked, state: "applied", text: event.text }
          : {
              ...asked,
              state: "failed",
              why: event.why,
              ...(event.error === undefined ? {} : { error: event.error.message }),
            };
      const next = asked === turn.opening ? { ...turn, opening: done } : { ...turn, relief: done };
      return { ...conversation, turns: conversation.turns.with(at, next) };
    }
    case "reply_failed":
      return onTurn(conversation, event, (turn) => ({
        ...turn,
        outcome: { status: "failed", error: event.error },
      }));
    case "retry_scheduled": {
      const { attempt, maxAttempts, waitMs, waitFrom, error } = event;
      const retry: Retry = { attempt, maxAttempts, waitMs, waitFrom, error };
      return onTurn(conversation, event, (turn) => ({
        ...turn,
        retries: [...turn.retries, retry],
        waiting: true,
      }));
    }
    case "wire_request_sent": {
      // The next attempt is on its way, so the wait is over.
      // A request under something other than a model call (a rationing, summary or relief call,
      // a list of models) is not that attempt; only a log from before parents names nothing.
      if (event.parent !== undefined && !conversation.turnOfCall.has(event.parent)) {
        return conversation;
      }
      const id = event.parent === undefined ? undefined : conversation.turnOfCall.get(event.parent);
      const at =
        id === undefined
          ? conversation.turns.length - 1
          : conversation.turns.findIndex((turn) => turn.id === id);
      const turn = conversation.turns[at];
      if (turn === undefined || !turn.waiting) return conversation;
      return { ...conversation, turns: conversation.turns.with(at, { ...turn, waiting: false }) };
    }
    case "reply_cancelled":
      return onTurn(conversation, event, (turn) => ({
        ...turn,
        outcome: { status: "cancelled" },
      }));
    default:
      return conversation;
  }
}

/** A round's blocks in the order the reply has them: the newest round's, for a turn. */
export function blocksOf(round: Pick<Round, "draft">): readonly AssistantBlock[] {
  return [...round.draft.blocks].sort(([a], [b]) => a - b).map(([, block]) => block);
}

/** Every round of a turn, oldest first, the newest last. */
export function roundsOf(turn: Turn): readonly Round[] {
  return [...turn.earlier, roundOf(turn)];
}

function roundOf({ call, draft, outcome, starts, sent, suggested, titled, relief }: Turn): Round {
  return {
    call,
    draft,
    outcome,
    starts,
    ...(sent === undefined ? {} : { sent }),
    ...(suggested === undefined ? {} : { suggested }),
    ...(titled ? { titled: true as const } : {}),
    ...(relief === undefined ? {} : { relief }),
  };
}

/**
 * What became of a call, by the id of its block: running, or ended as its
 * result says. A call with neither has not been run, or is still being written.
 */
export type ToolState =
  | { readonly state: "running" }
  | { readonly state: ToolResultBlock["ended"]; readonly text: string };

/** The state of every call that was run or skipped, read from core's own history. */
export function toolStatesOf(history: History): ReadonlyMap<EventId, ToolState> {
  const states = new Map<EventId, ToolState>();
  for (const { item } of history.runs.values()) states.set(item, { state: "running" });
  for (const message of history.messages) {
    for (const block of message.blocks) {
      if (block.type === "tool_result") {
        states.set(block.answers, { state: block.ended, text: block.text });
      }
    }
  }
  return states;
}

function openTurn(id: EventId, prompt: string | undefined): Turn {
  return {
    id,
    call: undefined,
    prompt,
    draft: EMPTY_DRAFT,
    outcome: { status: "arriving" },
    retries: [],
    waiting: false,
    unrecognizedEvents: 0,
    starts: new Map(),
    sent: undefined,
    suggested: undefined,
    titled: false,
    relief: undefined,
    opening: undefined,
    earlier: [],
  };
}

/**
 * Changes the turn of the call the event names. An event that names no call
 * the panel knows goes to the newest turn if it is open, or opens one without
 * a prompt.
 */
function onTurn(
  conversation: Conversation,
  event: AgentEvent,
  change: (turn: Turn) => Turn,
): Conversation {
  const id = event.parent === undefined ? undefined : conversation.turnOfCall.get(event.parent);
  const at = id === undefined ? -1 : conversation.turns.findIndex((turn) => turn.id === id);
  const known = conversation.turns[at];
  if (known !== undefined) {
    return { ...conversation, turns: conversation.turns.with(at, change(known)) };
  }
  const last = conversation.turns.at(-1);
  const isOpen = last !== undefined && last.outcome.status === "arriving";
  const earlier = isOpen ? conversation.turns.slice(0, -1) : conversation.turns;
  const turns = [...earlier, change(isOpen ? last : openTurn(event.id, undefined))];
  return { ...conversation, turns };
}

/**
 * The next prompt the newest turn of a line suggested (ADR-0055), for the
 * prompt box: its reply's, until a prompt comes after it. A turn a split took
 * over without its reply suggests nothing.
 */
export function suggestionOf(turns: readonly ShownTurn[]): string | undefined {
  const newest = turns.at(-1);
  return newest?.reply === true ? newest.turn.suggested : undefined;
}

/** One turn as a conversation's line shows it. */
export type ShownTurn = {
  readonly turn: Turn;
  /** Whether its reply is in the line. A split after a prompt takes the prompt over without it. */
  readonly reply: boolean;
  /** Whether it was taken over from the conversation this one was split from. */
  readonly takenOver: boolean;
};

/**
 * The turns of one conversation's line: those taken over from where it was
 * split, then those said in it. `line` is core's history read for that
 * conversation (`lineOf`). With no conversation, as in a log made before
 * conversations existed, every turn is shown; but none when the log holds
 * conversations and every one is closed.
 */
export function turnsIn(
  conversation: Conversation,
  line: History,
  shown: EventId | undefined,
): readonly ShownTurn[] {
  if (shown === undefined) {
    if (line.conversations.size > 0) return [];
    return conversation.turns.map((turn) => ({ turn, reply: true, takenOver: false }));
  }
  const prompts = new Map(
    line.messages.flatMap((message) => (message.role === "user" ? [[message.id, message]] : [])),
  );
  const replies = new Set(
    line.messages.flatMap((message) =>
      message.role === "assistant" && message.call !== undefined ? [message.call] : [],
    ),
  );
  return conversation.turns.flatMap((turn) => {
    const prompt = prompts.get(turn.id);
    if (prompt === undefined) return [];
    const takenOver = prompt.conversation !== shown;
    const reply = !takenOver || (turn.call !== undefined && replies.has(turn.call));
    return [{ turn, reply, takenOver }];
  });
}

/**
 * An event that cannot follow what the draft holds leaves the draft as it
 * was. The agent hit the same error and reports it as `reply_failed`.
 */
function fold(draft: ReplyDraft, event: Extract<AgentEvent, { kind: "reply" }>): ReplyDraft {
  try {
    return applyStreamEvent(draft, event.event);
  } catch {
    return draft;
  }
}

/** What the shell's status line shows: how many requests the server refused, and whether the session stopped being saved. */
export type Tally = {
  readonly refused: number;
  readonly unsaved: boolean;
};

export const EMPTY_TALLY: Tally = { refused: 0, unsaved: false };

/**
 * The tally after one more event. An event that changes neither count gives
 * back the same tally, so the shell is not drawn again for it.
 */
export function count(tally: Tally, event: AgentEvent): Tally {
  if (event.kind === "server_request_refused") return { ...tally, refused: tally.refused + 1 };
  if (event.kind === "session_write_failed" && !tally.unsaved) return { ...tally, unsaved: true };
  return tally;
}
