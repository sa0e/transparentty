/**
 * One turn of a conversation: a prompt is taken, a provider is asked for a
 * reply, and everything that happens is appended to the event log.
 *
 * Nothing here prints or decides what the process does next. A turn that
 * fails is recorded as `reply_failed` and reported to the caller, who decides
 * what a failure means.
 */

import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "./accumulator.ts";
import { describeError, type EventId, type PromptSource, replyCompleted } from "./agent-event.ts";
import type { EventLog } from "./event-log.ts";
import type { ModelRequest, Provider } from "./provider.ts";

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
};

export function createTurns(options: TurnsOptions): Turns {
  const { log, provider, settings } = options;
  // One prompt at a time: a second one has nowhere to wait.
  let busy = false;

  /** Asks for the reply to one prompt and records everything about the call. */
  async function answer(text: string): Promise<TurnEnd> {
    const request: ModelRequest = {
      ...settings,
      messages: [{ role: "user", blocks: [{ type: "text", text }] }],
    };
    try {
      let draft = EMPTY_DRAFT;
      for await (const event of provider.stream(request, options.signal?.())) {
        // Recorded before it is folded, so an event that breaks the fold is still on the record.
        log.append({ kind: "reply", event });
        draft = applyStreamEvent(draft, event);
      }
      log.append(replyCompleted(completeReply(draft)));
      return { completed: true };
    } catch (error) {
      log.append({ kind: "reply_failed", error: describeError(error) });
      return { completed: false, error };
    }
  }

  return {
    submit(text, source) {
      if (busy) return { refused: "busy" };
      const { id } = log.append({ kind: "prompt_submitted", text, source });
      busy = true;
      const finished = answer(text).finally(() => {
        busy = false;
      });
      return { accepted: id, finished };
    },
  };
}
