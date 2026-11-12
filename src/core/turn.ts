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
 */

import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "./accumulator.ts";
import { describeError, type EventId, type PromptSource, replyCompleted } from "./agent-event.ts";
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

export type Turns = {
  /** Takes a prompt and starts answering it, unless one is being answered already. */
  submit(text: string, source: PromptSource): Submission;
};

export type TurnsOptions = {
  readonly log: EventLog;
  readonly provider: Provider;
  readonly settings: TurnSettings;
  /** Makes the signal that can end one call early. Asked once per turn. */
  readonly signal?: () => AbortSignal;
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
  let busy = false;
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
  async function answer(prompt: EventId): Promise<TurnEnd> {
    const { model, maxTokens, thinking } = settings;
    const call = log.append({ kind: "model_call_started", model, maxTokens, thinking }, prompt).id;
    const { messages, sent, omitted } = selectContext(history);
    log.append({ kind: "context_selected", sent, omitted }, call);
    const request: ModelRequest = { ...settings, messages };
    try {
      let draft = EMPTY_DRAFT;
      const during = { signal: options.signal?.(), observer: options.observe?.(call) };
      for await (const event of provider.stream(request, during)) {
        // Recorded before it is folded, so an event that breaks the fold is still on the record.
        log.append({ kind: "reply", event }, call);
        draft = applyStreamEvent(draft, event);
      }
      log.append(replyCompleted(completeReply(draft)), call);
      return { completed: true };
    } catch (error) {
      log.append({ kind: "reply_failed", error: describeError(error) }, call);
      return { completed: false, error };
    }
  }

  return {
    submit(text, source) {
      if (busy) return { refused: "busy" };
      const { id } = log.append({ kind: "prompt_submitted", text, source });
      busy = true;
      const finished = answer(id).finally(() => {
        busy = false;
      });
      return { accepted: id, finished };
    },
  };
}
