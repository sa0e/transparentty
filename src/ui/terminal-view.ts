import type { AgentEvent, EventId } from "../core/agent-event.ts";
import { applyHistoryEvent, EMPTY_HISTORY } from "../core/history.ts";
import { applyEditEvent, EMPTY_EDIT_RECORD, editsIn, textInForce } from "../core/selection.ts";
import type { StreamEvent } from "../core/stream-event.ts";
import {
  applyTotalsEvent,
  conversationOfCall,
  costsOf,
  EMPTY_TOTALS_STATE,
  totalsOf,
} from "../core/totals.ts";
import {
  formatCancelled,
  formatCancelRequest,
  formatConversation,
  formatFailure,
  formatHarnessMessage,
  formatPermissionAnswered,
  formatPermissionAsked,
  formatPromptSuggested,
  formatQuestionAsked,
  formatReliefApplied,
  formatReliefFailed,
  formatReliefStarted,
  formatRetry,
  formatRoundLimit,
  formatRuleAdded,
  formatRulesInForce,
  formatSessionTitled,
  formatStopReason,
  formatToolRun,
  formatToolSkipped,
  formatTotals,
  formatUsage,
  formatWindowReached,
} from "./reply-notes.ts";
import {
  formatAccountNotRead,
  formatAccountRead,
  formatAgentClosed,
  formatAgentDeleted,
  formatAgentRenamed,
  formatAgentSaved,
  formatAgentSet,
  formatCacheLifetime,
  formatClientPrompt,
  formatContextEdit,
  formatEffortSet,
  formatFileShowAsked,
  formatFileShown,
  formatFolderOpenAsked,
  formatFolderOpened,
  formatLinkOpenAsked,
  formatLinkOpened,
  formatMemorySaved,
  formatModelsListed,
  formatModelsUnlisted,
  formatPromptDeleted,
  formatPromptFileRefused,
  formatPromptFileWritten,
  formatPromptSaved,
  formatRationed,
  formatRationingSet,
  formatRefusal,
  formatServerStarted,
  formatSessionClosed,
  formatSessionFolderGone,
  formatSessionFolderSet,
  formatSessionRenamed,
  formatSessionStarted,
  formatSessionWriteFailed,
  formatSettingsSaved,
  formatSplit,
  formatStarted,
  formatSubagentTask,
  formatSubagentWaiting,
  formatSystemPrompt,
} from "./server-notes.ts";
import { createStreamRenderer } from "./stream-renderer.ts";
import { printable } from "./text.ts";
import { createWirePrinter } from "./wire-printer.ts";

/** Stands for "no reply" where `undefined` already means a reply whose events name no call. */
const NONE = Symbol("none");

export type TerminalViewOptions = {
  /** Receives the answer and nothing else, so it can be piped. */
  answer: (text: string) => void;
  /** Receives everything else: thinking, notes, the wire, failures. */
  notes: (text: string) => void;
  /** Whether raw HTTP traffic is printed as it happens. */
  showWire: boolean;
  /**
   * A session's events loaded from its file (ADR-0028): taken in so that
   * later events are placed and worded right, and not printed again.
   */
  past?: readonly AgentEvent[];
};

/**
 * The plain terminal interface: everything it prints, it prints from events
 * of the log. Subscribe the returned function to an `EventLog`.
 *
 * With the wire shown, the raw stream is already printing as it arrives, so
 * the rendered reply waits for the reply's end instead of landing between two
 * chunks.
 *
 * There is one screen and replies of several conversations can arrive at once
 * (ADR-0021). One reply prints as it arrives. Everything else that arrives
 * meanwhile, a second reply or a note, waits and is printed in the order of
 * the log once that reply has ended. A reply in another conversation than the
 * first is headed by a line that names it. The wire is printed at once.
 */
export function createTerminalView(given: TerminalViewOptions): (event: AgentEvent) => void {
  // Everything printed passes here, so no text from the model, a tool or the wire can steer the terminal.
  /** True while the past is taken in, which prints nothing. */
  let muted = false;
  const options: TerminalViewOptions = {
    ...given,
    answer: (text) => {
      if (!muted) given.answer(printable(text));
    },
    notes: (text) => {
      if (!muted) given.notes(printable(text));
    },
  };
  const { notes } = options;
  /**
   * The conversation and what was edited in it, read by core's own folds, so
   * an edit's line can say how long the text it replaced was. Worked out when
   * the edit arrives, since its line may be printed later.
   */
  let history = EMPTY_HISTORY;
  // What each conversation was counted for so far (ADR-0031, decision 3).
  let totals = EMPTY_TOTALS_STATE;
  let edits = EMPTY_EDIT_RECORD;
  const replaced = new Map<EventId, number>();
  let print = createPrinter(options);
  /** The first conversation, whose replies need no heading. */
  let first: EventId | undefined;
  /** Where each prompt was said, which call answers each prompt, and which prompt each call answers. */
  const conversationOf = new Map<EventId, EventId>();
  const callFor = new Map<EventId, EventId>();
  const promptOf = new Map<EventId, EventId>();
  /**
   * The conversation whose output was printed last. A heading names a
   * conversation when the output turns to it, so the rounds of one prompt
   * share one heading.
   */
  let lastShown: EventId | undefined;
  /** Each tool run, by its `tool_run_started` event: the model call whose reply asked, and the tool's name. */
  const runs = new Map<EventId, { readonly call: EventId | undefined; readonly name: string }>();
  /** Each wait for permission, by its `permission_asked` event: the call whose reply asked, the tool's call and its name. */
  const asks = new Map<
    EventId,
    { readonly call: EventId | undefined; readonly item: EventId; readonly name: string }
  >();
  /** The reply that prints as it arrives, by its call. A reply whose events name no call has `undefined`. */
  let live: { readonly call: EventId | undefined } | undefined;
  /** What arrived while that reply was printing, in the order of the log. */
  let waiting: AgentEvent[] = [];

  /** The call an event is about, or `NONE` for a note that belongs to no reply. */
  function callOf(event: AgentEvent): EventId | undefined | typeof NONE {
    switch (event.kind) {
      case "reply":
      case "reply_completed":
      case "reply_failed":
      case "reply_cancelled":
      case "retry_scheduled":
      case "tool_run_started":
      case "tool_run_skipped":
      case "permission_asked":
      case "harness_message_sent":
        return event.parent;
      case "permission_answered":
        return event.parent === undefined ? NONE : (asks.get(event.parent)?.call ?? NONE);
      case "tool_run_finished":
      case "question_asked":
        return event.parent === undefined ? NONE : (runs.get(event.parent)?.call ?? NONE);
      case "round_limit_reached":
        return (event.parent === undefined ? undefined : callFor.get(event.parent)) ?? NONE;
      case "cancel_requested": {
        const call = event.parent === undefined ? undefined : callFor.get(event.parent);
        // A request to stop for a prompt not seen here is taken to be about the reply printing.
        return call ?? (live === undefined ? NONE : live.call);
      }
      default:
        return NONE;
    }
  }

  /** Prints the event now, or holds it until the reply printing has ended. */
  function route(event: AgentEvent): void {
    const call = callOf(event);
    if (live !== undefined && (call === NONE || call !== live.call)) {
      waiting.push(event);
      return;
    }
    if (call !== NONE) {
      heading(call);
      // The first piece of a reply that nothing held back makes it the one that prints.
      if (live === undefined && event.kind === "reply") live = { call };
    }
    print(event);
    if (
      event.kind === "reply_completed" ||
      event.kind === "reply_failed" ||
      event.kind === "reply_cancelled"
    ) {
      live = undefined;
      const held = waiting;
      waiting = [];
      for (const later of held) route(later);
    }
  }

  /** Names the conversation when the output turns to one other than the first. */
  function heading(call: EventId | undefined): void {
    const prompt = call === undefined ? undefined : promptOf.get(call);
    const conversation = (prompt === undefined ? undefined : conversationOf.get(prompt)) ?? first;
    if (conversation === lastShown) return;
    lastShown = conversation;
    if (conversation !== undefined && conversation !== first)
      notes(formatConversation(conversation));
  }

  const listener = (event: AgentEvent): void => {
    // What places later events is learned when an event arrives, not when it is printed.
    if (event.kind === "conversation_started" && first === undefined) first = event.id;
    if (event.kind === "prompt_submitted" && event.parent !== undefined) {
      conversationOf.set(event.id, event.parent);
    }
    if (event.kind === "model_call_started" && event.parent !== undefined) {
      callFor.set(event.parent, event.id);
      promptOf.set(event.id, event.parent);
    }
    if (event.kind === "tool_run_started")
      runs.set(event.id, { call: event.parent, name: event.name });
    if (event.kind === "permission_asked")
      asks.set(event.id, { call: event.parent, item: event.item, name: event.name });
    if (event.kind === "context_item_edited") {
      const before = textInForce(history, editsIn(edits, event.parent), event.item);
      if (before !== undefined) replaced.set(event.id, before.length);
    }
    history = applyHistoryEvent(history, event);
    edits = applyEditEvent(edits, event);
    totals = applyTotalsEvent(totals, event);
    if (event.kind.startsWith("wire_")) {
      print(event);
      return;
    }
    route(event);
  };
  if (given.past !== undefined) {
    muted = true;
    for (const event of given.past) listener(event);
    muted = false;
    // A reply the past left half printed was closed when its session was opened: start clean.
    live = undefined;
    waiting = [];
    print = createPrinter(options);
  }
  return listener;

  /** Prints one event of a reply or one note, as if it were the only reply there is. */
  function createPrinter({
    answer,
    notes,
    showWire,
  }: TerminalViewOptions): (event: AgentEvent) => void {
    const printWire = createWirePrinter(notes);
    let renderer = createStreamRenderer({ answer, notes });
    const held: StreamEvent[] = [];
    /** Whether a client asked for the reply to be stopped, and that has not been said yet. */
    let clientAskedToStop = false;
    /** The tool runs that have started and not ended: a stop during one is said at once, since no reply follows. */
    const running = new Set<EventId>();
    /** The calls that wait for permission, by their item: a stop during a wait is said at once too. */
    const asking = new Set<EventId>();
    /** The lists read again before a request (ADR-0044): one that answers is not a line, every round. */
    const rereads = new Set<EventId>();

    /**
     * Shows what was held back, closes the reply, and gets ready for the next
     * one. A client's request to stop is said here and not when it arrives,
     * which is in the middle of a line of the reply.
     */
    function endReply(): void {
      for (const event of held.splice(0)) renderer.render(event);
      renderer.end();
      renderer = createStreamRenderer({ answer, notes });
      if (clientAskedToStop) notes(formatCancelRequest());
      clientAskedToStop = false;
    }

    return (event) => {
      switch (event.kind) {
        case "wire_request_sent":
        case "wire_response_started":
        case "wire_response_chunk":
        case "wire_response_ended":
        case "wire_request_failed":
          if (showWire) printWire(event);
          return;
        case "conversation_started":
          // The first one is where every prompt goes that names none; a split, or another started from nothing, is news.
          if (event.from !== undefined) notes(formatSplit({ ...event, from: event.from }));
          else if (event.id !== first) notes(formatStarted(event));
          return;
        case "providers_available":
        case "tools_available":
        case "model_call_started":
        case "context_selected":
        case "context_sent":
          // The terminal shows a request as it was sent (`--wire`), not how it was put together.
          return;
        case "reply":
          if (showWire) held.push(event.event);
          else renderer.render(event.event);
          return;
        case "reply_completed":
          endReply();
          // A reply that asks for tools is followed by their runs, which say what happened.
          if (event.stop === "window") notes(formatWindowReached(event.stopReason));
          else if (event.stop !== "end" && event.stop !== "tool")
            notes(formatStopReason(event.stopReason));
          notes(formatUsage(event.usage));
          if (event.parent !== undefined) {
            const conversation = conversationOfCall(totals, event.parent);
            const so = conversation === undefined ? undefined : totalsOf(totals, conversation);
            // A conversation's first request is its own tokens line; from the second, the sum says more.
            if (conversation !== undefined && so !== undefined && so.requests > 1)
              notes(formatTotals(conversation, so, costsOf(totals, conversation)));
          }
          return;
        case "tool_run_started":
          // The call's own line was printed when it arrived; the run's line comes when it ends.
          running.add(event.id);
          return;
        case "tool_run_finished": {
          if (event.parent !== undefined) running.delete(event.parent);
          const name = event.parent === undefined ? undefined : runs.get(event.parent)?.name;
          notes(formatToolRun(name ?? "a tool", event.outcome));
          return;
        }
        case "tool_run_skipped":
          asking.delete(event.item);
          // A denied call's line is its answer's, printed when the answer came.
          if (event.reason === "stopped" || event.reason === "round_limit") {
            notes(formatToolSkipped(event.name, event.reason, event.rounds));
          }
          return;
        case "tool_run_output":
          // Only a run's result line is printed, as for every tool (the owner's choice); its output is in the log.
          return;
        case "permission_asked":
          asking.add(event.item);
          notes(formatPermissionAsked(event.name, event.preview));
          return;
        case "question_asked":
          notes(formatQuestionAsked(event.questions));
          return;
        case "permission_answered": {
          const ask = event.parent === undefined ? undefined : asks.get(event.parent);
          if (ask !== undefined && event.answer === "allow") asking.delete(ask.item);
          const name = ask?.name;
          notes(formatPermissionAnswered(name ?? "a tool", event));
          return;
        }
        case "round_limit_reached":
          notes(formatRoundLimit(event.rounds));
          return;
        case "harness_message_sent":
          notes(formatHarnessMessage(event.prompt, event.count));
          return;
        case "session_titled":
          notes(formatSessionTitled(event.title));
          return;
        case "prompt_suggested":
          notes(formatPromptSuggested(event.text));
          return;
        case "reply_failed":
          endReply();
          notes(formatFailure(event.error));
          return;
        case "retry_scheduled":
          notes(formatRetry(event));
          return;
        case "cancel_requested":
          // An interrupt was typed into this terminal; a client's request was not.
          if (event.source !== "client") return;
          if (running.size > 0 || asking.size > 0) notes(formatCancelRequest("run"));
          else clientAskedToStop = true;
          return;
        case "reply_cancelled":
          endReply();
          notes(formatCancelled());
          return;
        case "prompt_submitted":
          // A prompt from the command line is already on the user's screen.
          if (event.source === "client") {
            const elsewhere = event.parent !== undefined && event.parent !== first;
            notes(formatClientPrompt(event.text, elsewhere ? event.parent : undefined));
          }
          if (event.source === "agent") notes(formatSubagentTask(event.text, event.parent));
          return;
        case "subagent_waiting":
          notes(formatSubagentWaiting(event.running));
          return;
        case "context_item_removed":
        case "context_item_restored":
        case "context_item_edited":
        case "context_item_reverted": {
          const elsewhere = event.parent !== undefined && event.parent !== first;
          notes(
            formatContextEdit(event, elsewhere ? event.parent : undefined, replaced.get(event.id)),
          );
          return;
        }
        case "rule_added":
          notes(formatRuleAdded(event.rule));
          return;
        case "rules_available":
          // Rules decide calls without asking, so the terminal says they are there (the owner's choice).
          if (event.rules.length > 0) notes(formatRulesInForce(event.file, event.rules));
          return;
        case "server_started":
          notes(formatServerStarted(event.host, event.port));
          return;
        case "session_started":
          notes(
            formatSessionStarted(event.session, event.file, event.resumedAfter, event.lostLine),
          );
          return;
        case "session_closed":
          notes(formatSessionClosed(event.session, event.next));
          return;
        case "session_write_failed":
          notes(formatSessionWriteFailed(event.code, event.after));
          return;
        case "agent_set":
          notes(
            formatAgentSet(
              event.agent.name,
              event.agent.file,
              event.agent.description,
              event.agent.rules,
            ),
          );
          return;
        case "session_archived":
          notes(`[closed session ${event.session}: its file is kept in ${event.file}]\n`);
          return;
        case "session_unarchived":
          notes(`[reopened session ${event.session}, back in ${event.file}]\n`);
          return;
        case "session_deleted":
          notes(`[deleted session ${event.session} for good, ${event.file}]\n`);
          return;
        case "profiles_moved":
          notes(`[moved profiles from ${event.from} to ${event.to}]\n`);
          return;
        case "prompt_moved":
          notes(`[moved your prompt ${event.from} to ${event.to}]\n`);
          return;
        case "session_folder_set":
          notes(formatSessionFolderSet(event.session, event.folder));
          return;
        case "session_folder_gone":
          notes(formatSessionFolderGone(event.session, event.folder, event.problem));
          return;
        case "chat_opened":
          notes(`[chat ${event.session}: no folder, no tools, no rules]\n`);
          return;
        case "file_show_asked":
          notes(formatFileShowAsked(event.session, event.file));
          return;
        case "file_shown":
        case "file_not_shown":
          notes(
            formatFileShown(event.kind === "file_shown" ? event.selected : undefined, event.tries),
          );
          return;
        case "link_open_asked":
          notes(formatLinkOpenAsked(event.address));
          return;
        case "link_opened":
        case "link_not_opened":
          notes(formatLinkOpened(event.kind === "link_opened", event.tries));
          return;
        case "folder_open_asked":
          notes(formatFolderOpenAsked(event.folder));
          return;
        case "folder_opened":
        case "folder_not_opened":
          notes(formatFolderOpened(event.kind === "folder_opened", event.tries));
          return;
        case "summary_started":
          notes(
            `[summarizing the turns from item ${event.from} through item ${event.to}'s, by ${event.provider} · ${event.model}]\n`,
          );
          return;
        case "summary_proposed":
          notes(`[a summary of ${event.text.length} characters waits to be accepted]\n`);
          return;
        case "summary_failed":
          notes(`[the summary failed: ${event.error.message}]\n`);
          return;
        case "summary_accepted":
          notes(`[summary ${event.id} accepted: from the next request its turns are sent as it]\n`);
          return;
        case "summary_undone":
          notes(`[summary ${event.summary} undone: its turns are sent again]\n`);
          return;
        case "item_pinned":
          notes(`[item ${event.item} pinned: no summary may stand for it]\n`);
          return;
        case "item_unpinned":
          notes(`[item ${event.item} no longer pinned]\n`);
          return;
        case "rationing_set":
          notes(formatRationingSet(event.parent, event.on, event.provider, event.model));
          return;
        case "ration_started":
          return;
        case "relief_started":
          notes(formatReliefStarted(event));
          return;
        case "relief_applied":
          notes(formatReliefApplied(event.text));
          return;
        case "relief_failed":
          notes(formatReliefFailed(event));
          return;
        case "relief_edited":
          notes(`[relief ${event.relief}: its summary edited, ${event.text.length} characters]\n`);
          return;
        case "relief_undone":
          notes(`[relief ${event.relief} undone: what it stood for is sent again]\n`);
          return;
        case "ration_finished": {
          const result = history.messages
            .flatMap(({ blocks }) => blocks)
            .find((block) => block.id === event.item);
          const before = result?.type === "tool_result" ? result.text.length : undefined;
          notes(formatRationed(event.item, before, event.text, event.applied));
          return;
        }
        case "ration_failed":
          notes(
            `[rationing item ${event.item} failed, so it stays whole: ${event.error.message}]\n`,
          );
          return;
        case "cache_lifetime_set":
          notes(formatCacheLifetime(event.parent, event.lifetime));
          return;
        case "effort_set":
          notes(formatEffortSet(event.parent, event.effort));
          return;
        case "agent_renamed":
          notes(formatAgentRenamed(event.parent, event.name));
          return;
        case "agent_closed":
          notes(formatAgentClosed(event.parent, event.by !== undefined));
          return;
        case "session_renamed":
          notes(formatSessionRenamed(event.session, event.name, event.file));
          return;
        case "agent_saved":
          notes(formatAgentSaved(event.agent.name, event.agent.file));
          return;
        case "agent_deleted":
          notes(formatAgentDeleted(event.name, event.file));
          return;
        case "memory_saved":
          notes(formatMemorySaved(event.name, event.file));
          return;
        case "system_prompt_set":
          if (event.parts.length > 0) notes(formatSystemPrompt(event.parts));
          return;
        case "prompt_file_written":
          notes(formatPromptFileWritten(event.file));
          return;
        case "prompt_file_refused":
          notes(formatPromptFileRefused(event));
          return;
        case "prompt_saved":
          notes(formatPromptSaved(event.name, event.file));
          return;
        case "prompt_deleted":
          notes(formatPromptDeleted(event.name, event.file));
          return;
        case "settings_saved":
          notes(formatSettingsSaved(event.file, event.changed));
          return;
        case "call_target":
          // The decision that follows is the line; the main argument is for trying rules later.
          return;
        case "question_answered":
          // The answers are in the run's own line, its result.
          return;
        case "models_asked":
          // What came of it is the line; the request itself shows with `--wire`.
          if (event.why === "request") rereads.add(event.id);
          return;
        case "models_listed":
          if (event.parent !== undefined && rereads.delete(event.parent)) return;
          notes(formatModelsListed(event.provider, event.models.length));
          return;
        case "models_unlisted":
          notes(formatModelsUnlisted(event.provider, event.error.message));
          return;
        case "account_read_asked":
          // What came of it is the line; the request itself shows with `--wire`.
          return;
        case "account_read":
          notes(formatAccountRead(event.provider, event.month, event.spent, event.refreshedAt));
          return;
        case "account_not_read":
          notes(formatAccountNotRead(event.provider, event.error.message));
          return;
        case "server_request_refused":
          notes(formatRefusal(event));
          return;
        default:
          // A kind added to `AgentEvent` without a case here fails the typecheck.
          event satisfies never;
      }
    };
  }
}
