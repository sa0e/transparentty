/**
 * One turn of a conversation: a prompt is taken, a provider is asked for a
 * reply to the conversation so far, and everything that happens is appended
 * to the event log.
 *
 * The conversation is not kept here. It is worked out from the log
 * (`history.ts`), and what of it is sent is chosen by `selectContext`.
 *
 * A prompt is said in a conversation, which is an event of its own
 * (ADR-0021): the first the log holds, or one started here when it holds
 * none, or one split from another (`fork`). Each conversation answers one
 * prompt at a time, and several conversations can be answered at once, each
 * turn with its own switch, retries and watch for silence.
 *
 * Nothing here prints or decides what the process does next. A turn that
 * fails is recorded as `reply_failed` and reported to the caller, who decides
 * what a failure means.
 *
 * A call that fails before any of its reply arrived, in a way that may pass,
 * is sent again after a wait (`retry.ts` has the policy). Each wait is
 * recorded before it begins. Once a reply has started, a failure is final:
 * the log holds one reply per call.
 *
 * An attempt that receives nothing for too long is ended (`silence.ts`) and
 * counts as failed, like a connection that dropped.
 *
 * A turn can be stopped. It owns the switch (an `AbortController`), and the
 * switch's signal goes with every call the turn makes. Whoever wants the turn
 * stopped asks here, so the request is on the record before anything stops.
 */

import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "./accumulator.ts";
import {
  type CancelSource,
  describeError,
  type EventId,
  type PromptSource,
  replyCompleted,
} from "./agent-event.ts";
import type { EventLog } from "./event-log.ts";
import { applyHistoryEvent, firstConversation, historyOf, lineOf } from "./history.ts";
import type { ModelRequest, Provider } from "./provider.ts";
import { decideRetry, type RetryPolicy } from "./retry.ts";
import { applyEditEvent, type ContextEdits, NO_EDITS, selectContext } from "./selection.ts";
import { type SilenceOptions, watchForSilence } from "./silence.ts";
import type { WireObserver } from "./wire-observer.ts";

/** What every request of a conversation carries besides its messages. */
export type TurnSettings = Pick<ModelRequest, "model" | "maxTokens" | "system" | "thinking">;

/** How a turn ended. `error` is what was thrown, untouched, so the caller can tell a bug from a failed call. */
export type TurnEnd =
  | { readonly completed: true }
  /** Stopped on request. `cancelled` is the id of the `cancel_requested` event. */
  | { readonly completed: false; readonly cancelled: EventId }
  | { readonly completed: false; readonly error: unknown };

/** What became of a prompt that was handed in. */
export type Submission =
  /**
   * `busy`: a prompt is already being answered in that conversation; there is
   * no queue yet. `unknown_conversation`: the log holds no such conversation.
   */
  | { readonly refused: "busy" | "unknown_conversation" }
  | {
      /** The id of the `prompt_submitted` event. */
      readonly accepted: EventId;
      /** Settles when the turn is over. A failed call resolves it; it does not reject for one. */
      readonly finished: Promise<TurnEnd>;
    };

/** What became of a request to stop. */
export type Cancellation =
  /**
   * The ids of the `cancel_requested` events, one per turn asked to stop. Each
   * turn ends soon after; its outcome is in the log.
   */
  | { readonly accepted: readonly EventId[] }
  /**
   * `idle`: no prompt is being answered there. `stopping`: every turn there was
   * already asked to stop. `unknown_conversation`: the log holds no such conversation.
   */
  | { readonly refused: "idle" | "stopping" | "unknown_conversation" };

/** What became of a request to split a conversation. */
export type Fork =
  /** The id of the `conversation_started` event: the new conversation. */
  | { readonly accepted: EventId }
  /**
   * `unknown_item`: the history holds no such item in any conversation.
   * `arriving`: the reply that holds it is still arriving.
   */
  | { readonly refused: "unknown_item" | "arriving" };

export type Turns = {
  /**
   * Takes a prompt, said in the conversation named or else the first one, and
   * starts answering it, unless one is being answered there already.
   */
  submit(text: string, source: PromptSource, conversation?: EventId): Submission;
  /**
   * Asks the turn being answered in the conversation named to stop, or every
   * turn being answered when none is named, and records who asked. A reply
   * ends as `reply_cancelled`, unless it had already arrived whole.
   */
  cancel(source: CancelSource, conversation?: EventId): Cancellation;
  /**
   * Starts a conversation that takes over the line of the one `after` was said
   * in, up to and including the message that holds it. `after` is a block's id.
   */
  fork(after: EventId): Fork;
  /**
   * Takes an item of the history out of what is sent, or puts it back, and
   * records that. It shapes the next request that is built; a call that is
   * being made has already chosen what it sends. `item` is a block's id.
   */
  remove(item: EventId): ContextEdit;
  restore(item: EventId): ContextEdit;
};

/** What became of a request to remove or restore an item. */
export type ContextEdit =
  /** The id of the event that recorded it. */
  | { readonly accepted: EventId }
  /** `unknown_item`: the history holds no such item. `no_change`: it is already in that state. */
  | { readonly refused: "unknown_item" | "no_change" };

/** The turn that is being answered. */
type RunningTurn = {
  /** The id of its `prompt_submitted` event. */
  readonly prompt: EventId;
  /** The conversation the prompt was said in. */
  readonly conversation: EventId;
  /** Stops every call the turn makes. */
  readonly controller: AbortController;
  /** The id of the `cancel_requested` event, once the turn was asked to stop. */
  stop: EventId | undefined;
};

export type TurnsOptions = {
  readonly log: EventLog;
  readonly provider: Provider;
  readonly settings: TurnSettings;
  /**
   * Makes the observer for one model call's HTTP traffic, given the id of the
   * call's `model_call_started` event. Asked once per call. Without it the
   * traffic goes unrecorded.
   */
  readonly observe?: (call: EventId) => WireObserver;
  /** How a failed call is tried again. Without it, it is not. */
  readonly retry?: {
    readonly policy: RetryPolicy;
    /**
     * Settles after `ms` milliseconds, or rejects as soon as the signal is
     * set off. The core does not read the clock, so the wait is handed in.
     */
    readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
    /** A number from 0 up to, not including, 1, for spreading the waits. */
    readonly random: () => number;
  };
  /** How long an attempt may receive nothing before it is ended as failed. Without it, there is no limit. */
  readonly silence?: SilenceOptions;
};

export function createTurns(options: TurnsOptions): Turns {
  const { log, provider, settings } = options;
  // One prompt at a time in each conversation: a second one has nowhere to wait.
  const running = new Map<EventId, RunningTurn>();
  // The conversation so far, kept up to date with every event the log records.
  let history = historyOf(log.since());
  // What the user removed, and what each call sent: the rest of what decides the next request.
  let edits: ContextEdits = log.since().reduce(applyEditEvent, NO_EDITS);
  // For each call that is being made, the request sent last for it, so a retry can name the attempt it follows.
  const lastRequest = new Map<EventId, EventId>();
  log.subscribe((event) => {
    history = applyHistoryEvent(history, event);
    edits = applyEditEvent(edits, event);
    if (event.kind === "wire_request_sent" && event.parent !== undefined) {
      lastRequest.set(event.parent, event.id);
    }
  });
  // Every prompt is said in a conversation, and one that names none in the first.
  const first = firstConversation(history) ?? log.append({ kind: "conversation_started" }).id;

  /**
   * Asks for a reply to the conversation as it stands, the new prompt
   * included, and records everything about the call under one event that
   * names the prompt.
   */
  async function answer(turn: RunningTurn): Promise<TurnEnd> {
    const { model, maxTokens, thinking } = settings;
    const { reasoning } = provider;
    const started = log.append(
      { kind: "model_call_started", model, maxTokens, thinking, reasoning },
      turn.prompt,
    );
    const call = started.id;
    const line = lineOf(history, turn.conversation);
    const { messages, sent, omitted } = selectContext(line, { ...edits, reasoning });
    log.append({ kind: "context_selected", sent, omitted }, call);
    const request: ModelRequest = { ...settings, messages };
    const stop = turn.controller.signal;
    const observer = options.observe?.(call);
    /** Whether any event of the reply is in the log. From then on the call is not sent again. */
    let begun = false;
    try {
      for (let attempt = 1; ; attempt += 1) {
        // Each attempt is watched on its own: the count starts again with every request.
        const watch =
          options.silence === undefined
            ? undefined
            : watchForSilence(options.silence, stop, observer);
        const during = watch ?? { signal: stop, observer };
        try {
          let draft = EMPTY_DRAFT;
          for await (const event of provider.stream(request, during)) {
            // A piece of the reply came out of bytes that arrived, whether or not they were reported.
            watch?.heard();
            begun = true;
            // Recorded before it is folded, so an event that breaks the fold is still on the record.
            log.append({ kind: "reply", event }, call);
            draft = applyStreamEvent(draft, event);
          }
          log.append(replyCompleted(completeReply(draft)), call);
          return { completed: true };
        } catch (thrown) {
          // When the watch ended the attempt, that is why it failed, whatever the ended call threw.
          const error = watch?.fired() ?? thrown;
          const { retry } = options;
          if (retry === undefined || begun || turn.stop !== undefined) throw error;
          const decision = decideRetry(error, attempt, retry.policy, retry.random);
          if (!decision.retry) throw error;
          const after = lastRequest.get(call);
          log.append(
            {
              kind: "retry_scheduled",
              attempt: attempt + 1,
              maxAttempts: retry.policy.maxAttempts,
              waitMs: decision.waitMs,
              waitFrom: decision.waitFrom,
              error: describeError(error),
              ...(after === undefined ? {} : { after }),
            },
            call,
          );
          // A request to stop ends the wait: it rejects, and the turn ends as cancelled below.
          await retry.wait(decision.waitMs, stop);
        } finally {
          watch?.stop();
        }
      }
    } catch (error) {
      // The turn knows whether it was asked to stop, so it does not have to
      // recognize the runtime's abort error. Whatever was thrown after that
      // request, the reply ended because of it.
      if (turn.stop !== undefined) {
        log.append({ kind: "reply_cancelled", by: turn.stop }, call);
        return { completed: false, cancelled: turn.stop };
      }
      log.append({ kind: "reply_failed", error: describeError(error) }, call);
      return { completed: false, error };
    } finally {
      lastRequest.delete(call);
    }
  }

  return {
    submit(text, source, conversation = first) {
      if (!history.conversations.has(conversation)) return { refused: "unknown_conversation" };
      if (running.has(conversation)) return { refused: "busy" };
      const { id } = log.append({ kind: "prompt_submitted", text, source }, conversation);
      const turn: RunningTurn = {
        prompt: id,
        conversation,
        controller: new AbortController(),
        stop: undefined,
      };
      running.set(conversation, turn);
      const finished = answer(turn).finally(() => {
        running.delete(conversation);
      });
      return { accepted: id, finished };
    },
    cancel(source, conversation) {
      if (conversation !== undefined && !history.conversations.has(conversation)) {
        return { refused: "unknown_conversation" };
      }
      const asked =
        conversation === undefined
          ? [...running.values()]
          : [running.get(conversation)].filter((turn) => turn !== undefined);
      if (asked.length === 0) return { refused: "idle" };
      const toStop = asked.filter((turn) => turn.stop === undefined);
      if (toStop.length === 0) return { refused: "stopping" };
      // Every request is recorded before any switch is thrown, so the log has the requests before their effects.
      const accepted = toStop.map((turn) => {
        const { id } = log.append({ kind: "cancel_requested", source }, turn.prompt);
        turn.stop = id;
        return id;
      });
      for (const turn of toStop) turn.controller.abort();
      return { accepted };
    },
    fork(after) {
      const message = history.messages.find(({ blocks }) => blocks.some(({ id }) => id === after));
      if (message?.conversation === undefined) return { refused: "unknown_item" };
      if (message.role === "assistant" && message.outcome.status === "arriving") {
        return { refused: "arriving" };
      }
      const from = { conversation: message.conversation, after };
      return { accepted: log.append({ kind: "conversation_started", from }).id };
    },
    remove(item) {
      if (!isItem(item)) return { refused: "unknown_item" };
      if (edits.removed.has(item)) return { refused: "no_change" };
      return { accepted: log.append({ kind: "context_item_removed", item }).id };
    },
    restore(item) {
      if (!isItem(item)) return { refused: "unknown_item" };
      if (!edits.removed.has(item)) return { refused: "no_change" };
      return { accepted: log.append({ kind: "context_item_restored", item }).id };
    },
  };

  /** Whether the history holds an item with this id: a prompt, or a block of a reply. */
  function isItem(id: EventId): boolean {
    return history.messages.some(({ blocks }) => blocks.some((block) => block.id === id));
  }
}
