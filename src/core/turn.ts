/**
 * One turn of a conversation: a prompt is taken, a provider is asked for a
 * reply to the conversation so far, and everything that happens is appended
 * to the event log.
 *
 * The conversation is not kept here. It is worked out from the log
 * (`history.ts`), and what of it is sent is chosen by `selectContext`.
 *
 * A prompt is said in a conversation, which is an event of its own
 * (ADR-0021): the one it names, or else the first the log holds, or else one
 * started for it with the first provider. Nothing is started before a prompt
 * or a `start` asks (ADR-0028), so a run can open with no conversation. Each conversation answers one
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
 * switch's signal goes with every call the turn makes and every tool it runs.
 * Whoever wants the turn stopped asks here, so the request is on the record
 * before anything stops.
 *
 * A turn is a loop (ADR-0023). While a reply completes asking for tools, its
 * calls are run one after another, each run recorded under the call whose
 * reply asked, and the conversation is sent again with the results. It ends
 * when a reply asks for nothing more, when the turn is stopped, or when the
 * prompt has made as many model calls as one prompt may.
 */

import { applyStreamEvent, completeReply, EMPTY_DRAFT, parseInput } from "./accumulator.ts";
import {
  type Agent,
  type Answerer,
  type CancelSource,
  describeError,
  type EventBody,
  type EventId,
  type PromptSource,
  type ProviderOffer,
  replyCompleted,
} from "./agent-event.ts";
import { type CacheLifetime, cacheMarkersOf } from "./cache.ts";
import { type Effort, effortFor } from "./effort.ts";
import { ApiError } from "./errors.ts";
import type { EventLog } from "./event-log.ts";
import {
  applyHistoryEvent,
  effortOf,
  firstConversation,
  type HistoryBlock,
  hasMemory,
  historyOf,
  lifetimeOf,
  lineOf,
  type Message,
  rationingOf,
  type SystemPrompt,
  systemKey,
  toolsOfferedIn,
} from "./history.ts";
import { mask, maskable, type Secret } from "./mask.ts";
import { applyModelsEvent, listedModel, NO_MODEL_LISTS } from "./models.ts";
import type { ModelRequest, Provider } from "./provider.ts";
import {
  type Answered,
  type AnswerProblem,
  problemOfAnswers,
  type Question,
  type QuestionAnswer,
} from "./question.ts";
import {
  ceilingOf,
  charactersOf,
  fittedOutput,
  reckonRequest,
  tokensOf,
  withAfter,
} from "./relief.ts";
import type { StopKind } from "./reply.ts";
import { decideRetry, type RetryPolicy } from "./retry.ts";
import {
  agentRules,
  argumentFromAsk,
  type NoRule,
  problemsOf,
  type Rule,
  type RuleBook,
  ruleBook,
  type Target,
} from "./rules.ts";
import {
  applyEditEvent,
  type EditRecord,
  EMPTY_EDIT_RECORD,
  editsIn,
  isEditable,
  selectContext,
  textInForce,
} from "./selection.ts";
import { replyEndOf } from "./session-title.ts";
import { type SilenceOptions, watchForSilence } from "./silence.ts";
import {
  applySummaryEvent,
  NO_SUMMARIES,
  pinsIn,
  reliefIn,
  summariesIn,
  transcriptOf,
  turnsSpan,
} from "./summary.ts";
import {
  OUTPUT_LIMIT_PROMPT,
  RATION_FLOOR,
  RELIEF_PROMPT,
  RELIEF_START_PROMPT,
  rationInput,
  SESSION_TITLE_PROMPT,
} from "./system-prompt.ts";
import {
  type Delegated,
  offersOf,
  type PreparedCall,
  type Preview,
  prepareToolCall,
  previewPreparedCall,
  type Ran,
  type RunContext,
  runPreparedCall,
  type Tool,
} from "./tool.ts";
import type { WireObserver } from "./wire-observer.ts";

/** How many subagents one boss may have running at once (ADR-0039, decision 8). */
export const SUBAGENTS_AT_ONCE = 4;

/** What every request carries besides its model and its messages. */
export type TurnSettings = Pick<ModelRequest, "maxTokens" | "system">;

/** A provider a conversation can be answered by, with the model it is asked for (ADR-0022). */
export type ProviderChoice = {
  readonly provider: Provider;
  readonly model: string;
  /** How long an attempt may receive nothing before it is ended as failed. Without it, there is no limit. */
  readonly silence?: SilenceOptions;
};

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
   * `provider_not_set_up`: the conversation is answered by a provider this
   * run has not set up; a split that names one goes on (ADR-0027).
   * `no_provider`: the run has no provider set up at all (ADR-0049).
   * `closed`: the conversation is closed for good.
   */
  | {
      readonly refused:
        | "busy"
        | "unknown_conversation"
        | "provider_not_set_up"
        | "unknown_prompt"
        | "no_provider"
        | "closed";
    }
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
   * `unknown_item`: no line holds such an item, or not the one named.
   * `arriving`: the reply that holds it is still arriving.
   * `unknown_conversation`: the log holds no such conversation.
   * `unknown_provider`: no provider of the name given is set up.
   * `unknown_model`: the model named is neither the one set up for its
   * provider nor one the provider's newest list in the log holds.
   * `provider_not_set_up`: none is named, and the conversation's own is not set up.
   * `unknown_effort`: the model's newest list does not give the effort named (ADR-0037).
   * `no_provider`: the run has no provider set up at all (ADR-0049).
   * `closed`: the conversation is closed for good.
   */
  | {
      readonly refused:
        | "no_provider"
        | "closed"
        | "unknown_item"
        | "arriving"
        | "unknown_conversation"
        | "unknown_provider"
        | "unknown_model"
        | "unknown_effort"
        | "provider_not_set_up"
        | "unknown_prompt"
        | AgentRefusal;
    };

export type Turns = {
  /**
   * Takes a prompt, said in the conversation named, or else the first one, or
   * else one started for it with the first provider, and starts answering it,
   * unless one is being answered there already. `beforeRecord` runs once the
   * prompt is taken, before anything of it is recorded: the composition root
   * begins the session there, so a refused prompt begins none (ADR-0028).
   */
  submit(
    text: string,
    source: PromptSource,
    conversation?: EventId,
    beforeRecord?: () => void,
  ): Submission;
  /**
   * Asks the turn being answered in the conversation named to stop, or every
   * turn being answered when none is named, and records who asked. A reply
   * ends as `reply_cancelled`, unless it had already arrived whole.
   */
  cancel(source: CancelSource, conversation?: EventId): Cancellation;
  /**
   * Starts a conversation that takes over the line of the one named, or else
   * the one `after` was said in, up to and including the message that holds
   * it, together with what was thrown away of that beginning there. `after`
   * is a block's id. It is answered by the provider named, or else by the
   * one that answers its origin.
   */
  fork(
    after: EventId,
    conversation?: EventId,
    provider?: string,
    model?: string,
    prompt?: string,
    /** A profile, whose prompt is taken, and its preferred provider and model when neither is named. */
    agent?: string,
    /** The effort it works at; without it, its origin's, as far as its model takes it (ADR-0037). */
    effort?: Effort,
  ): Fork;
  /**
   * Starts a conversation from nothing, answered by the provider named, or
   * else by the first, with the model named, or else the one set up for it;
   * or as the profile named, by its prompt, and by its preferred provider
   * and model when neither is named. `beforeRecord` runs once the start is
   * accepted, before it is recorded, as for `submit`.
   */
  start(
    provider?: string,
    model?: string,
    prompt?: string,
    agent?: string,
    effort?: Effort,
    beforeRecord?: () => void,
  ): Start;
  /**
   * Takes an item out of what the conversation named, or else the first,
   * sends, or puts it back, and records that. It shapes that conversation's
   * next request; a call that is being made has already chosen what it sends.
   * `item` is a block's id, and must be in the conversation's line.
   */
  remove(item: EventId, conversation?: EventId): ContextEdit;
  /**
   * Sets how long a conversation's start is to be kept, the first one when
   * none is named (ADR-0031, decision 2), from its next request on.
   */
  setCache(
    lifetime: CacheLifetime,
    conversation?: EventId,
  ): { readonly accepted: EventId } | { readonly refused: "unknown_conversation" | "no_change" };
  /**
   * Sets the effort a conversation works at, the first one when none is
   * named (ADR-0037), from its next request on: a level its model's newest
   * list gives.
   */
  setEffort(
    effort: Effort,
    conversation?: EventId,
  ):
    | { readonly accepted: EventId }
    | {
        readonly refused: "unknown_conversation" | "unknown_effort" | "no_change" | "no_provider";
      };
  /**
   * Gives a conversation the name, or takes its name away with the empty
   * one; while it answers too, since nothing it sends changes.
   */
  rename(
    conversation: EventId,
    name: string,
  ):
    | { readonly accepted: EventId }
    | { readonly refused: "unknown_conversation" | "closed" | "no_change" };
  /**
   * Closes a conversation for good, and with it every subagent it started,
   * then stops a turn any of them is answering. A subagent's boss reads that
   * it was closed.
   */
  close(
    conversation: EventId,
  ): { readonly accepted: EventId } | { readonly refused: "unknown_conversation" | "closed" };
  /**
   * Switches a conversation's rationing on or off, the first one when none is
   * named (ADR-0032), by the provider and model named, or else its own.
   */
  /**
   * Asks the conversation's rationing model, or else its own, for a summary
   * of the whole turns from the prompt `from` through the turn of the prompt
   * `to` (ADR-0032). It is proposed, and sent only once accepted.
   */
  summarize(from: EventId, to: EventId, conversation?: EventId): SummaryChange;
  /** Accepts a proposed summary, as written or with the text given. */
  acceptSummary(proposal: EventId, text?: string): SummaryChange;
  /** Undoes a summary in force: its turns are sent again. */
  undoSummary(summary: EventId, conversation?: EventId): SummaryChange;
  /** Changes the text of the relief in force, between turns (ADR-0044): a new version, sent in its place. */
  editRelief(relief: EventId, text: string, conversation?: EventId): SummaryChange;
  /** Undoes the relief in force: what it stood for is sent again, or the relief before it. */
  undoRelief(relief: EventId, conversation?: EventId): SummaryChange;
  /** Pins an item, so no summary may stand for it, or lets it go. */
  pin(item: EventId, pinned: boolean, conversation?: EventId): SummaryChange;
  setRationing(
    on: boolean,
    conversation?: EventId,
    provider?: string,
    model?: string,
  ):
    | { readonly accepted: EventId }
    | {
        readonly refused:
          | "unknown_conversation"
          | "unknown_provider"
          | "unknown_model"
          | "no_provider";
      };
  restore(item: EventId, conversation?: EventId): ContextEdit;
  /**
   * Changes the text of an item in what the conversation named, or else the
   * first, sends, or puts its original back, and records that (ADR-0024).
   * Only between turns: refused while that conversation is answering. `item`
   * is a prompt, a reply's text or a tool result in the conversation's line.
   */
  edit(item: EventId, text: string, conversation?: EventId): ContextEdit;
  revert(item: EventId, conversation?: EventId): ContextEdit;
  /**
   * Answers a wait for permission, named by its `permission_asked` event, and
   * records the answer (ADR-0025, decision 1). Refused as `not_waiting` when
   * no such wait is open: it was answered, its turn was stopped, or there is none.
   */
  allow(ask: EventId): Answering;
  deny(ask: EventId, text?: string): Answering;
  /**
   * Answers the questions an `ask_user` run waits on, named by their
   * `question_asked` event, one answer per question, and records them
   * (ADR-0038). Refused as `not_waiting` when no such wait is open, or as
   * the first way the answers do not fit their questions.
   */
  answer(question: EventId, answers: readonly QuestionAnswer[]): QuestionAnswering;
  /** Whether any conversation is answering a prompt, a wait for permission or for answers included. */
  busy(): boolean;
  /**
   * Allows the call that waits, and makes a rule from it for the rest of the
   * run (ADR-0026, decision 2): for a file, its folder; for a command, the
   * `words` given, which must begin it. Refused, with the wait left open,
   * when no such rule can be made.
   */
  alwaysAllow(ask: EventId, words?: string): Answering;
};

/** What became of an answer to a wait for permission. */
export type Answering =
  | { readonly accepted: EventId }
  | { readonly refused: "not_waiting" | NoRule };

/** What became of answers to questions: the id of their `question_answered`, or why they were refused. */
export type QuestionAnswering =
  | { readonly accepted: EventId }
  | { readonly refused: "not_waiting" | AnswerProblem };

/** How a wait for permission ended. */
type Answer =
  | { readonly answer: "allow" }
  | { readonly answer: "deny"; readonly by: "client" | "nobody"; readonly text?: string }
  | { readonly answer: "deny"; readonly by: "rule"; readonly rule: string; readonly text?: string }
  | { readonly answer: "stopped" };

/** What became of a request to start a conversation from nothing. */
export type Start =
  /** The id of the `conversation_started` event: the new conversation. */
  | { readonly accepted: EventId }
  /** `unknown_provider`, `unknown_model`, `unknown_effort` and `no_provider` as for a split. */
  | {
      readonly refused:
        | "no_provider"
        | "unknown_provider"
        | "unknown_model"
        | "unknown_effort"
        | "unknown_prompt"
        | AgentRefusal;
    };

/**
 * `unknown_agent`: neither agents folder holds one of that name.
 * `unusable_agent`: its definition does not fit (ADR-0030, decision 13).
 */
export type AgentRefusal = "unknown_agent" | "unusable_agent";

/**
 * What became of a request about summaries and pins (ADR-0032). `busy`: the
 * conversation is answering. `unknown_item`: no such prompt, item, proposal
 * or summary there. `pinned`: a pinned item stands in the turns. `no_change`:
 * already so. `unknown_prompt`: no summarizing prompt can be read.
 * `no_provider`: no provider is set up to write a summary (ADR-0049).
 */
export type SummaryChange =
  | { readonly accepted: EventId }
  | {
      readonly refused:
        | "no_provider"
        | "busy"
        | "unknown_conversation"
        | "unknown_item"
        | "pinned"
        | "no_change"
        | "unknown_prompt";
    };

/** What became of a request to remove, restore, edit or revert an item. */
export type ContextEdit =
  /** The id of the event that recorded it. */
  | { readonly accepted: EventId }
  /**
   * `unknown_item`: the conversation's line holds no such item. `no_change`:
   * it is already in that state, or already has that text. `unknown_conversation`:
   * the log holds no such conversation. For an edit only, `busy`: that
   * conversation is answering; `not_editable`: the item is reasoning or a call.
   */
  | {
      readonly refused:
        | "unknown_item"
        | "no_change"
        | "unknown_conversation"
        | "busy"
        | "not_editable";
    };

/** The turn that is being answered. */
type RunningTurn = {
  /** The id of its `prompt_submitted` event. */
  readonly prompt: EventId;
  /** The conversation the prompt was said in. */
  readonly conversation: EventId;
  /** Who gave the prompt: a boss's is `agent`, and its turn suggests no next prompt (ADR-0055). */
  readonly source: PromptSource;
  /** Stops every call the turn makes. */
  readonly controller: AbortController;
  /** The id of the `cancel_requested` event, once the turn was asked to stop. */
  stop: EventId | undefined;
  /** Settles when the turn's last questions are answered or stopped, so the next call's wait after them. */
  asking: Promise<unknown>;
  /** Whether relief at the ceiling gave no summary this turn; it is not asked for again until a refusal (ADR-0044). */
  reliefFailed: boolean;
  /** Whether a refusal for length has already brought relief this turn; a second ends the turn. */
  relievedAfterRefusal: boolean;
};

/** A value as it is, or a function that gives it as it stands now, asked each time it is needed. */
export type Live<T> = T | (() => T);

function current<T>(value: Live<T>): T {
  return typeof value === "function" ? (value as () => T)() : value;
}

export type TurnsOptions = {
  readonly log: EventLog;
  /**
   * Every provider a conversation can be answered by. The first answers a
   * conversation that names none. With none, everything that would ask a
   * model is refused as `no_provider` (ADR-0049, decision 10).
   */
  readonly providers: Live<readonly ProviderChoice[]>;
  readonly settings: TurnSettings;
  /**
   * Makes the observer for one model call's HTTP traffic, given the id of the
   * call's `model_call_started` event and the name of the provider asked.
   * Asked once per call. Without it the traffic goes unrecorded.
   */
  readonly observe?: (call: EventId, provider: string) => WireObserver;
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
  /** The tools every request offers. Without them, a turn is one request and one reply. */
  readonly tools?: Live<readonly Tool[]>;
  /** Values no result may carry, masked before a result is recorded; see `maskable`. */
  readonly secrets?: Live<readonly Secret[]>;
  /**
   * How many model calls one prompt may make, 1 or more. Without it there is
   * no limit, and only a stop ends a turn that keeps asking for tools (ADR-0043).
   */
  readonly maxRounds?: Live<number | undefined>;
  /**
   * Whether a client can answer a wait for permission. Without one, a call
   * whose tool does not only read is denied at once (ADR-0004).
   */
  readonly canAsk?: boolean;
  /**
   * The rules every call of the run is offered before it waits (ADR-0026).
   * None when not given, so every call that does not only read is asked about.
   *
   * @throws {SyntaxError} from `createTurns` when a rule's path is not a glob.
   */
  readonly rules?: readonly Rule[];
  /**
   * The system prompt of a conversation about to start (ADR-0030): the prompt
   * named, or else the default, with the project's instructions, part by
   * part; `undefined` when no prompt of that name can be read. Without it, a
   * conversation has no system prompt, and naming one is refused.
   */
  readonly systemPrompt?: (prompt: string | undefined, agent?: Agent) => SystemPrompt | undefined;
  /**
   * An agent by name, as its definition is read now (ADR-0030, decision 6):
   * `unusable_agent` when it does not fit, `undefined` when there is none.
   * Without it, naming an agent is refused as `unknown_agent`.
   */
  readonly agent?: (name: string) => Agent | "unusable_agent" | undefined;
  /**
   * What a rationing call is told (ADR-0032, decision 6), read when it is
   * made; without it, or when it gives none, nothing is rationed.
   */
  readonly rationPrompt?: () => string | undefined;
  /** What a summarizing call is told (ADR-0032, decision 9); without it, nothing is summarized. */
  readonly summaryPrompt?: () => string | undefined;
  /**
   * What the harness tells a model whose reply reached its output limit
   * (ADR-0043, decision 7), read when it is needed; without it, or when it
   * gives no text, such a reply ends its turn.
   */
  readonly outputLimitPrompt?: () => string | undefined;
  /**
   * What the harness asks the conversation's own model for when a turn's
   * context nears the window (ADR-0044, decision 6), read when it is needed;
   * without it, or when it gives no text, no relief is asked for.
   */
  readonly reliefPrompt?: () => string | undefined;
  /** What it asks with at a turn's start, when there is no newest round to keep (increment 7). */
  readonly reliefStartPrompt?: () => string | undefined;
  /**
   * What asks a new session's first agent for the session's title (ADR-0059):
   * its text and the file it was read from, if it is not the program's own,
   * read when such an agent starts; without it, or when it gives none, no
   * agent is asked.
   */
  readonly titlePrompt?: () => { readonly file?: string; readonly text: string } | undefined;
  /**
   * Reads a provider's list of models again, recorded as `models_asked`
   * with `request` under the event given, and settles once its answer is in
   * the log (ADR-0044). Asked before each request to a provider whose
   * windows change; without it, the list stays as it was.
   */
  readonly rereadModels?: (provider: Provider, under: EventId) => Promise<void>;
};

/** Whether a turn's request was refused as longer than the model's window (ADR-0044). */
function refusedForWindow(end: TurnEnd): boolean {
  return !end.completed && "error" in end && end.error instanceof ApiError && end.error.window;
}

/** How many times one turn may answer a reply cut off by its output limit (ADR-0043, decision 7). */
export const MAX_CONTINUATIONS = 3;

export function createTurns(options: TurnsOptions): Turns {
  const { log, settings } = options;
  // Asked each time, so a provider, a tool or a limit saved from the page counts from the next call (ADR-0049).
  const providersNow = (): readonly ProviderChoice[] => current(options.providers);
  const toolsNow = (): readonly Tool[] => current(options.tools ?? []);
  // Asked each time a value is masked, so a key saved while the harness runs is masked from then on (ADR-0049).
  const secretsNow = (): readonly Secret[] => maskable(current(options.secrets ?? []));
  const canAsk = options.canAsk ?? false;
  // The file's rules, then those Always allow makes, which last until the program stops.
  const fromFile = options.rules ?? [];
  const forTheRun: Rule[] = [];
  let rules = ruleBook(fromFile);
  // The waits for permission that are open, by the id of their `permission_asked` event,
  // each with what a rule made from it would be about.
  const waits = new Map<
    EventId,
    {
      readonly settle: (answer: Answer) => void;
      readonly name: string;
      readonly target: Target | undefined;
    }
  >();
  // The questions that wait for answers, by the id of their `question_asked` event (ADR-0038).
  const questions = new Map<
    EventId,
    {
      readonly asked: readonly Question[];
      readonly settle: (answers: readonly QuestionAnswer[] | undefined) => void;
    }
  >();
  // How many subagents each boss has running, and the calls that wait for a place (ADR-0039, decision 8).
  const places = new Map<EventId, { running: number; readonly waiting: (() => void)[] }>();
  // One prompt at a time in each conversation: a second one has nowhere to wait.
  const running = new Map<EventId, RunningTurn>();
  // The conversation so far, kept up to date with every event the log records.
  let history = historyOf(log.since());
  // What the user removed, and what each call sent: the rest of what decides the next request.
  let edits: EditRecord = log.since().reduce(applyEditEvent, EMPTY_EDIT_RECORD);
  // The summaries in force and the pins of each conversation (ADR-0032).
  let summaries = log.since().reduce(applySummaryEvent, NO_SUMMARIES);
  // What each provider listed of its models, which a conversation may be started with (ADR-0029).
  let lists = log.since().reduce(applyModelsEvent, NO_MODEL_LISTS);
  // For each call that is being made, the request sent last for it, so a retry can name the attempt it follows.
  const lastRequest = new Map<EventId, EventId>();
  // What each conversation last read or wrote of each file, by the path its links lead to
  // (ADR-0025, decision 4). A split starts with nothing: its model must read again.
  const seenBy = new Map<EventId, Map<string, string>>();
  log.subscribe((event) => {
    history = applyHistoryEvent(history, event);
    edits = applyEditEvent(edits, event);
    summaries = applySummaryEvent(summaries, event);
    lists = applyModelsEvent(lists, event);
    if (
      event.kind === "tool_run_finished" &&
      event.seen !== undefined &&
      event.parent !== undefined
    ) {
      const run = history.runs.get(event.parent);
      const conversation = run === undefined ? undefined : history.callsIn.get(run.call);
      if (conversation !== undefined) {
        const seen = seenBy.get(conversation) ?? new Map<string, string>();
        seenBy.set(conversation, seen.set(event.seen.path, event.seen.sha256));
      }
    }
    if (event.kind === "wire_request_sent" && event.parent !== undefined) {
      lastRequest.set(event.parent, event.id);
    }
  });
  // A command that names no conversation is about the first; with none, about none (ADR-0028).
  const first = (): EventId => firstConversation(history) ?? 0;

  /**
   * The provider that answers a conversation, with the conversation's own
   * model (ADR-0029): the one it names, or else the first; none when none is set up.
   */
  function choiceFor(conversation: EventId): ProviderChoice | undefined {
    const named = history.answeredBy.get(conversation);
    const choice = providersNow().find(({ provider }) => provider.name === named?.provider);
    return choice === undefined || named === undefined
      ? providersNow()[0]
      : { ...choice, model: named.model };
  }

  /**
   * The provider a running turn asks. A turn starts only for a provider set
   * up, and the harness refuses to take one away while a turn runs (ADR-0049),
   * so none is a bug.
   */
  function answeringOf(turn: RunningTurn): ProviderChoice {
    const choice = choiceFor(turn.conversation);
    if (choice === undefined) throw new Error("A turn is running with no provider to ask.");
    return choice;
  }

  /**
   * The system prompt of a conversation about to start: the prompt named, or
   * else the default; `unknown_prompt` when none of that name can be read.
   * Without a source of prompts, a conversation has none.
   */
  function systemFor(
    prompt: string | undefined,
    agent?: Agent,
  ): SystemPrompt | "unknown_prompt" | undefined {
    if (options.systemPrompt === undefined)
      return prompt === undefined ? undefined : "unknown_prompt";
    return options.systemPrompt(prompt, agent) ?? "unknown_prompt";
  }

  /**
   * A new session's first agent's system prompt, with the harness's request
   * for the session's title after its parts (ADR-0059): only while the
   * session has neither a title nor a prompt yet, so an agent started later,
   * a split and a subagent are never asked.
   */
  function withTitle(system: SystemPrompt | undefined): SystemPrompt | undefined {
    if (system === undefined || history.sessionTitle !== undefined) return system;
    if (history.messages.some(({ role }) => role === "user")) return system;
    const asking = options.titlePrompt?.();
    if (asking === undefined || asking.text.trim() === "") return system;
    const part = { kind: "prompt", name: SESSION_TITLE_PROMPT, ...asking } as const;
    return { ...system, parts: [...system.parts, part] };
  }

  /** Starts a conversation, and records its system prompt under it, which it keeps (ADR-0030, decision 9). */
  function begin(
    started: Extract<EventBody, { kind: "conversation_started" }>,
    system: SystemPrompt | undefined,
    agent?: Agent,
    effort?: Effort,
  ): EventId {
    const { id } = log.append(started);
    if (agent !== undefined) log.append({ kind: "agent_set", agent }, id);
    if (system !== undefined) recordSystem(system, id);
    if (effort !== undefined) log.append({ kind: "effort_set", effort }, id);
    return id;
  }

  /** Records a conversation's system prompt under it, then each of the project's files that was there but not read. */
  function recordSystem(system: SystemPrompt, conversation: EventId): void {
    const { refused, ...set } = system;
    log.append({ kind: "system_prompt_set", ...set }, conversation);
    for (const part of refused ?? []) {
      log.append({ kind: "prompt_file_refused", ...part }, conversation);
    }
  }

  /** The effort levels a provider's model takes, as its newest list gives them (ADR-0037). */
  function levelsOf(choice: ProviderChoice): readonly Effort[] | undefined {
    return listedModel(lists, choice.provider.name, choice.model)?.efforts;
  }

  /** The memory file a conversation's system prompt recorded, for its memory tool to write. */
  function memoryOf(conversation: EventId): { readonly memory?: string } {
    const part = history.systems.get(conversation)?.parts.find(({ kind }) => kind === "memory");
    return part?.file === undefined ? {} : { memory: part.file };
  }

  /**
   * The rules a conversation's calls are decided by: the file's, its
   * profiles', then the run's, so a deny rule wins whatever its source and an
   * allow rule names itself in that order (ADR-0046, decision 7). A subagent
   * has its boss's profile rules, and its own profile's deny rules (decision 2).
   */
  function rulesFor(conversation: EventId): RuleBook {
    const boss = history.bosses.get(conversation);
    const own = agentRules(
      history.agents.get(conversation),
      boss === undefined ? undefined : { profile: history.agents.get(boss) },
    );
    return own.length === 0 ? rules : ruleBook([...fromFile, ...own, ...forTheRun]);
  }

  /** An agent named for a conversation about to start, or why it cannot be. */
  function agentFor(name: string): Agent | AgentRefusal {
    return options.agent?.(name) ?? "unknown_agent";
  }

  /**
   * Whether a conversation names a provider this run has not set up. It
   * is not answered by another without being asked to (ADR-0027).
   */
  function providerGone(conversation: EventId): boolean {
    const named = history.answeredBy.get(conversation);
    return (
      named !== undefined &&
      !providersNow().some(({ provider }) => provider.name === named.provider)
    );
  }

  /**
   * The choice with the model named, when that is the one set up for its
   * provider or one the provider's newest list holds; `undefined` otherwise.
   */
  function withModel(
    choice: ProviderChoice | undefined,
    model: string | undefined,
  ): ProviderChoice | undefined {
    if (choice === undefined || model === undefined || model === choice.model) return choice;
    return listedModel(lists, choice.provider.name, model) === undefined
      ? undefined
      : { ...choice, model };
  }

  /**
   * Answers the prompt: asks for a reply, runs the tools it asks for, and asks
   * again with their results, until a reply asks for nothing more, the turn is
   * stopped, or the prompt has made `maxRounds` model calls, when a limit is set.
   */
  /**
   * Records the next prompt the reply that ended a turn suggested (ADR-0055):
   * read from that reply's last text, for a turn the user prompted only. The
   * reply itself stays in the history as written.
   */
  function suggest(turn: RunningTurn, call: EventId): void {
    if (turn.source === "agent") return;
    const { suggested } = endOf(call);
    if (suggested !== undefined) log.append({ kind: "prompt_suggested", text: suggested }, call);
  }

  /**
   * Records the title the reply that ended a turn gave the session
   * (ADR-0059): once a session, for a turn the user prompted of an agent
   * that is not a subagent. The reply stays in the history as written.
   */
  function title(turn: RunningTurn, call: EventId): void {
    if (turn.source === "agent" || history.bosses.has(turn.conversation)) return;
    if (history.sessionTitle !== undefined) return;
    const { title: given } = endOf(call);
    if (given !== undefined) log.append({ kind: "session_titled", title: given }, call);
  }

  /** What a model call's reply ends with, read from its last text: a next prompt and a title. */
  function endOf(call: EventId): ReturnType<typeof replyEndOf> {
    const reply = history.messages.findLast(
      (message) => message.role === "assistant" && message.call === call,
    );
    const last = reply?.blocks.findLast((block) => block.type === "text");
    return last?.type === "text" ? replyEndOf(last.text) : { said: "" };
  }

  async function answer(turn: RunningTurn): Promise<TurnEnd> {
    // The calls the turn's replies asked for, whose results are rationed when it ends (ADR-0032).
    const asked: Extract<HistoryBlock, { type: "tool_call" }>[] = [];
    // How many replies of this turn reached their output limit and were told so.
    let continued = 0;
    for (let round = 1; ; round += 1) {
      // The limit as it stands now: one saved from the page counts from the next round.
      const maxRounds = current(options.maxRounds);
      const { end, call } = await ask(turn);
      // A request refused as longer than the window brings relief once, and goes again (ADR-0044, decision 5).
      if (refusedForWindow(end) && !turn.relievedAfterRefusal && turn.stop === undefined) {
        turn.relievedAfterRefusal = true;
        if (await relieveAfterRefusal(turn)) continue;
      }
      const calls = end.completed ? callsAskedIn(call) : [];
      if (calls.length === 0) {
        // A reply its output limit cut off is told so from the user's prompt file, and the turn goes on;
        // the calls it was writing are not run (ADR-0043, decision 7).
        const cut = end.completed && turn.stop === undefined && stopOf(call) === "length";
        const more = maxRounds === undefined || round < maxRounds;
        const text =
          cut && more && continued < MAX_CONTINUATIONS ? options.outputLimitPrompt?.() : undefined;
        if (text !== undefined && text.trim() !== "") {
          continued += 1;
          log.append(
            {
              kind: "harness_message_sent",
              prompt: OUTPUT_LIMIT_PROMPT,
              text,
              reason: "output_limit",
              count: continued,
            },
            call,
          );
          continue;
        }
        if (end.completed && turn.stop === undefined) {
          title(turn, call);
          suggest(turn, call);
          await ration(turn, asked);
        }
        return end;
      }
      asked.push(...calls);
      if (maxRounds !== undefined && round >= maxRounds) {
        // The calls of a reply the prompt cannot answer any more are not run, and each says so.
        for (const { id, name } of calls) {
          log.append(
            { kind: "tool_run_skipped", item: id, name, reason: "round_limit", rounds: round },
            call,
          );
        }
        log.append({ kind: "round_limit_reached", rounds: round }, turn.prompt);
        return end;
      }
      // Calls together whose tools only read run side by side; any other runs alone, in the reply's order (ADR-0025, decision 9).
      for (const batch of batchesOf(calls, toolsNow())) {
        if (turn.stop !== undefined) {
          for (const { id, name } of batch) {
            log.append(
              { kind: "tool_run_skipped", item: id, name, reason: "stopped", rounds: round },
              call,
            );
          }
          continue;
        }
        // The rules this conversation's calls are decided by, its profile's among them (ADR-0046).
        const book = rulesFor(turn.conversation);
        // Every call's main argument is worked out before any call goes on, so the starts below keep the reply's order.
        const decided = await Promise.all(
          batch.map(async (each) => {
            const { name, input, parsed } = each;
            const prepared = prepareToolCall(toolsNow(), {
              name,
              parsed: parsed ?? parseInput(input),
            });
            const target = prepared.ok ? await targetOf(prepared.call) : undefined;
            const rule = prepared.ok ? book.decide(name, target) : undefined;
            return { ...each, prepared, target, rule };
          }),
        );
        // Each main argument goes on the record before anything is decided, in the reply's order,
        // so a rule can be tried against it later (ADR-0027, decision 13).
        for (const { id, name, target } of decided) {
          if (target === undefined) continue;
          log.append(
            { kind: "call_target", item: id, name, target: maskedTarget(target, secretsNow()) },
            call,
          );
        }
        await Promise.all(
          decided.map(async ({ id, name, prepared, target, rule }) => {
            // A run is told what its conversation last read or wrote of each file, and what a walk leaves out.
            const context: RunContext = {
              seen: (path) => seenBy.get(turn.conversation)?.get(path),
              hiding: book.hiding(name),
              ...memoryOf(turn.conversation),
            };
            // A deny rule ends any call at once, before anything is worked out (ADR-0026, decision 8).
            // A call whose tool does not only read works out what it would do, then an allow rule or
            // the user decides; one that cannot run, or whose preview fails, is not decided on.
            const denied = rule?.effect === "deny";
            // An agent's memory tool writes its own memory alone, so it runs without asking (ADR-0030, decision 8).
            if (
              prepared.ok &&
              (denied || (!prepared.call.tool.readOnly && prepared.call.tool.memory !== true))
            ) {
              let preview: Preview | undefined;
              if (!denied) {
                const previewed = await previewPreparedCall(
                  prepared.call,
                  turn.controller.signal,
                  context,
                );
                if (!previewed.ok) {
                  const started = log.append({ kind: "tool_run_started", item: id, name }, call);
                  log.append(
                    { kind: "tool_run_finished", ...maskedRun(previewed.ran, secretsNow()) },
                    started.id,
                  );
                  return;
                }
                preview = previewed.preview;
              }
              const answer =
                rule === undefined
                  ? await permission(turn, call, id, name, preview, target)
                  : ruled(call, id, name, preview, rule);
              if (answer.answer !== "allow") {
                log.append(
                  { kind: "tool_run_skipped", item: id, name, ...skipOf(answer), rounds: round },
                  call,
                );
                return;
              }
            }
            // Each start of a group is recorded before the first run awaits anything, so the starts keep the reply's order.
            const started = log.append({ kind: "tool_run_started", item: id, name }, call);
            // Output as it arrives is recorded under the run's start, held to whole lines and masked.
            const live = liveOutput(log, started.id, secretsNow());
            const ran: Ran = prepared.ok
              ? await runPreparedCall(prepared.call, turn.controller.signal, {
                  ...context,
                  output: live.write,
                  ask: (asked) => questionsOf(turn, started.id, asked),
                  // A subagent starts none of its own (ADR-0039, decision 7).
                  ...(history.bosses.has(turn.conversation)
                    ? {}
                    : {
                        delegate: (task: string, profile: string | undefined) =>
                          delegate(turn, started.id, task, profile),
                        message: (subagent: EventId, text: string) =>
                          message(turn, started.id, subagent, text),
                      }),
                })
              : { outcome: prepared.outcome };
            live.flush();
            log.append({ kind: "tool_run_finished", ...maskedRun(ran, secretsNow()) }, started.id);
          }),
        );
      }
      if (turn.stop !== undefined) return { completed: false, cancelled: turn.stop };
    }
  }

  /**
   * Asks the user about a call and waits for the answer, or for the turn's
   * stop. With nobody to ask, the call is denied at once, and that is recorded.
   */
  function permission(
    turn: RunningTurn,
    call: EventId,
    item: EventId,
    name: string,
    preview: Preview | undefined,
    target: Target | undefined,
  ): Promise<Answer> {
    const shown = preview === undefined ? {} : maskedPreview(preview, secretsNow());
    const asked = log.append({ kind: "permission_asked", item, name, ...shown }, call);
    if (!canAsk) {
      log.append({ kind: "permission_answered", answer: "deny", by: "nobody" }, asked.id);
      return Promise.resolve({ answer: "deny", by: "nobody" });
    }
    const { signal } = turn.controller;
    return new Promise((resolve) => {
      const settle = (answer: Answer): void => {
        waits.delete(asked.id);
        signal.removeEventListener("abort", stopped);
        resolve(answer);
      };
      const stopped = (): void => settle({ answer: "stopped" });
      if (signal.aborted) return stopped();
      signal.addEventListener("abort", stopped, { once: true });
      waits.set(asked.id, { settle, name, target });
    });
  }

  /**
   * Records a rule's decision on a call as the answer to its ask, right after
   * it, so a rule's decision reads like the user's and names the rule.
   */
  function ruled(
    call: EventId,
    item: EventId,
    name: string,
    preview: Preview | undefined,
    rule: Rule,
  ): Answer {
    const shown = preview === undefined ? {} : maskedPreview(preview, secretsNow());
    const asked = log.append({ kind: "permission_asked", item, name, ...shown }, call);
    const text = rule.effect === "deny" && rule.reason !== undefined ? { text: rule.reason } : {};
    const by = { by: "rule", rule: rule.id } as const;
    log.append({ kind: "permission_answered", answer: rule.effect, ...by, ...text }, asked.id);
    return rule.effect === "allow" ? { answer: "allow" } : { answer: "deny", ...by, ...text };
  }

  /** Records a client's answer to an open wait, then lets the wait go on. */
  function answerWait(ask: EventId, answer: Exclude<Answer, { answer: "stopped" }>): Answering {
    const wait = waits.get(ask);
    if (wait === undefined) return { refused: "not_waiting" };
    const text = answer.answer === "deny" && answer.text !== undefined ? { text: answer.text } : {};
    const answered = log.append(
      { kind: "permission_answered", answer: answer.answer, by: "client", ...text },
      ask,
    );
    wait.settle(answer);
    return { accepted: answered.id };
  }

  /**
   * Puts an `ask_user` run's questions to the user, under the run, once the
   * turn's earlier questions are settled, and waits for the answers or for
   * the turn's stop, which rejects (ADR-0038).
   */
  function questionsOf(
    turn: RunningTurn,
    run: EventId,
    asked: readonly Question[],
  ): Promise<Answered> {
    const answered = turn.asking.then(() => waitForAnswers(turn, run, asked));
    // The next call's questions wait for these, whatever becomes of them.
    turn.asking = answered.catch(() => undefined);
    return answered;
  }

  /** Records the questions and waits. With nobody to ask, nobody answers at once, and that is recorded. */
  function waitForAnswers(
    turn: RunningTurn,
    run: EventId,
    asked: readonly Question[],
  ): Promise<Answered> {
    const { signal } = turn.controller;
    // Questions that waited behind a wait the stop ended are never put.
    if (signal.aborted) return Promise.reject(signal.reason);
    const put = log.append({ kind: "question_asked", questions: asked }, run);
    if (!canAsk) {
      log.append({ kind: "question_answered", by: "nobody" }, put.id);
      return Promise.resolve({ by: "nobody" });
    }
    return new Promise((resolve, reject) => {
      const settle = (answers: readonly QuestionAnswer[] | undefined): void => {
        questions.delete(put.id);
        signal.removeEventListener("abort", stopped);
        if (answers === undefined) reject(signal.reason);
        else resolve({ by: "client", answers });
      };
      const stopped = (): void => settle(undefined);
      signal.addEventListener("abort", stopped, { once: true });
      questions.set(put.id, { asked, settle });
    });
  }

  /**
   * What every request of a conversation says about the tools: the same list
   * each time, so a request's bytes stay stable. An agent's memory tool only
   * where there is a memory (ADR-0030, decision 8), and a tool that starts
   * subagents only for an agent that is not one (ADR-0039, decision 7).
   */
  function offersFor(conversation: EventId) {
    const memory = hasMemory(history, conversation);
    const subagent = history.bosses.has(conversation);
    return offersOf(
      toolsNow().filter(
        (tool) => (memory || tool.memory !== true) && (!subagent || tool.delegates !== true),
      ),
    );
  }

  /**
   * Starts a subagent for a boss's `delegate` call, under the call's run, as
   * the profile named or else like its boss; gives it its task once the boss
   * has a place for it, and waits for its turn to end. The boss's stop stops
   * it too, and rejects (ADR-0039).
   */
  async function delegate(
    boss: RunningTurn,
    run: EventId,
    task: string,
    profile: string | undefined,
  ): Promise<Delegated> {
    const agent = profile === undefined ? undefined : agentFor(profile);
    if (typeof agent === "string") {
      return {
        ended: agent === "unknown_agent" ? "unknown_profile" : "unusable_profile",
        profile: profile ?? "",
      };
    }
    // A profile's provider and model, as set up; else its boss's.
    const own = choiceFor(boss.conversation);
    const wanted =
      agent?.provider === undefined
        ? own
        : providersNow().find(({ provider }) => provider.name === agent.provider);
    const answerer =
      wanted === undefined ? undefined : withModel(wanted, agent?.model ?? wanted.model);
    const system = systemFor(agent?.prompt, agent);
    if (answerer === undefined || system === "unknown_prompt") {
      return { ended: "unusable_profile", profile: profile ?? "" };
    }
    return withPlace(boss, run, () => {
      const { id: subagent } = log.append(
        { kind: "conversation_started", boss: boss.conversation, ...answererOf(answerer) },
        run,
      );
      if (agent !== undefined) log.append({ kind: "agent_set", agent }, subagent);
      if (system !== undefined) recordSystem(system, subagent);
      return speak(boss, run, subagent, task);
    });
  }

  /**
   * Sends one of a boss's subagents a new prompt, once the boss has a place
   * for it, and waits for its turn to end (ADR-0039, increment 3); refused
   * when there is no such subagent, another boss started it, the user closed
   * it, or it is answering a prompt already.
   */
  async function message(
    boss: RunningTurn,
    run: EventId,
    subagent: EventId,
    text: string,
  ): Promise<Delegated> {
    const yours = [...history.bosses]
      .filter(([id, of]) => of === boss.conversation && !history.closed.has(id))
      .map(([id]) => id);
    if (!history.conversations.has(subagent)) return { ended: "unknown_subagent", subagent, yours };
    if (history.bosses.get(subagent) !== boss.conversation) {
      return { ended: "not_yours", subagent, yours };
    }
    if (history.closed.has(subagent)) return { ended: "closed", subagent };
    if (running.has(subagent)) return { ended: "busy", subagent };
    return withPlace(boss, run, () => speak(boss, run, subagent, text));
  }

  /** Does `work` in one of a boss's places, which it frees after, however the work ends. */
  async function withPlace(
    boss: RunningTurn,
    run: EventId,
    work: () => Promise<Delegated>,
  ): Promise<Delegated> {
    const { signal } = boss.controller;
    await placeFor(boss.conversation, run, signal);
    try {
      signal.throwIfAborted();
      return await work();
    } finally {
      freePlace(boss.conversation);
    }
  }

  /**
   * Gives a subagent a prompt from its boss's call and waits for its turn to
   * end: the boss's stop stops it too, and rejects; its last reply, or what
   * became of it, is the outcome.
   */
  async function speak(
    boss: RunningTurn,
    run: EventId,
    subagent: EventId,
    text: string,
  ): Promise<Delegated> {
    const { signal } = boss.controller;
    const profile = history.agents.get(subagent)?.name;
    const named = {
      subagent,
      // Every conversation records who answers it when it starts; the rest is for a log without it.
      model: history.answeredBy.get(subagent)?.model ?? choiceFor(subagent)?.model ?? "",
      ...(profile === undefined ? {} : { profile }),
    };
    const submitted = submitTurn(text, "agent", subagent, run);
    if ("refused" in submitted) {
      if (submitted.refused === "busy") return { ended: "busy", subagent };
      return { ended: "failed", ...named, text: submitted.refused };
    }
    const stop = (): void => void self.cancel("boss", subagent);
    signal.addEventListener("abort", stop, { once: true });
    const end = await submitted.finished.finally(() => signal.removeEventListener("abort", stop));
    signal.throwIfAborted();
    if (!end.completed) {
      if ("cancelled" in end) {
        return history.closed.has(subagent)
          ? { ended: "closed", subagent }
          : { ended: "stopped", ...named, text: "" };
      }
      return { ended: "failed", ...named, text: describeError(end.error).message };
    }
    // Its last reply: one that still asks for tools reached its limit of rounds.
    const reply = history.messages.findLast(
      (message) => message.role === "assistant" && message.conversation === subagent,
    );
    const written =
      reply?.blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("") ?? "";
    // A next prompt or a title it gave was meant for a user, so its boss reads the reply without them (ADR-0055, ADR-0059).
    const { said } = replyEndOf(written);
    const asking =
      reply?.role === "assistant" &&
      reply.outcome.status === "completed" &&
      reply.outcome.stop === "tool";
    return { ended: asking ? "unfinished" : "answered", ...named, text: said };
  }

  /**
   * Takes a prompt for a conversation and answers it; `run` is the boss's
   * call that sent it, for a subagent's prompt (ADR-0039). `beforeRecord`
   * runs once the prompt is taken, before anything of it is recorded.
   */
  function submitTurn(
    text: string,
    source: PromptSource,
    named: EventId | undefined,
    run?: EventId,
    beforeRecord?: () => void,
  ): Submission {
    // With no provider set up, nothing can answer (ADR-0049, decision 10).
    const [firstChoice] = providersNow();
    if (firstChoice === undefined) return { refused: "no_provider" };
    // A prompt that names none, with no conversation yet, starts one with the first provider (ADR-0028).
    let conversation = named ?? firstConversation(history);
    if (conversation === undefined) {
      const found = systemFor(undefined);
      if (found === "unknown_prompt") return { refused: "unknown_prompt" };
      const system = withTitle(found);
      beforeRecord?.();
      conversation = begin({ kind: "conversation_started", ...answererOf(firstChoice) }, system);
    } else {
      // Only one named or found is checked: one begun above is there, answers nothing yet, and has the first provider.
      if (!history.conversations.has(conversation)) return { refused: "unknown_conversation" };
      if (history.closed.has(conversation)) return { refused: "closed" };
      if (running.has(conversation)) return { refused: "busy" };
      if (providerGone(conversation)) return { refused: "provider_not_set_up" };
      beforeRecord?.();
    }
    const { id } = log.append(
      { kind: "prompt_submitted", text, source, ...(run === undefined ? {} : { run }) },
      conversation,
    );
    const turn: RunningTurn = {
      prompt: id,
      conversation,
      source,
      controller: new AbortController(),
      stop: undefined,
      asking: Promise.resolve(),
      reliefFailed: false,
      relievedAfterRefusal: false,
    };
    running.set(conversation, turn);
    const finished = answer(turn).finally(() => {
      running.delete(conversation);
    });
    return { accepted: id, finished };
  }

  /** Takes one of a boss's places for a subagent, waiting, on the record, while every place is taken. */
  async function placeFor(boss: EventId, run: EventId, signal: AbortSignal): Promise<void> {
    const place = places.get(boss) ?? { running: 0, waiting: [] };
    places.set(boss, place);
    if (place.running < SUBAGENTS_AT_ONCE) {
      place.running += 1;
      return;
    }
    log.append({ kind: "subagent_waiting", running: place.running }, run);
    // A place freed is handed to the first that waits, so none is taken twice.
    await new Promise<void>((resolve, reject) => {
      const go = (): void => {
        signal.removeEventListener("abort", stopped);
        resolve();
      };
      const stopped = (): void => {
        place.waiting.splice(place.waiting.indexOf(go), 1);
        reject(signal.reason);
      };
      place.waiting.push(go);
      signal.addEventListener("abort", stopped, { once: true });
    });
  }

  function freePlace(boss: EventId): void {
    const place = places.get(boss);
    if (place === undefined) return;
    const next = place.waiting.shift();
    if (next === undefined) place.running -= 1;
    else next();
  }

  /** Records a client's answers to an open question, then lets its run go on. */
  function answerQuestions(
    question: EventId,
    answers: readonly QuestionAnswer[],
  ): QuestionAnswering {
    const open = questions.get(question);
    if (open === undefined) return { refused: "not_waiting" };
    const problem = problemOfAnswers(open.asked, answers);
    if (problem !== undefined) return { refused: problem };
    const answered = log.append({ kind: "question_answered", by: "client", answers }, question);
    open.settle(answers);
    return { accepted: answered.id };
  }

  /**
   * Allows an open wait and records the rule made from it under the answer.
   * The rule decides the calls asked after it, in every conversation; a wait
   * already open stays open (the owner's choice).
   */
  function alwaysAllow(ask: EventId, words: string | undefined): Answering {
    const wait = waits.get(ask);
    if (wait === undefined) return { refused: "not_waiting" };
    const argument = argumentFromAsk(wait.target, words);
    if ("refused" in argument) return argument;
    const rule: Rule = { id: freeId(), effect: "allow", tool: wait.name, ...argument };
    // Made by the program, so a problem here is a fault; it would be refused like a bad file's rule.
    if (problemsOf([rule], toolsNow()).length > 0) return { refused: "no_rule" };
    const answered = log.append(
      { kind: "permission_answered", answer: "allow", by: "client", always: true },
      ask,
    );
    log.append({ kind: "rule_added", rule }, answered.id);
    forTheRun.push(rule);
    rules = ruleBook([...fromFile, ...forTheRun]);
    wait.settle({ answer: "allow" });
    return { accepted: answered.id };
  }

  /** The first `run-N` that no rule of the file or the run has. */
  function freeId(): string {
    const taken = new Set([...fromFile, ...forTheRun].map(({ id }) => id));
    let n = forTheRun.length + 1;
    while (taken.has(`run-${n}`)) n += 1;
    return `run-${n}`;
  }

  /** The calls of a reply that completed asking for tools; none for any other reply. */
  /**
   * Rations the results of a turn that ended (ADR-0032): each long enough,
   * not failed and not edited is passed to the conversation's rationing model
   * with the task and the call, one after another, and a shorter answer
   * becomes an edit of the result at once. A stop ends what is left.
   */
  async function ration(
    turn: RunningTurn,
    calls: readonly Extract<HistoryBlock, { type: "tool_call" }>[],
  ): Promise<void> {
    const setting = rationingOf(history, turn.conversation);
    if (setting?.on !== true || calls.length === 0) return;
    const prompt = options.rationPrompt?.();
    const choice = providersNow().find(({ provider }) => provider.name === setting.provider);
    if (prompt === undefined || choice === undefined) return;
    const task = history.messages.find((message) => message.id === turn.prompt);
    const taskText = task?.blocks.flatMap((block) => (block.type === "text" ? [block.text] : []));
    const byCall = new Map(calls.map((call) => [call.id, call]));
    const results = history.messages.flatMap(({ role, blocks }) =>
      role === "tool"
        ? blocks.flatMap((block) =>
            block.type === "tool_result" && byCall.has(block.answers) ? [block] : [],
          )
        : [],
    );
    const edited = editsIn(edits, turn.conversation).edited;
    for (const result of results) {
      if (turn.stop !== undefined) return;
      if (result.failed || result.text.length < RATION_FLOOR || edited?.has(result.id) === true)
        continue;
      const call = byCall.get(result.answers);
      const item = result.id;
      const { provider } = choice;
      const by = { provider: provider.name, model: setting.model };
      const started = log.append({ kind: "ration_started", item, ...by }, turn.prompt);
      const request: ModelRequest = {
        ...settings,
        model: setting.model,
        system: [prompt],
        messages: [
          {
            role: "user",
            blocks: [
              {
                type: "text",
                text: rationInput(
                  (taskText ?? []).join("\n"),
                  result.name,
                  call?.input ?? "",
                  result.text,
                ),
              },
            ],
          },
        ],
      };
      const observer = options.observe?.(started.id, provider.name);
      try {
        let draft = EMPTY_DRAFT;
        const during = {
          signal: turn.controller.signal,
          ...(observer === undefined ? {} : { observer }),
        };
        for await (const event of provider.stream(request, during)) {
          draft = applyStreamEvent(draft, event);
        }
        const reply = completeReply(draft);
        const text = reply.blocks
          .flatMap((block) => (block.type === "text" ? [block.text] : []))
          .join("")
          .trim();
        const applied = text !== "" && text.length < result.text.length;
        const { usage } = replyCompleted(reply) as Extract<EventBody, { kind: "reply_completed" }>;
        log.append({ kind: "ration_finished", item, text, usage, applied }, started.id);
        if (applied) {
          log.append(
            { kind: "context_item_edited", item, text, ration: started.id },
            turn.conversation,
          );
        }
      } catch (thrown) {
        log.append({ kind: "ration_failed", item, error: describeError(thrown) }, started.id);
      }
    }
  }

  /** Why the reply of a call stopped, in core's words, once it has completed. */
  function stopOf(call: EventId): StopKind | undefined {
    const reply = history.messages.findLast(
      (message) => message.role === "assistant" && message.call === call,
    );
    return reply?.role === "assistant" && reply.outcome.status === "completed"
      ? reply.outcome.stop
      : undefined;
  }

  function callsAskedIn(call: EventId): Extract<HistoryBlock, { type: "tool_call" }>[] {
    const reply = history.messages.findLast(
      (message) => message.role === "assistant" && message.call === call,
    );
    if (reply?.role !== "assistant" || reply.outcome.status !== "completed") return [];
    if (reply.outcome.stop !== "tool") return [];
    return reply.blocks.filter((block) => block.type === "tool_call");
  }

  /**
   * Asks for a reply to the conversation as it stands, the new prompt and the
   * results so far included, and records everything about the call under one
   * event that names the prompt.
   */
  /**
   * A turn's next request as it stands, all but its output limit: what the
   * selection sends, the system prompt, the tools, the cache's lifetime and
   * the level, and the selection itself.
   */
  function requestFor(turn: RunningTurn, answering: ProviderChoice) {
    const { provider, model } = answering;
    const { name, reasoning } = provider;
    // The level chosen, or the default, as far as the model's newest list takes it (ADR-0037).
    const effort = effortFor(effortOf(history, turn.conversation), levelsOf(answering));
    const level = effort === undefined ? {} : { effort };
    // The system prompt the conversation started with, every request of it the same (ADR-0030).
    const told = history.systems.get(turn.conversation)?.parts ?? [];
    const offered = offersFor(turn.conversation);
    const spoken = told.flatMap(({ text }) => (text.trim() === "" ? [] : [text]));
    const relief = reliefIn(summaries, turn.conversation);
    const selection = selectContext(lineOf(history, turn.conversation), {
      ...editsIn(edits, turn.conversation),
      reasoning,
      asked: { provider: name, model },
      system: systemKey(told),
      ...withTools(toolsOfferedIn(history, turn.conversation)),
      summaries: summariesIn(summaries, turn.conversation),
      ...(relief === undefined ? {} : { relief }),
    });
    const lifetime = lifetimeOf(history, turn.conversation);
    // A model whose list says it does not take the adapter's reasoning setting is asked for none.
    const reasons = listedModel(lists, name, model)?.reasons;
    const request: ModelRequest = {
      ...settings,
      model,
      ...(offered.length === 0 ? {} : { tools: offered }),
      messages: selection.messages,
      // A part with no text, such as an emptied prompt, is recorded and not sent: Anthropic refuses an empty block.
      ...(spoken.length === 0 ? {} : { system: spoken }),
      ...(reasons === false ? { noReasoning: true as const } : {}),
      ...(provider.cacheMarkers === true ? { cache: lifetime } : {}),
      ...level,
    };
    return { selection, request, spoken, offered, lifetime, level };
  }

  /**
   * What a turn's next request is reckoned to hold (ADR-0044, decision 4): the
   * newest reply's count, and what came after it reckoned from its characters;
   * with no count since the newest relief, the whole request reckoned.
   */
  function heldBy(
    turn: RunningTurn,
    answering: ProviderChoice,
    built: ReturnType<typeof requestFor>,
  ): number {
    const line = lineOf(history, turn.conversation).messages;
    const relief = reliefIn(summaries, turn.conversation);
    const at = line.findLastIndex(
      (message) =>
        message.role === "assistant" &&
        message.outcome.status === "completed" &&
        message.outcome.usage.inputTokens !== undefined &&
        (relief === undefined || message.id > relief.version),
    );
    const counted = line[at];
    if (counted?.role !== "assistant" || counted.outcome.status !== "completed") {
      return reckonRequest(built.spoken, built.offered, built.selection.messages);
    }
    const { inputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0 } = counted.outcome.usage;
    // Reasoning a provider never takes back is not sent, so it is not reckoned.
    const never = answering.provider.reasoning === "never";
    const since = line
      .slice(at)
      .flatMap(({ blocks }) => blocks)
      .filter((block) => !(never && block.type === "thinking"));
    const added = since.reduce((sum, block) => sum + charactersOf(block), 0);
    return inputTokens + cacheReadTokens + cacheWriteTokens + tokensOf(added);
  }

  /**
   * Asks the conversation's own model for a summary, and puts it in place of
   * what it stands for (ADR-0044): every message from the start, or from
   * after the newest pin, up to what is kept whole. It has two shapes. Between
   * rounds, the newest message holds results: the newest round and the
   * turn's prompt are kept, and the user's `relief.md` is sent after the
   * results. At a turn's start, the newest message is the new prompt: it is
   * kept, and `relief-start.md` is sent after it (increment 7). Whether a
   * summary was put in place.
   */
  async function relieve(
    turn: RunningTurn,
    answering: ProviderChoice,
    reason: "ceiling" | "refused",
    held: number,
    window: number,
  ): Promise<boolean> {
    // A reply that failed or was stopped holds nothing that goes out.
    const line = lineOf(history, turn.conversation).messages.filter(
      (message) => message.role !== "assistant" || message.outcome.status === "completed",
    );
    const shape =
      line.at(-1)?.role === "tool"
        ? "round"
        : line.at(-1)?.id === turn.prompt
          ? "start"
          : undefined;
    if (shape === undefined) return false;
    const text = shape === "round" ? options.reliefPrompt?.() : options.reliefStartPrompt?.();
    if (text === undefined || text.trim() === "") return false;
    // What is kept whole begins at the newest round, or at the new prompt.
    const newest =
      shape === "round" ? line.findLastIndex(({ role }) => role === "assistant") : line.length - 1;
    const pins = pinsIn(summaries, turn.conversation);
    const pinned = line.findLastIndex(
      (message, index) => index < newest && message.blocks.some(({ id }) => pins.has(id)),
    );
    const stands = line.slice(pinned + 1, newest).filter(({ id }) => id !== turn.prompt);
    const through = line[newest - 1];
    if (stands.length === 0 || through === undefined) return false;
    const after = line[pinned];
    const { provider, model } = answering;
    const started = log.append(
      {
        kind: "relief_started",
        conversation: turn.conversation,
        reason,
        shape,
        held,
        window,
        ceiling: ceilingOf(window),
        through: through.id,
        ...(after === undefined ? {} : { after: after.id }),
        provider: provider.name,
        model,
        prompt: shape === "round" ? RELIEF_PROMPT : RELIEF_START_PROMPT,
        text,
      },
      turn.prompt,
    );
    // The conversation's own request as it stands, the prompt file after its last message, so it reads from the cache.
    const built = requestFor(turn, answering);
    const limit = listedModel(lists, provider.name, model)?.outputLimit ?? settings.maxTokens;
    const request: ModelRequest = {
      ...built.request,
      messages: withAfter(built.request.messages, text),
      maxTokens: fittedOutput(limit, window, held),
    };
    const observer = options.observe?.(started.id, provider.name);
    try {
      let draft = EMPTY_DRAFT;
      const during = {
        signal: turn.controller.signal,
        ...(observer === undefined ? {} : { observer }),
      };
      for await (const event of provider.stream(request, during))
        draft = applyStreamEvent(draft, event);
      const reply = completeReply(draft);
      const { usage } = replyCompleted(reply) as Extract<EventBody, { kind: "reply_completed" }>;
      const summary = reply.blocks
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("")
        .trim();
      const replaced = stands
        .flatMap(({ blocks }) => blocks)
        .reduce((sum, block) => sum + charactersOf(block), 0);
      const why = reply.blocks.some(({ type }) => type === "tool_call")
        ? "asked_for_tools"
        : summary === ""
          ? "empty"
          : summary.length >= replaced
            ? "not_shorter"
            : undefined;
      if (why !== undefined) {
        log.append({ kind: "relief_failed", why, usage }, started.id);
        turn.reliefFailed = true;
        return false;
      }
      log.append({ kind: "relief_applied", text: summary, usage }, started.id);
      return true;
    } catch (thrown) {
      log.append(
        { kind: "relief_failed", why: "failed", error: describeError(thrown) },
        started.id,
      );
      turn.reliefFailed = true;
      return false;
    }
  }

  /** Relief after a refusal for length, against the window the model's newest list gives. */
  async function relieveAfterRefusal(turn: RunningTurn): Promise<boolean> {
    const answering = answeringOf(turn);
    // The refused request may have loaded the model with a window its list gave none for before (ADR-0044).
    if (answering.provider.windowsChange === true) {
      await options.rereadModels?.(answering.provider, turn.prompt);
    }
    const window = listedModel(lists, answering.provider.name, answering.model)?.inputLimit;
    if (window === undefined) return false;
    const held = heldBy(turn, answering, requestFor(turn, answering));
    return relieve(turn, answering, "refused", held, window);
  }

  async function ask(
    turn: RunningTurn,
  ): Promise<{ readonly end: TurnEnd; readonly call: EventId }> {
    const answering = answeringOf(turn);
    const { provider, model, silence } = answering;
    // A window that changes is read again first, so the request is measured against the one loaded now (ADR-0044).
    if (provider.windowsChange === true) await options.rereadModels?.(provider, turn.prompt);
    const { name, settings: adapterSettings, reasoning } = provider;
    // The window the model's newest list gives: past its ceiling, the turn so far is summarized first (ADR-0044).
    const window = listedModel(lists, name, model)?.inputLimit;
    if (window !== undefined && !turn.reliefFailed) {
      const held = heldBy(turn, answering, requestFor(turn, answering));
      if (held > ceilingOf(window)) await relieve(turn, answering, "ceiling", held, window);
    }
    const built = requestFor(turn, answering);
    // The model's own limit from its newest list, else the setting (ADR-0043, decision 6),
    // and no more than the room the window has left (ADR-0044).
    const limit = listedModel(lists, name, model)?.outputLimit ?? settings.maxTokens;
    const maxTokens =
      window === undefined ? limit : fittedOutput(limit, window, heldBy(turn, answering, built));
    const started = log.append(
      {
        kind: "model_call_started",
        provider: name,
        model,
        maxTokens,
        settings: adapterSettings,
        reasoning,
        ...built.level,
        ...(maxTokens < limit ? { fittedFrom: limit } : {}),
      },
      turn.prompt,
    );
    const call = started.id;
    const ended = (end: TurnEnd) => ({ end, call });
    const { sent, edited, omitted } = built.selection;
    const versions = edited.length === 0 ? {} : { edited };
    // The two cache markers, for a provider that takes them, and the conversation's lifetime (ADR-0031).
    const cache =
      provider.cacheMarkers === true
        ? {
            cache: {
              lifetime: built.lifetime,
              after: cacheMarkersOf(sent, built.spoken.length > 0),
            },
          }
        : {};
    log.append({ kind: "context_selected", sent, ...versions, omitted, ...cache }, call);
    const request: ModelRequest = { ...built.request, maxTokens };
    const stop = turn.controller.signal;
    const observer = options.observe?.(call, name);
    /** Whether any event of the reply is in the log. From then on the call is not sent again. */
    let begun = false;
    try {
      for (let attempt = 1; ; attempt += 1) {
        // Each attempt is watched on its own: the count starts again with every request.
        const watch = silence === undefined ? undefined : watchForSilence(silence, stop, observer);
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
          return ended({ completed: true });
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
        return ended({ completed: false, cancelled: turn.stop });
      }
      log.append({ kind: "reply_failed", error: describeError(error) }, call);
      return ended({ completed: false, error });
    } finally {
      lastRequest.delete(call);
    }
  }

  /**
   * Asks each turn to stop, for `source`, and gives the ids of the requests.
   * Every request is recorded before any switch is thrown, so the log has the
   * requests before their effects.
   */
  function stop(source: CancelSource, turns: readonly RunningTurn[]): EventId[] {
    const asked = turns.map((turn) => {
      const { id } = log.append({ kind: "cancel_requested", source }, turn.prompt);
      turn.stop = id;
      return id;
    });
    for (const turn of turns) turn.controller.abort();
    return asked;
  }

  const self: Turns = {
    submit: (text, source, named, beforeRecord) =>
      submitTurn(text, source, named, undefined, beforeRecord),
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
      return { accepted: stop(source, toStop) };
    },
    close(conversation) {
      if (!history.conversations.has(conversation)) return { refused: "unknown_conversation" };
      if (history.closed.has(conversation)) return { refused: "closed" };
      const { id } = log.append({ kind: "agent_closed" }, conversation);
      const subagents = [...history.bosses]
        .filter(([subagent, boss]) => boss === conversation && !history.closed.has(subagent))
        .map(([subagent]) => subagent);
      for (const subagent of subagents) log.append({ kind: "agent_closed", by: id }, subagent);
      const answering = [conversation, ...subagents].flatMap((closed) => {
        const turn = running.get(closed);
        return turn === undefined || turn.stop !== undefined ? [] : [turn];
      });
      stop("closed", answering);
      return { accepted: id };
    },
    fork(after, named, wanted, model, prompt, agentName, effort) {
      if (providersNow().length === 0) return { refused: "no_provider" };
      if (named !== undefined && !history.conversations.has(named)) {
        return { refused: "unknown_conversation" };
      }
      const agent = agentName === undefined ? undefined : agentFor(agentName);
      if (typeof agent === "string") return { refused: agent };
      if (agent !== undefined) {
        prompt = agent.prompt;
        // A profile's model is a preference: one named here replaces it, provider and model together (ADR-0030, decision 6).
        if (wanted === undefined && model === undefined) ({ provider: wanted, model } = agent);
      }
      const conversation = named ?? holderOf(history.messages, after)?.conversation;
      if (conversation === undefined) return { refused: "unknown_item" };
      if (history.closed.has(conversation)) return { refused: "closed" };
      if (wanted === undefined && providerGone(conversation)) {
        return { refused: "provider_not_set_up" };
      }
      const choice =
        wanted === undefined
          ? choiceFor(conversation)
          : providersNow().find(({ provider }) => provider.name === wanted);
      if (choice === undefined) return { refused: "unknown_provider" };
      const answerer = withModel(choice, model);
      if (answerer === undefined) return { refused: "unknown_model" };
      if (effort !== undefined && !levelsOf(answerer)?.includes(effort)) {
        return { refused: "unknown_effort" };
      }
      const line = lineOf(history, conversation).messages;
      const message = holderOf(line, after);
      if (message === undefined) return { refused: "unknown_item" };
      if (message.role === "assistant" && message.outcome.status === "arriving") {
        return { refused: "arriving" };
      }
      // A split keeps its origin's system prompt, and with it its agent, unless it names another (ADR-0030, decision 11).
      const system =
        prompt === undefined ? history.systems.get(conversation) : systemFor(prompt, agent);
      if (system === "unknown_prompt") return { refused: "unknown_prompt" };
      const answeredAs =
        agent ?? (prompt === undefined ? history.agents.get(conversation) : undefined);
      // What the split takes over, and of that what was thrown away in its origin, in the order sent.
      const taken = line.slice(0, line.indexOf(message) + 1).flatMap(({ blocks }) => blocks);
      const there = editsIn(edits, conversation);
      const removed = taken.map(({ id }) => id).filter((id) => there.removed.has(id));
      // And of what was edited there, the versions in force, by the ids of their edits.
      const edited = taken.flatMap(({ id }) => there.edited?.get(id)?.id ?? []);
      const from = { conversation, after };
      const started = {
        kind: "conversation_started",
        from,
        removed,
        ...(edited.length === 0 ? {} : { edited }),
        ...answererOf(answerer),
      } as const;
      return { accepted: begin(started, system, answeredAs, effort) };
    },
    start(wanted, model, prompt, agentName, effort, beforeRecord) {
      if (providersNow().length === 0) return { refused: "no_provider" };
      const agent = agentName === undefined ? undefined : agentFor(agentName);
      if (typeof agent === "string") return { refused: agent };
      if (agent !== undefined) {
        prompt = agent.prompt;
        // A profile's model is a preference: one named here replaces it, provider and model together (ADR-0030, decision 6).
        if (wanted === undefined && model === undefined) ({ provider: wanted, model } = agent);
      }
      const choice =
        wanted === undefined
          ? providersNow()[0]
          : providersNow().find(({ provider }) => provider.name === wanted);
      if (choice === undefined) return { refused: "unknown_provider" };
      const answerer = withModel(choice, model);
      if (answerer === undefined) return { refused: "unknown_model" };
      if (effort !== undefined && !levelsOf(answerer)?.includes(effort)) {
        return { refused: "unknown_effort" };
      }
      const found = systemFor(prompt, agent);
      if (found === "unknown_prompt") return { refused: "unknown_prompt" };
      const system = withTitle(found);
      beforeRecord?.();
      const started = { kind: "conversation_started", ...answererOf(answerer) } as const;
      return { accepted: begin(started, system, agent, effort) };
    },
    summarize(from, to, conversation = first()) {
      if (conversation === undefined || !history.conversations.has(conversation)) {
        return { refused: "unknown_conversation" };
      }
      if (providersNow().length === 0) return { refused: "no_provider" };
      if (running.has(conversation)) return { refused: "busy" };
      const line = lineOf(history, conversation).messages;
      const span = turnsSpan(line, from, to);
      if (span === undefined) return { refused: "unknown_item" };
      const turns = line.slice(span.start, span.end);
      const pins = pinsIn(summaries, conversation);
      if (turns.some(({ blocks }) => blocks.some(({ id }) => pins.has(id)))) {
        return { refused: "pinned" };
      }
      const prompt = options.summaryPrompt?.();
      if (prompt === undefined) return { refused: "unknown_prompt" };
      // The model that rations the conversation summarizes it too, or else the one that answers it.
      const setting = rationingOf(history, conversation);
      const own = choiceFor(conversation);
      const choice =
        providersNow().find(({ provider }) => provider.name === setting?.provider) ?? own;
      if (choice === undefined) return { refused: "no_provider" };
      const model = setting?.provider === choice.provider.name ? setting.model : choice.model;
      const { provider } = choice;
      const started = log.append(
        { kind: "summary_started", from, to, provider: provider.name, model },
        conversation,
      );
      const there = editsIn(edits, conversation);
      const transcript = transcriptOf(turns, (id) => there.edited?.get(id)?.text);
      void (async () => {
        const request: ModelRequest = {
          ...settings,
          model,
          system: [prompt],
          messages: [{ role: "user", blocks: [{ type: "text", text: transcript }] }],
        };
        const observer = options.observe?.(started.id, provider.name);
        try {
          let draft = EMPTY_DRAFT;
          for await (const event of provider.stream(
            request,
            observer === undefined ? {} : { observer },
          )) {
            draft = applyStreamEvent(draft, event);
          }
          const reply = completeReply(draft);
          const text = reply.blocks
            .flatMap((block) => (block.type === "text" ? [block.text] : []))
            .join("")
            .trim();
          const { usage } = replyCompleted(reply) as Extract<
            EventBody,
            { kind: "reply_completed" }
          >;
          log.append({ kind: "summary_proposed", text, usage }, started.id);
        } catch (thrown) {
          log.append({ kind: "summary_failed", error: describeError(thrown) }, started.id);
        }
      })();
      return { accepted: started.id };
    },
    acceptSummary(proposal, text) {
      const proposed = summaries.proposals.get(proposal);
      if (proposed === undefined) return { refused: "unknown_item" };
      if (running.has(proposed.conversation)) return { refused: "busy" };
      const accepted = { kind: "summary_accepted", proposal, text: text ?? proposed.text } as const;
      return { accepted: log.append(accepted, proposed.conversation).id };
    },
    undoSummary(summary, conversation = first()) {
      if (conversation === undefined) return { refused: "unknown_conversation" };
      if (running.has(conversation)) return { refused: "busy" };
      if (!summariesIn(summaries, conversation).some(({ id }) => id === summary)) {
        return { refused: "unknown_item" };
      }
      return { accepted: log.append({ kind: "summary_undone", summary }, conversation).id };
    },
    editRelief(relief, text, conversation = first()) {
      if (conversation === undefined) return { refused: "unknown_conversation" };
      if (running.has(conversation)) return { refused: "busy" };
      const inForce = reliefIn(summaries, conversation);
      if (inForce?.id !== relief) return { refused: "unknown_item" };
      if (inForce.text === text) return { refused: "no_change" };
      return { accepted: log.append({ kind: "relief_edited", relief, text }, conversation).id };
    },
    undoRelief(relief, conversation = first()) {
      if (conversation === undefined) return { refused: "unknown_conversation" };
      if (running.has(conversation)) return { refused: "busy" };
      if (reliefIn(summaries, conversation)?.id !== relief) return { refused: "unknown_item" };
      return { accepted: log.append({ kind: "relief_undone", relief }, conversation).id };
    },
    pin(item, pinned, conversation = first()) {
      if (conversation === undefined || !history.conversations.has(conversation)) {
        return { refused: "unknown_conversation" };
      }
      const line = lineOf(history, conversation).messages;
      if (!line.some(({ blocks }) => blocks.some(({ id }) => id === item))) {
        return { refused: "unknown_item" };
      }
      if (pinsIn(summaries, conversation).has(item) === pinned) return { refused: "no_change" };
      const kind = pinned ? "item_pinned" : "item_unpinned";
      return { accepted: log.append({ kind, item }, conversation).id };
    },
    setRationing(on, conversation = first(), wanted, model) {
      if (conversation === undefined || !history.conversations.has(conversation)) {
        return { refused: "unknown_conversation" };
      }
      if (providersNow().length === 0) return { refused: "no_provider" };
      const choice =
        wanted === undefined
          ? choiceFor(conversation)
          : providersNow().find(({ provider }) => provider.name === wanted);
      if (choice === undefined) return { refused: "unknown_provider" };
      const answerer = withModel(choice, model);
      if (answerer === undefined) return { refused: "unknown_model" };
      const by = { provider: answerer.provider.name, model: answerer.model };
      return { accepted: log.append({ kind: "rationing_set", on, ...by }, conversation).id };
    },
    setCache(lifetime, conversation = first()) {
      if (conversation === undefined || !history.conversations.has(conversation)) {
        return { refused: "unknown_conversation" };
      }
      if (lifetimeOf(history, conversation) === lifetime) return { refused: "no_change" };
      return { accepted: log.append({ kind: "cache_lifetime_set", lifetime }, conversation).id };
    },
    setEffort(effort, conversation = first()) {
      if (conversation === undefined || !history.conversations.has(conversation)) {
        return { refused: "unknown_conversation" };
      }
      const choice = choiceFor(conversation);
      if (choice === undefined) return { refused: "no_provider" };
      const levels = levelsOf(choice);
      if (!levels?.includes(effort)) return { refused: "unknown_effort" };
      if (effortFor(effortOf(history, conversation), levels) === effort) {
        return { refused: "no_change" };
      }
      return { accepted: log.append({ kind: "effort_set", effort }, conversation).id };
    },
    rename(conversation, name) {
      if (!history.conversations.has(conversation)) return { refused: "unknown_conversation" };
      if (history.closed.has(conversation)) return { refused: "closed" };
      if ((history.names.get(conversation) ?? "") === name) return { refused: "no_change" };
      const named = name === "" ? {} : { name };
      return { accepted: log.append({ kind: "agent_renamed", ...named }, conversation).id };
    },
    remove(item, conversation = first()) {
      const refused = cannotEdit(item, conversation);
      if (refused !== undefined) return { refused };
      if (editsIn(edits, conversation).removed.has(item)) return { refused: "no_change" };
      return { accepted: log.append({ kind: "context_item_removed", item }, conversation).id };
    },
    restore(item, conversation = first()) {
      const refused = cannotEdit(item, conversation);
      if (refused !== undefined) return { refused };
      if (!editsIn(edits, conversation).removed.has(item)) return { refused: "no_change" };
      return { accepted: log.append({ kind: "context_item_restored", item }, conversation).id };
    },
    edit(item, text, conversation = first()) {
      const refused = cannotChangeText(item, conversation);
      if (refused !== undefined) return { refused };
      const line = lineOf(history, conversation);
      if (textInForce(line, editsIn(edits, conversation), item) === text) {
        return { refused: "no_change" };
      }
      return { accepted: log.append({ kind: "context_item_edited", item, text }, conversation).id };
    },
    revert(item, conversation = first()) {
      const refused = cannotChangeText(item, conversation);
      if (refused !== undefined) return { refused };
      if (editsIn(edits, conversation).edited?.has(item) !== true) return { refused: "no_change" };
      return { accepted: log.append({ kind: "context_item_reverted", item }, conversation).id };
    },
    busy: () => running.size > 0,
    allow: (ask) => answerWait(ask, { answer: "allow" }),
    deny: (ask, text) =>
      answerWait(ask, { answer: "deny", by: "client", ...(text === undefined ? {} : { text }) }),
    alwaysAllow,
    answer: answerQuestions,
  };
  return self;

  /**
   * Why this item's text cannot be changed in this conversation now, or
   * `undefined` when it can: only a text or a result, and only between turns.
   */
  function cannotChangeText(
    item: EventId,
    conversation: EventId,
  ): "unknown_item" | "unknown_conversation" | "busy" | "not_editable" | undefined {
    const refused = cannotEdit(item, conversation);
    if (refused !== undefined) return refused;
    if (running.has(conversation)) return "busy";
    const block = lineOf(history, conversation)
      .messages.flatMap(({ blocks }) => blocks)
      .find(({ id }) => id === item);
    return block !== undefined && isEditable(block) ? undefined : "not_editable";
  }

  /** Why this item cannot be removed or restored in this conversation, or `undefined` when it can. */
  function cannotEdit(
    item: EventId,
    conversation: EventId,
  ): "unknown_item" | "unknown_conversation" | undefined {
    if (!history.conversations.has(conversation)) return "unknown_conversation";
    return holderOf(lineOf(history, conversation).messages, item) === undefined
      ? "unknown_item"
      : undefined;
  }
}

/** Who answers when this choice is made. */
/**
 * A reply's calls in the groups they run in: calls standing together whose
 * tools only read share one, and any other call has one of its own. A call
 * for a tool there is not fails at once, so it counts as one that reads.
 */
function batchesOf<C extends { readonly name: string }>(
  calls: readonly C[],
  tools: readonly Tool[],
): C[][] {
  const batches: { readonly reads: boolean; readonly calls: C[] }[] = [];
  for (const call of calls) {
    const reads = tools.find((tool) => tool.name === call.name)?.readOnly ?? true;
    const last = batches.at(-1);
    if (reads && last?.reads === true) last.calls.push(call);
    else batches.push({ reads, calls: [call] });
  }
  return batches.map(({ calls: grouped }) => grouped);
}

/** Why a call that waited for a decision did not run, as its `tool_run_skipped` says. */
function skipOf(answer: Exclude<Answer, { answer: "allow" }>): {
  readonly reason: "stopped" | "denied" | "nobody_to_ask";
  readonly rule?: string;
  readonly said?: string;
} {
  if (answer.answer === "stopped") return { reason: "stopped" };
  if (answer.by === "nobody") return { reason: "nobody_to_ask" };
  const rule = answer.by === "rule" ? { rule: answer.rule } : {};
  return { reason: "denied", ...rule, ...(answer.text === undefined ? {} : { said: answer.text }) };
}

/**
 * A call's main argument, as its tool works it out. A tool that cannot say
 * gives none, and a path rule then does not match; the run meets the same
 * problem and fails by itself.
 */
/** A main argument as the log keeps it: a command with the program's own secrets masked; a path as it is. */
function maskedTarget(target: Target, secrets: readonly Secret[]): Target {
  return "command" in target ? { command: mask(target.command, secrets).text } : target;
}

async function targetOf({ tool, value }: PreparedCall): Promise<Target | undefined> {
  try {
    return await tool.target?.(value);
  } catch {
    return undefined;
  }
}

/** The most characters of one run's output recorded live; the result holds its start and end. */
export const LIVE_OUTPUT_CHARS = 1_000_000;
/** A line longer than this is recorded in pieces, the last characters held back for the next. */
export const OUTPUT_LINE_CHARS = 8 * 1024;

/**
 * Records a run's output as `tool_run_output` events as it arrives. Each
 * stream is held until a line ends, so that a secret is never cut in two and
 * so missed by the mask; a line with no end is recorded in pieces, keeping
 * back enough characters to hold the longest secret whole.
 */
export function liveOutput(
  log: EventLog,
  run: EventId,
  secrets: readonly Secret[],
): {
  readonly write: (text: string, stream: "stdout" | "stderr") => void;
  readonly flush: () => void;
} {
  const keep = Math.max(512, ...secrets.map(({ value }) => value.length));
  const held = { stdout: "", stderr: "" };
  let recorded = 0;
  let capped = false;
  const record = (stream: "stdout" | "stderr", text: string): void => {
    if (capped || text === "") return;
    const { text: masked, count } = mask(text, secrets);
    if (recorded + masked.length > LIVE_OUTPUT_CHARS) {
      capped = true;
      log.append({ kind: "tool_run_output", stream, text: "", capped: true }, run);
      return;
    }
    recorded += masked.length;
    log.append(
      { kind: "tool_run_output", stream, text: masked, ...(count === 0 ? {} : { masked: count }) },
      run,
    );
  };
  return {
    write(text, stream) {
      let pending = held[stream] + text;
      const end = pending.lastIndexOf("\n");
      if (end !== -1) {
        record(stream, pending.slice(0, end + 1));
        pending = pending.slice(end + 1);
      }
      if (pending.length > OUTPUT_LINE_CHARS) {
        const cut = cutOutside(pending, pending.length - keep, secrets);
        record(stream, pending.slice(0, cut));
        pending = pending.slice(cut);
      }
      held[stream] = pending;
    },
    flush() {
      for (const stream of ["stdout", "stderr"] as const) {
        record(stream, held[stream]);
        held[stream] = "";
      }
    },
  };
}

/** Where to cut a text near `at` without cutting a secret in it: before any secret the cut would fall inside. */
function cutOutside(text: string, at: number, secrets: readonly Secret[]): number {
  let cut = at;
  for (const { value } of secrets) {
    const found = text.indexOf(value, Math.max(0, cut - value.length + 1));
    if (found !== -1 && found < cut) cut = found;
  }
  return cut;
}

/** A preview with the program's own secrets masked in its summary and diff, and how many were. */
function maskedPreview(
  { summary, change }: Preview,
  secrets: readonly Secret[],
): { readonly preview: Preview; readonly masked?: number } {
  const said = mask(summary, secrets);
  const diff = change === undefined ? undefined : mask(change.diff, secrets);
  const count = said.count + (diff?.count ?? 0);
  const preview: Preview = {
    summary: said.text,
    ...(change === undefined || diff === undefined
      ? {}
      : { change: { ...change, diff: diff.text } }),
  };
  return { preview, ...(count === 0 ? {} : { masked: count }) };
}

/**
 * A run with the program's own secrets masked in the text the model reads and
 * in the diff of a change, and how many were. What it saw is kept as it is.
 */
function maskedRun(
  { outcome, seen, change }: Ran,
  secrets: readonly Secret[],
): Omit<Extract<EventBody, { kind: "tool_run_finished" }>, "kind"> {
  const result = outcome.kind === "cancelled" ? undefined : mask(outcome.text, secrets);
  const diff = change === undefined ? undefined : mask(change.diff, secrets);
  const count = (result?.count ?? 0) + (diff?.count ?? 0);
  return {
    outcome:
      result === undefined || outcome.kind === "cancelled"
        ? outcome
        : { ...outcome, text: result.text },
    ...(count === 0 ? {} : { masked: count }),
    ...(seen === undefined ? {} : { seen }),
    ...(change === undefined || diff === undefined
      ? {}
      : { change: { ...change, diff: diff.text } }),
  };
}

/** A view's tools, when the log has listed any. */
function withTools(tools: string | undefined): { readonly tools?: string } {
  return tools === undefined ? {} : { tools };
}

function answererOf({ provider, model }: ProviderChoice): Answerer {
  return { provider: provider.name, model };
}

/**
 * What a run can ask, as the log records it before its first conversation:
 * each provider's name, model and rule for reasoning, and its prices where
 * its adapter has a table (ADR-0056); never a key.
 */
export function providersAvailable(
  providers: readonly ProviderChoice[],
): Extract<EventBody, { kind: "providers_available" }> {
  const offers = providers.map(
    ({ provider, model }): ProviderOffer => ({
      name: provider.name,
      model,
      reasoning: provider.reasoning,
      ...(provider.prices === undefined ? {} : { prices: provider.prices }),
    }),
  );
  return { kind: "providers_available", providers: offers };
}

/** The message that holds the item with this id: a prompt, or a block of a reply. */
function holderOf(messages: readonly Message[], item: EventId): Message | undefined {
  return messages.find(({ blocks }) => blocks.some(({ id }) => id === item));
}
