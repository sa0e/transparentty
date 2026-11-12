/**
 * One turn of a conversation: a prompt is taken, a provider is asked for a
 * reply to the conversation so far, and everything that happens is appended
 * to the event log.
 *
 * The conversation is not kept here. It is worked out from the log
 * (`history.ts`), and what of it is sent is chosen by `selectContext`.
 *
 * Nothing here prints or decides what the process does next. A turn that
 * fails is recorded as `reply_failed` and reported to the caller, who decides
 * what a failure means.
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
import { applyHistoryEvent, historyOf } from "./history.ts";
import type { ModelRequest, Provider } from "./provider.ts";
import { selectContext } from "./selection.ts";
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
  /** A prompt is already being answered. There is no queue yet. */
  | { readonly refused: "busy" }
  | {
      /** The id of the `prompt_submitted` event. */
      readonly accepted: EventId;
      /** Settles when the turn is over. A failed call resolves it; it does not reject for one. */
      readonly finished: Promise<TurnEnd>;
    };

/** What became of a request to stop the turn that is being answered. */
export type Cancellation =
  /** The id of the `cancel_requested` event. The turn ends soon after; its outcome is in the log. */
  | { readonly accepted: EventId }
  /** `idle`: no prompt is being answered. `stopping`: this turn was already asked to stop. */
  | { readonly refused: "idle" | "stopping" };

export type Turns = {
  /** Takes a prompt and starts answering it, unless one is being answered already. */
  submit(text: string, source: PromptSource): Submission;
  /**
   * Asks the turn that is being answered to stop, and records who asked. The
   * reply ends as `reply_cancelled`, unless it had already arrived whole.
   */
  cancel(source: CancelSource): Cancellation;
};

/** The turn that is being answered. */
type RunningTurn = {
  /** The id of its `prompt_submitted` event. */
  readonly prompt: EventId;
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
};

export function createTurns(options: TurnsOptions): Turns {
  const { log, provider, settings } = options;
  // One prompt at a time: a second one has nowhere to wait.
  let running: RunningTurn | undefined;
  // The conversation so far, kept up to date with every event the log records.
  let history = historyOf(log.since());
  log.subscribe((event) => {
    history = applyHistoryEvent(history, event);
  });

  /**
   * Asks for a reply to the conversation as it stands, the new prompt
   * included, and records everything about the call under one event that
   * names the prompt.
   */
  async function answer(turn: RunningTurn): Promise<TurnEnd> {
    const { model, maxTokens, thinking } = settings;
    const started = log.append(
      { kind: "model_call_started", model, maxTokens, thinking },
      turn.prompt,
    );
    const call = started.id;
    const { messages, sent, omitted } = selectContext(history);
    log.append({ kind: "context_selected", sent, omitted }, call);
    const request: ModelRequest = { ...settings, messages };
    try {
      let draft = EMPTY_DRAFT;
      const during = { signal: turn.controller.signal, observer: options.observe?.(call) };
      for await (const event of provider.stream(request, during)) {
        // Recorded before it is folded, so an event that breaks the fold is still on the record.
        log.append({ kind: "reply", event }, call);
        draft = applyStreamEvent(draft, event);
      }
      log.append(replyCompleted(completeReply(draft)), call);
      return { completed: true };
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
    }
  }

  return {
    submit(text, source) {
      if (running !== undefined) return { refused: "busy" };
      const { id } = log.append({ kind: "prompt_submitted", text, source });
      const turn: RunningTurn = { prompt: id, controller: new AbortController(), stop: undefined };
      running = turn;
      const finished = answer(turn).finally(() => {
        running = undefined;
      });
      return { accepted: id, finished };
    },
    cancel(source) {
      if (running === undefined) return { refused: "idle" };
      if (running.stop !== undefined) return { refused: "stopping" };
      // Recorded before the switch is thrown, so the log has the request before its effects.
      running.stop = log.append({ kind: "cancel_requested", source }, running.prompt).id;
      running.controller.abort();
      return { accepted: running.stop };
    },
  };
}
