/**
 * What the harness records about its own work, one entry per thing that happened.
 *
 * An `AgentEvent` is an envelope (id, time, parent) around a body that states
 * facts. It carries no display text: each interface writes its own line from
 * the facts. Events cross a process boundary, so every field must survive
 * `JSON.stringify` unchanged: no class instances, no `undefined` values.
 */

import type { MonthSpend } from "./account.ts";
import type { CacheLifetime, CacheMarker } from "./cache.ts";
import type { RequestOutline } from "./context.ts";
import type { PriceTable } from "./cost.ts";
import type { Effort } from "./effort.ts";
import { ApiError } from "./errors.ts";
import type { ListedModel, ToolOffer } from "./provider.ts";
import type { Question, QuestionAnswer } from "./question.ts";
import type { ReasoningPolicy } from "./reasoning.ts";
import type { AssistantReply, StopKind } from "./reply.ts";
import type { Argument, Rule, Target } from "./rules.ts";
import type { Omission } from "./selection.ts";
import type { SettingChange } from "./settings.ts";
import type { StreamEvent } from "./stream-event.ts";
import type { FileChange, Preview, Seen, ToolOutcome } from "./tool.ts";
import type { WireHeaders, WireRequest } from "./wire-observer.ts";

/** An event's position in its log, counted from 1. A later event has a larger id. */
export type EventId = number;

/**
 * A failure as plain data. The stack is dropped, and so is an `ApiError`'s
 * body, which the log already holds as the chunks of the response.
 */
export type ErrorDescription = {
  readonly name: string;
  readonly message: string;
  /** From an `ApiError`: the HTTP status of the error response. */
  readonly status?: number;
  /** From an `ApiError`: the provider's machine-readable error type. */
  readonly errorType?: string;
  /** From an `ApiError`: the provider's id for the request. */
  readonly requestId?: string;
  /** From an `ApiError`: how long the provider asked the caller to wait before sending again. */
  readonly retryAfterMs?: number;
  /** From an `ApiError`: present when the request was refused as longer than the model's window (ADR-0044). */
  readonly window?: true;
  readonly cause?: ErrorDescription;
};

/**
 * A finished reply's token counts. A count the provider did not report is
 * absent, never 0. A provider may report none at all (ADR-0022).
 */
export type UsageReport = {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly thinkingTokens?: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  /** Of the writes, those kept for an hour (ADR-0031). */
  readonly cacheWrite1hTokens?: number;
};

/**
 * What happened. The five `wire_*` kinds mirror the `WireObserver` calls. The
 * four that follow a request name its `wire_request_sent` event as their
 * parent, and so does `context_sent`.
 *
 * Everything done to answer a prompt hangs under its `model_call_started`
 * events, one per round, each naming the prompt as its parent (ADR-0014,
 * ADR-0023): the choice of what to send, each request sent, each step of the
 * reply, the reply's outcome, and the tools it asked for. A request to stop
 * hangs under the prompt, beside the calls.
 */
export type EventBody =
  /**
   * The providers this run can ask, as its configuration set them up, the
   * first answering a conversation that names none (ADR-0022). Appended once,
   * before the first conversation. Each with the model it is asked for and
   * its rule for reasoning, so a reader can apply that rule before the
   * provider was ever called. Never a key.
   */
  | { readonly kind: "providers_available"; readonly providers: readonly ProviderOffer[] }
  /**
   * The tools every request of this run offers, each as the model reads it
   * (its name, its description and the JSON Schema of its input), and
   * whether it only reads (ADR-0004, ADR-0023). Appended once, before the
   * first conversation, so a reader can show what the next request will
   * offer before one is sent.
   */
  | {
      readonly kind: "tools_available";
      readonly tools: readonly ToolListing[];
      /** The folder the file tools work in, as an absolute path. */
      readonly folder: string;
      /** The most characters one result of a file tool holds (`TRANSPARENTTY_RESULT_CHARS`). */
      readonly resultChars: number;
      /** How long one search may run, in seconds (`TRANSPARENTTY_SEARCH_SECONDS`). */
      readonly searchSeconds: number;
      /** How long a command may run unless it asks for more, in seconds (`TRANSPARENTTY_COMMAND_SECONDS`). */
      readonly commandSeconds: number;
      /** How many model calls one prompt may make (`TRANSPARENTTY_MAX_ROUNDS`); absent when there is no limit (ADR-0043). */
      readonly maxRounds?: number;
      /** The variables left out of a command's environment, by name. Never a value. */
      readonly withheldFromCommands: readonly string[];
      /** The settings whose values are masked in every result, by name. Never a value. */
      readonly secretsMasked: readonly string[];
    }
  /**
   * The rules that decide calls before they wait, as the rules file held
   * them when the run started (ADR-0026). Appended once, after the tools.
   * `file` is relative to the folder; `found` says whether it was there, and
   * without it there are no rules. Every rule is recorded whole, so the log
   * alone says what decided each call (the owner's choice).
   */
  | {
      readonly kind: "rules_available";
      readonly file: string;
      readonly found: boolean;
      readonly rules: readonly Rule[];
    }
  /**
   * A session's file began to be written (ADR-0027, ADR-0028): its id, and
   * the file every event of the log is written to as it is appended, the
   * events before this one included. A new session begins with its first
   * conversation. A saved session opened again has `resumedAfter`, its last
   * event as loaded, and `lostLine` when a half-written last line was left
   * out of what was loaded, and `name`, the name the user gave it (ADR-0057).
   */
  | {
      readonly kind: "session_started";
      readonly session: string;
      readonly file: string;
      readonly resumedAfter?: EventId;
      readonly lostLine?: true;
      readonly name?: string;
    }
  /**
   * The session ends here, in this run, because another is being opened
   * (ADR-0028): `next` names it. The last event of a session's log in a run;
   * a client following the stream is ended after it.
   */
  | { readonly kind: "session_closed"; readonly session: string; readonly next: string }
  /** A saved session was taken off the strip: its file moved into the archived folder. */
  | { readonly kind: "session_archived"; readonly session: string; readonly file: string }
  /** A closed session was put back on the strip: its file moved back. */
  | { readonly kind: "session_unarchived"; readonly session: string; readonly file: string }
  /** A closed session's file was deleted for good. */
  | { readonly kind: "session_deleted"; readonly session: string; readonly file: string }
  /**
   * A saved session, open or not, was given a name by the user, kept in
   * `file` beside it (ADR-0057); without `name`, its name was taken away, and
   * `file` is where it was.
   */
  | {
      readonly kind: "session_renamed";
      readonly session: string;
      readonly name?: string;
      readonly file: string;
    }
  /**
   * A folder of profiles was moved from its old name, `agents`, to its new
   * one, `profiles` (ADR-0034, G3 increment 4): the user's when the harness
   * starts, a project's when the harness first works in it.
   */
  | { readonly kind: "profiles_moved"; readonly from: string; readonly to: string }
  /**
   * The user's `system-prompt.md` was moved to `code.md`, the default's new
   * name (ADR-0054, decision 18), when the harness started: once, with the
   * user's edits, only while `code.md` was missing.
   */
  | { readonly kind: "prompt_moved"; readonly from: string; readonly to: string }
  /**
   * The new session open was given another folder to work in (ADR-0034);
   * that folder's tools and rules follow it, recorded as at a start.
   */
  | { readonly kind: "session_folder_set"; readonly session: string; readonly folder: string }
  /**
   * The session open is a chat (ADR-0054): no folder, no tools, no rules,
   * your prompts only. Recorded where a session records its folder's tools
   * and rules, whenever the chat is opened, new or saved.
   */
  | { readonly kind: "chat_opened"; readonly session: string }
  /**
   * The session opened works in a folder that could not be opened, gone or
   * unreadable: it is there to be read, and nothing new runs in it.
   * `problem` is the system's code, or what went wrong in words.
   */
  | {
      readonly kind: "session_folder_gone";
      readonly session: string;
      readonly folder: string;
      readonly problem: string;
    }
  /**
   * The user asked to see a session's file in the system's file manager
   * (ADR-0033). What came of it follows under this event.
   */
  | { readonly kind: "file_show_asked"; readonly session: string; readonly file: string }
  /**
   * The file manager was asked, under the asking: `selected` when it showed
   * the file itself, false when only its folder could be opened.
   */
  | { readonly kind: "file_shown"; readonly selected: boolean; readonly tries: readonly ShowTry[] }
  /** Nothing could show the file, under the asking. */
  | { readonly kind: "file_not_shown"; readonly tries: readonly ShowTry[] }
  /**
   * The user clicked a link in a reply, to open it in the system's browser
   * (ADR-0045, increment 2). What came of it follows under this event.
   */
  | { readonly kind: "link_open_asked"; readonly address: string }
  /** The browser was handed the address, under the asking; `link_not_opened` when nothing took it. */
  | { readonly kind: "link_opened" | "link_not_opened"; readonly tries: readonly ShowTry[] }
  /**
   * The user asked to see the open session's folder in the system's file
   * manager (ADR-0033, decision 5). What came of it follows under this event.
   */
  | { readonly kind: "folder_open_asked"; readonly session: string; readonly folder: string }
  /** The file manager was handed the folder, under the asking; `folder_not_opened` when nothing took it. */
  | { readonly kind: "folder_opened" | "folder_not_opened"; readonly tries: readonly ShowTry[] }
  /**
   * The program asks a provider which models it offers (ADR-0029): `start`
   * when a session starts with a page to choose from, `refresh` when a
   * client asks again, `request` before a request to a provider whose
   * windows change (ADR-0044), under the prompt the request answers. The
   * exchange is recorded under it, then what came of it.
   */
  | {
      readonly kind: "models_asked";
      readonly provider: string;
      readonly why: "start" | "refresh" | "request" | "settings";
    }
  /** The models the provider listed, under its asking. */
  | {
      readonly kind: "models_listed";
      readonly provider: string;
      readonly models: readonly ListedModel[];
    }
  /**
   * The provider gave no list, under its asking: it has none, it failed, or
   * it did not answer in time. Its default model can still be chosen.
   */
  | {
      readonly kind: "models_unlisted";
      readonly provider: string;
      readonly error: ErrorDescription;
    }
  /**
   * The program asks a provider's account what has been spent this month
   * (ADR-0056): `open` when a session opens with a page, `refresh` when a
   * client asks again, `settings` when the account's key is saved. The
   * exchange is recorded under it, then what came of it.
   */
  | {
      readonly kind: "account_read_asked";
      readonly provider: string;
      readonly why: "open" | "refresh" | "settings";
    }
  /** What the account said, under its asking. */
  | ({ readonly kind: "account_read"; readonly provider: string } & MonthSpend)
  /** The account said nothing, under its asking: it refused the key, failed, or did not answer in time. */
  | {
      readonly kind: "account_not_read";
      readonly provider: string;
      readonly error: ErrorDescription;
    }
  /**
   * Writing the session's file failed, so nothing after `after`, the last
   * event written, is on disk. The run goes on in memory (the owner's
   * choice). `code` is the system's, such as `ENOSPC`.
   */
  | {
      readonly kind: "session_write_failed";
      readonly session: string;
      readonly code: string;
      readonly after: EventId;
    }
  /**
   * A conversation began: a line of prompts and replies of its own
   * (ADR-0021). Every prompt names its conversation as its parent. With
   * `from`, it was split from another conversation and takes over the
   * beginning of that one's line, and `removed` lists what of that beginning
   * was thrown away there, which is thrown away here too from the start.
   * `edited` lists, by the ids of their `context_item_edited` events, the
   * edited versions in force there, which are in force here too (ADR-0024).
   * `provider` and `model` say who answers it (ADR-0022); the harness always
   * names both, and a reader of a log without them takes the first provider.
   * With `boss`, it is a subagent that agent started (ADR-0039): its parent is
   * the run of the `delegate` call that started it.
   */
  | {
      readonly kind: "conversation_started";
      readonly boss?: EventId;
      readonly from?: ConversationOrigin;
      readonly removed?: readonly EventId[];
      readonly edited?: readonly EventId[];
      readonly provider?: string;
      readonly model?: string;
    }
  /**
   * The harness set out to ask a model for a reply. Its parent is the prompt
   * it serves. What it sends is in the `context_selected` and
   * `wire_request_sent` events under it; these are the settings it was made with.
   */
  | {
      readonly kind: "model_call_started";
      /** Which provider was asked, as its adapter names itself. */
      readonly provider: string;
      readonly model: string;
      readonly maxTokens: number;
      /** The adapter's own settings it made this call with, such as Anthropic's thinking display (ADR-0022). */
      readonly settings: Readonly<Record<string, string>>;
      /** How the provider asked treats reasoning that is sent back, as its adapter said. */
      readonly reasoning: ReasoningPolicy;
      /** The effort level the request names, when the model's list gives levels (ADR-0037). */
      readonly effort?: Effort;
      /**
       * The output limit before it was fitted to the room the window had left
       * (ADR-0044), present only when `maxTokens` is less than it.
       */
      readonly fittedFrom?: number;
    }
  /** A request exactly as sent, credentials redacted, so it can be shown or built again. */
  | { readonly kind: "wire_request_sent"; readonly request: WireRequest }
  /**
   * What that request held, read back out of its bytes: settings and items in
   * provider-neutral words. Its parent is the request's `wire_request_sent` event.
   */
  | ({ readonly kind: "context_sent" } & RequestOutline)
  | {
      readonly kind: "wire_response_started";
      readonly status: number;
      readonly headers: WireHeaders;
    }
  | { readonly kind: "wire_response_chunk"; readonly text: string }
  | { readonly kind: "wire_response_ended" }
  | { readonly kind: "wire_request_failed"; readonly error: ErrorDescription }
  /** One step of a reply arriving, as the provider adapter translated it. */
  | { readonly kind: "reply"; readonly event: StreamEvent }
  /** The reply arrived whole. Its content is in the `reply` events before this one. */
  | {
      readonly kind: "reply_completed";
      /** Why the reply stopped, in core's words and in the provider's own. */
      readonly stop: StopKind;
      readonly stopReason: string;
      /** The model that answered, as the provider named it, which need not be the one asked for. */
      readonly model: string;
      readonly usage: UsageReport;
    }
  /** No whole reply was obtained: the call failed, or what arrived could not be assembled. */
  | { readonly kind: "reply_failed"; readonly error: ErrorDescription }
  /**
   * An attempt of a model call failed in a way that may pass, before any of a
   * reply arrived, and the same request will be sent again after a wait. Its
   * parent is the model call. The attempt that follows is the next
   * `wire_request_sent` under that call.
   */
  | {
      readonly kind: "retry_scheduled";
      /** The number of the attempt to come, counted from 1. The first retry is attempt 2. */
      readonly attempt: number;
      /** How many attempts the call gets at most. */
      readonly maxAttempts: number;
      readonly waitMs: number;
      /** Who chose the wait: the provider, by asking for it, or the harness, by backing off. */
      readonly waitFrom: "provider" | "backoff";
      /** Why the attempt before this one failed. */
      readonly error: ErrorDescription;
      /** The `wire_request_sent` event of the attempt that failed, when its traffic was recorded. */
      readonly after?: EventId;
    }
  /**
   * Someone asked for the reply that is being awaited to be stopped. Its
   * parent is the prompt whose turn is to stop. What became of the reply is
   * the outcome under the model call: `reply_cancelled`, or `reply_completed`
   * when the request came too late to stop anything.
   */
  | { readonly kind: "cancel_requested"; readonly source: CancelSource }
  /**
   * The reply was stopped because someone asked. `by` names the
   * `cancel_requested` event. What had arrived is in the `reply` events before
   * this one. It is not a failure: nothing went wrong.
   */
  | { readonly kind: "reply_cancelled"; readonly by: EventId }
  /**
   * A tool the reply asked for began to run (ADR-0023, decision 4). Its
   * parent is the model call whose reply asked; `item` is the id of the call's
   * block in that reply. The calls of one reply run one after another.
   */
  | { readonly kind: "tool_run_started"; readonly item: EventId; readonly name: string }
  /**
   * How the run ended: done, failed with its reason and the text the model
   * reads, or cancelled by a stop. Its parent is the run's `tool_run_started`.
   * `masked` counts the values of the program's own secrets replaced in the
   * text before it was recorded; it is absent when there were none.
   */
  | {
      readonly kind: "tool_run_finished";
      readonly outcome: ToolOutcome;
      readonly masked?: number;
      /** A file the run read or wrote, as it now is: the record the edit check reads (ADR-0025, decision 4). */
      readonly seen?: Seen;
      /** What a write did to a file, with its diff, which the model is not sent (ADR-0025, decision 10). */
      readonly change?: FileChange;
    }
  /**
   * A call the reply asked for that was not run: the turn was stopped first,
   * the prompt reached its limit of rounds, the user denied it, or nobody could
   * be asked (ADR-0025, decision 1). Its parent is the model call whose reply
   * asked. `rounds` is how many model calls the prompt had made; `said` is
   * what the user wrote with a denial, or a deny rule's reason; `rule` names
   * the rule that denied it (ADR-0026).
   */
  | {
      readonly kind: "tool_run_skipped";
      readonly item: EventId;
      readonly name: string;
      readonly reason: "stopped" | "round_limit" | "denied" | "nobody_to_ask" | "program_stopped";
      readonly rounds: number;
      readonly rule?: string;
      readonly said?: string;
    }
  /**
   * A piece of a command's output as it arrives, from its stdout or its
   * stderr, under the run's `tool_run_started`. Held until a line ends, so a
   * secret is masked whole; `masked` counts the secrets replaced. `capped`
   * marks the last: what the run prints after it is not recorded live, and its
   * result holds the start and the end.
   */
  | {
      readonly kind: "tool_run_output";
      readonly stream: "stdout" | "stderr";
      readonly text: string;
      readonly masked?: number;
      readonly capped?: true;
    }
  /**
   * The system prompt of a conversation, its parent, put together when the
   * conversation started and fixed for it (ADR-0030, decision 9): the prompt
   * named, then the project's `AGENTS.md`, each part as it was sent.
   */
  | {
      readonly kind: "system_prompt_set";
      readonly prompt: string;
      readonly parts: readonly SystemPart[];
    }
  /**
   * One of the user's stock prompts, such as `code.md`, was missing, so the
   * program wrote it from its stock template (ADR-0030, decision 2). Only
   * logs written before ADR-0060 hold one: the program no longer writes them.
   */
  | { readonly kind: "prompt_file_written"; readonly file: string }
  /**
   * A project's prompt file is there but was not read, as a file tool would
   * not open its path (the owner's answer to the nightly review of
   * 2026-11-23): a refused `AGENTS.md` is not sent, and a refused prompt
   * gives way to the user's of its name. Under the conversation whose system
   * prompt it was read for; one of the harness's own prompts has no parent.
   */
  | ({ readonly kind: "prompt_file_refused" } & RefusedPart)
  /**
   * A conversation, its parent, is answered as an agent (ADR-0030, decision 6):
   * its definition as it was read when the conversation started, which
   * chose the prompt, provider and model recorded beside it.
   */
  | { readonly kind: "agent_set"; readonly agent: Agent }
  /**
   * A conversation, its parent, is given a name by the user, or without one
   * has its name taken away, and is called again by its profile or its first
   * prompt. A name is how the user tells agents apart: it is never sent.
   */
  | { readonly kind: "agent_renamed"; readonly name?: string }
  /**
   * A conversation, its parent, is closed for good by the user: it takes no
   * more prompts, and a turn it was answering is stopped. What it did stays
   * in the log. A subagent closed with its boss names the boss's event as `by`.
   */
  | { readonly kind: "agent_closed"; readonly by?: EventId }
  /**
   * How long the provider is asked to keep a conversation's start, its
   * parent, from its next request on (ADR-0031, decision 2). A conversation
   * with none takes its origin's, or 5 minutes.
   */
  | { readonly kind: "cache_lifetime_set"; readonly lifetime: CacheLifetime }
  /**
   * The effort level a conversation, its parent, is chosen to work at, from
   * its next request on (ADR-0037). A conversation with none takes its
   * origin's, or `high`, as far as its model takes it.
   */
  | { readonly kind: "effort_set"; readonly effort: Effort }
  /**
   * Whether a conversation's tool results are rationed when each turn ends,
   * and by which provider and model (ADR-0032). Its parent is the
   * conversation; a split takes its origin's.
   */
  | {
      readonly kind: "rationing_set";
      readonly on: boolean;
      readonly provider: string;
      readonly model: string;
    }
  /**
   * A tool result, `item`, is passed to a model to be cut down to what the
   * turn's task still needs (ADR-0032). Its parent is the turn's prompt; the
   * request's wire hangs under it.
   */
  | {
      readonly kind: "ration_started";
      readonly item: EventId;
      readonly provider: string;
      readonly model: string;
    }
  /** What the rationing model answered, and what it was counted for. Its parent is `ration_started`. */
  | {
      readonly kind: "ration_finished";
      readonly item: EventId;
      readonly text: string;
      readonly usage: UsageReport;
      /** Whether the answer became an edit of the result: not when it is empty or no shorter. */
      readonly applied: boolean;
    }
  /** The rationing call failed; the result stays whole. Its parent is `ration_started`. */
  | { readonly kind: "ration_failed"; readonly item: EventId; readonly error: ErrorDescription }
  /**
   * A run of whole turns, from the prompt `from` through the turn of the
   * prompt `to`, is passed to a model to be summarized (ADR-0032, decision
   * 9). Its parent is the conversation; the request's wire hangs under it.
   */
  | {
      readonly kind: "summary_started";
      readonly from: EventId;
      readonly to: EventId;
      readonly provider: string;
      readonly model: string;
    }
  /** The summary the model wrote, waiting to be accepted. Its parent is `summary_started`. */
  | { readonly kind: "summary_proposed"; readonly text: string; readonly usage: UsageReport }
  /** The summarizing call failed. Its parent is `summary_started`. */
  | { readonly kind: "summary_failed"; readonly error: ErrorDescription }
  /**
   * The user accepted a proposed summary, as written or edited: from the
   * conversation's next request, the turns it stands for are sent as it. Its
   * parent is the conversation, and its id names the summary.
   */
  | { readonly kind: "summary_accepted"; readonly proposal: EventId; readonly text: string }
  /**
   * A running turn's context passed its ceiling below the model's window, or
   * its request was refused as longer than the window, and the conversation's
   * own model is asked for a summary of the turn so far, with the user's
   * `relief.md` sent after the newest results (ADR-0044). Its parent is the
   * turn's prompt; the request's wire hangs under it.
   */
  | {
      readonly kind: "relief_started";
      readonly conversation: EventId;
      readonly reason: "ceiling" | "refused";
      /**
       * What stays whole: the newest round and the turn's prompt, between
       * rounds; or the new prompt alone, at a turn's start.
       */
      readonly shape: "round" | "start";
      /** What the harness reckoned the request held, and the window and the ceiling it was set against. */
      readonly held: number;
      readonly window: number;
      readonly ceiling: number;
      /** The last message the summary stands for. The turn's prompt is kept whole. */
      readonly through: EventId;
      /** The newest pinned message, after which the summary starts; absent, it starts at the beginning. */
      readonly after?: EventId;
      readonly provider: string;
      readonly model: string;
      /** The prompt file sent, by its name, and its text as sent (ADR-0043, decision 2). */
      readonly prompt: string;
      readonly text: string;
    }
  /** The summary the model wrote, in force at once in place of what it stands for. Its parent is `relief_started`. */
  | { readonly kind: "relief_applied"; readonly text: string; readonly usage: UsageReport }
  /**
   * No summary was put in place: the call failed, or its answer was empty,
   * asked for a tool, or was no shorter than what it would replace. Its
   * parent is `relief_started`.
   */
  | {
      readonly kind: "relief_failed";
      readonly why: "failed" | "empty" | "asked_for_tools" | "not_shorter";
      readonly error?: ErrorDescription;
      readonly usage?: UsageReport;
    }
  /**
   * The user changed relief's summary in force, between turns (ADR-0044): its
   * id names the new version, sent in the summary's place. Its parent is the conversation.
   */
  | { readonly kind: "relief_edited"; readonly relief: EventId; readonly text: string }
  /**
   * The user undid the relief in force, between turns: what it stood for is
   * sent again, or the relief before it. Its parent is the conversation.
   */
  | { readonly kind: "relief_undone"; readonly relief: EventId }
  /** A summary in force was undone: its turns are sent again. Its parent is the conversation. */
  | { readonly kind: "summary_undone"; readonly summary: EventId }
  /** An item is pinned: no summary may stand for it. Its parent is the conversation. */
  | { readonly kind: "item_pinned"; readonly item: EventId }
  | { readonly kind: "item_unpinned"; readonly item: EventId }
  /** One of the user's agents was written from the page, whole (ADR-0030, decision 14). */
  | { readonly kind: "agent_saved"; readonly agent: Agent }
  /** One of the user's agents was deleted from the page; its memory is kept. */
  | { readonly kind: "agent_deleted"; readonly name: string; readonly file: string }
  /** An agent's memory was written from the page, whole. */
  | {
      readonly kind: "memory_saved";
      readonly name: string;
      readonly file: string;
      readonly text: string;
    }
  /**
   * One of the user's prompts written from the page, whole (ADR-0030,
   * decision 14): the only file the page writes. New conversations use it.
   */
  | {
      readonly kind: "prompt_saved";
      readonly name: string;
      readonly file: string;
      readonly text: string;
    }
  /**
   * The settings file written from the page (ADR-0049): each setting changed,
   * a secret only as set or cleared, never its value.
   */
  | {
      readonly kind: "settings_saved";
      readonly file: string;
      readonly changed: readonly SettingChange[];
    }
  /** One of the user's prompts deleted from the page; a deleted stock prompt comes back from its template. */
  | { readonly kind: "prompt_deleted"; readonly name: string; readonly file: string }
  /**
   * A call's main argument as its tool worked it out, before anything was
   * decided (ADR-0027, decision 13): the path every link leads to, relative
   * to the folder, or the command, the program's own secrets masked. Under
   * the model call; `item` is the call. A rule can be tried against it later.
   */
  | {
      readonly kind: "call_target";
      readonly item: EventId;
      readonly name: string;
      readonly target: Target;
    }
  /**
   * The loop waits for the user before running a call whose tool does not
   * only read (ADR-0004, ADR-0025). Its parent is the model call whose reply
   * asked; `item` is the call. Its id is what an `allow` or `deny` names.
   */
  | {
      readonly kind: "permission_asked";
      readonly item: EventId;
      readonly name: string;
      /**
       * What the call would do, worked out before asking: a line, and for a
       * file the change with its diff. `masked` counts the program's own
       * secrets replaced in it.
       */
      readonly preview?: Preview;
      readonly masked?: number;
    }
  /**
   * The answer to a `permission_asked`, its parent: from a client, from a
   * rule, which `rule` names by its id (ADR-0026), or a denial because nobody
   * can answer in this run. `text` is what the user wrote with a denial, or a
   * deny rule's reason. `always` marks a client's Always allow, whose
   * `rule_added` follows under it. A wait that a stop ended has no answer;
   * the call's `tool_run_skipped` says it was stopped.
   */
  | {
      readonly kind: "permission_answered";
      readonly answer: "allow" | "deny";
      readonly by: "client" | "nobody" | "rule";
      readonly rule?: string;
      readonly text?: string;
      readonly always?: true;
    }
  /**
   * An `ask_user` run puts its questions to the user and waits (ADR-0038).
   * Its parent is the run's `tool_run_started`; its id is what an `answer`
   * names. A turn's questions wait one call after another.
   */
  | { readonly kind: "question_asked"; readonly questions: readonly Question[] }
  /**
   * The answers to a `question_asked`, its parent: from a client, one per
   * question in its order, or none because nobody can answer in this run. A
   * wait that a stop ended has no answers; the run ends cancelled.
   */
  | {
      readonly kind: "question_answered";
      readonly by: "client" | "nobody";
      readonly answers?: readonly QuestionAnswer[];
    }
  /**
   * A `delegate` call waits to start its subagent, since its boss has as
   * many running as it may (ADR-0039, decision 8). Its parent is the run.
   */
  | { readonly kind: "subagent_waiting"; readonly running: number }
  /**
   * A rule made by Always allow, which holds for every conversation until the
   * program stops and is never written to the rules file (ADR-0026, decisions
   * 2 and 13). Its parent is the answer that made it.
   */
  | { readonly kind: "rule_added"; readonly rule: Rule }
  /**
   * The prompt made as many model calls as one prompt may, and the last reply
   * asked for tools again, so the turn ended there. Its parent is the prompt.
   */
  | { readonly kind: "round_limit_reached"; readonly rounds: number }
  /**
   * The harness added a message of its own to the conversation (ADR-0043,
   * decision 2): the text of the user's prompt file `prompt`, as sent, and
   * why. `output_limit`: the reply of the call that is its parent reached its
   * output limit, and `count` says which time this is in the turn. The
   * history holds it as a message whose source is the harness.
   */
  | {
      readonly kind: "harness_message_sent";
      readonly prompt: string;
      readonly text: string;
      readonly reason: "output_limit";
      readonly count: number;
    }
  /**
   * The reply that ended a turn suggested the user's next prompt (ADR-0055):
   * its last text ended with `<next-prompt>…</next-prompt>`, and `text` is
   * what the tag held. Its parent is that reply's model call. Recorded only
   * for a turn the user prompted, never a subagent's; the reply stays in the
   * history as it was written, tag and all.
   */
  | { readonly kind: "prompt_suggested"; readonly text: string }
  /**
   * The reply that ended a turn gave the session its title (ADR-0059): its
   * last text ended with `<session-title>…</session-title>`, and `title` is
   * what the tag held, cleaned up as a name is. Its parent is that reply's
   * model call. Recorded once a session, for a turn the user prompted of an
   * agent that is not a subagent; the reply stays in the history as written.
   * A name the user gives the session comes before it.
   */
  | { readonly kind: "session_titled"; readonly title: string }
  /**
   * A prompt was taken for a model call, from the command line or from a
   * protocol client, or from a boss to its subagent. Its parent is the
   * conversation it was said in. `run` is the boss's call that sent it, the
   * `tool_run_started` of its `delegate` or `message_subagent` (ADR-0039).
   */
  | {
      readonly kind: "prompt_submitted";
      readonly text: string;
      readonly source: PromptSource;
      readonly run?: EventId;
    }
  /**
   * What of the history was chosen for the request about to be made: the ids
   * of the blocks sent, in order, and what was left out, with the reason.
   * Recorded before the request is sent. `context_sent` then says what went out.
   * Its parent is the model call it was chosen for. `edited` names the items
   * of `sent` that went out as an edited version, and which; it is absent when
   * none did (ADR-0024, with a note).
   */
  | {
      readonly kind: "context_selected";
      readonly sent: readonly EventId[];
      readonly edited?: readonly EditedItem[];
      readonly omitted: readonly Omission[];
      /**
       * What the request asked its provider to cache (ADR-0031): the lifetime,
       * and where each marker stood. Absent for a provider that takes none.
       */
      readonly cache?: { readonly lifetime: CacheLifetime; readonly after: readonly CacheMarker[] };
    }
  /**
   * The user took an item out of what is sent to the model, or put one back.
   * `item` is the id of a block of the history. The history is not touched;
   * the next request in the conversation is built without the item, or with
   * it again. Like a prompt, the parent is the conversation it was done in;
   * one that names none applies to the messages that name none.
   */
  | { readonly kind: "context_item_removed"; readonly item: EventId }
  | { readonly kind: "context_item_restored"; readonly item: EventId }
  /**
   * The user changed the text of an item of what is sent, or put its original
   * back (ADR-0024). `item` is the id of a prompt, a reply's text or a tool
   * result. The history is not touched: the edited text is a new version of
   * the item, named by this event's id, and the conversation's next request
   * carries the newest version in the item's place. Done only between turns.
   * Like a removal, the parent is the conversation it was done in.
   */
  | {
      readonly kind: "context_item_edited";
      readonly item: EventId;
      readonly text: string;
      /** The rationing call that wrote this text, when no client did (ADR-0032). */
      readonly ration?: EventId;
    }
  | { readonly kind: "context_item_reverted"; readonly item: EventId }
  /** The local protocol server began listening. Its token is never recorded. */
  | { readonly kind: "server_started"; readonly host: string; readonly port: number }
  /** The server turned a request away before reading anything but its headers. */
  | {
      readonly kind: "server_request_refused";
      readonly reason: RefusalReason;
      readonly method: string;
      readonly path: string;
      /** The request's `Origin` header, when it had one: the site whose page sent it. */
      readonly origin?: string;
      /** Set on the last refusal that is recorded. Later ones are refused without an event. */
      readonly last?: true;
    };

/** One program run to show a file (ADR-0033): what was run, without a shell, and how it ended. */
export type ShowTry = {
  readonly program: string;
  readonly args: readonly string[];
  /** Its exit code; absent when it could not start or was ended at the limit. */
  readonly exit?: number;
  /** What it said went wrong, the system's code when it could not start, or the limit it ran into. */
  readonly problem?: string;
};

/**
 * Where a conversation that was split from another begins. It takes over the
 * line of `conversation` up to and including the message that `after` names:
 * `after` is the id of a message or of one of its blocks, and the whole
 * message is taken over either way.
 */
export type ConversationOrigin = { readonly conversation: EventId; readonly after: EventId };

/** An item that went out as an edited version: the item's id, and the id of the edit that made the version. */
export type EditedItem = { readonly item: EventId; readonly version: EventId };

/** A tool as the run lists it: what a request offers, and whether it only reads. */
export type ToolListing = ToolOffer & {
  readonly readOnly: boolean;
  /** An agent's memory tool: offered only where there is a memory, and run without asking (ADR-0030, decision 8). */
  readonly memory?: true;
  /** A tool that starts subagents: offered only to an agent that is not one (ADR-0039, decision 7). */
  readonly delegates?: true;
  /** What the rules match it by, a path or a command; absent for a tool matched by name alone (ADR-0026). */
  readonly argument?: Argument;
};

/** One part of a conversation's system prompt, as it was sent (ADR-0030). */
export type SystemPart = {
  /** A prompt from a prompts folder, the project's instructions, or an agent's memory. */
  readonly kind: "prompt" | "agents_md" | "memory";
  /** The prompt's name, `AGENTS.md`, or `memory`. */
  readonly name: string;
  /** The file it was read from; none for a prompt the program ships, read from the program (ADR-0060). */
  readonly file?: string;
  /** Its text as sent, its placeholders filled. */
  readonly text: string;
};

/**
 * Why a project's file was not read: every link on it leads `outside` the
 * project, to a path on the deny list (`denied`), or to something that is
 * `not_a_file`; or it is `unreadable`.
 */
export type FileRefusal = "outside" | "denied" | "not_a_file" | "unreadable";

/** A project's file that is there but was not read: which part it would have been, and why. */
export type RefusedPart = {
  /** A prompt from the project's prompts folder, or the project's instructions. */
  readonly part: "prompt" | "agents_md";
  /** The prompt's name, or `AGENTS.md`. */
  readonly name: string;
  readonly file: string;
  readonly why: FileRefusal;
  /** For `unreadable`, the system's code, such as `EACCES`. */
  readonly code?: string;
};

/**
 * An agent as its definition was read (ADR-0030, decision 13): its name is
 * its file's, without `.json`; it names a prompt, and may name a provider
 * and a model.
 */
export type Agent = {
  readonly name: string;
  /** The project's agents folder, or the user's. */
  readonly from: "project" | "yours";
  readonly file: string;
  readonly description: string;
  readonly prompt: string;
  readonly provider?: string;
  readonly model?: string;
  /** What its agents do about a tool that asks, by the tool's name (ADR-0046); a tool left out asks. */
  readonly rules?: ProfileRules;
};

/** A profile's rules: a tool that asks, and whether it is always allowed or always denied (ADR-0046). */
export type ProfileRules = Readonly<Record<string, "allow" | "deny">>;

/** Who answers: a provider, as its adapter names itself, and the model it is asked for. */
export type Answerer = { readonly provider: string; readonly model: string };

/** A provider a conversation can be answered by. */
export type ProviderOffer = {
  readonly name: string;
  readonly model: string;
  readonly reasoning: ReasoningPolicy;
  /** Its list prices, when its adapter has a table (ADR-0056), so a session read later is priced as it was then. */
  readonly prices?: PriceTable;
};

/** Where a prompt came from: the command line, a client, or a boss that gave a subagent its task (ADR-0039). */
export type PromptSource = "command_line" | "client" | "agent";

/**
 * Who asked for a stop: a client, Ctrl-C in the terminal, the opening of a
 * session whose last run ended while a reply was arriving (ADR-0028), the
 * stop of a subagent's boss (ADR-0039), or the close of its agent.
 */
export type CancelSource = "client" | "interrupt" | "session_opened" | "boss" | "closed";

/**
 * Which check a refused request failed: its `Host` header named another
 * server, its `Origin` header named a page this server did not serve, or it
 * did not present the token.
 */
export type RefusalReason = "host" | "origin" | "token";

export type AgentEvent = EventBody & {
  readonly id: EventId;
  /** When the event was appended, in milliseconds since 1970. Order comes from `id`, not from this. */
  readonly time: number;
  /** The earlier event this one belongs under, if any. */
  readonly parent?: EventId;
};

/** The events that report HTTP traffic. */
export type WireEvent = Extract<AgentEvent, { readonly kind: `wire_${string}` }>;

/** The event that closes a reply which arrived whole. */
export function replyCompleted(reply: AssistantReply): EventBody {
  const {
    inputTokens,
    outputTokens,
    thinkingTokens,
    cacheReadTokens,
    cacheWriteTokens,
    cacheWrite1hTokens,
  } = reply.usage;
  return {
    kind: "reply_completed",
    stop: reply.stop,
    stopReason: reply.stopReason,
    model: reply.model,
    usage: {
      ...(inputTokens === undefined ? {} : { inputTokens }),
      ...(outputTokens === undefined ? {} : { outputTokens }),
      ...(thinkingTokens === undefined ? {} : { thinkingTokens }),
      ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
      ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
      ...(cacheWrite1hTokens === undefined ? {} : { cacheWrite1hTokens }),
    },
  };
}

/** How many causes deep a description follows, so a chain that loops still ends. */
const MAX_CAUSES = 8;

/** Turns anything that was thrown into an `ErrorDescription`. */
export function describeError(error: unknown, causesLeft = MAX_CAUSES): ErrorDescription {
  if (!(error instanceof Error)) return { name: "NonError", message: String(error) };
  const api = error instanceof ApiError ? error : undefined;
  return {
    name: error.name,
    message: error.message,
    ...(api?.status === undefined ? {} : { status: api.status }),
    ...(api?.errorType === undefined ? {} : { errorType: api.errorType }),
    ...(api?.requestId === undefined ? {} : { requestId: api.requestId }),
    ...(api?.retryAfterMs === undefined ? {} : { retryAfterMs: api.retryAfterMs }),
    ...(api?.window === true ? { window: true } : {}),
    ...(error.cause === undefined || causesLeft === 0
      ? {}
      : { cause: describeError(error.cause, causesLeft - 1) }),
  };
}
