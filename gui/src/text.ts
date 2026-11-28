/**
 * Display text the panels share: pure functions from facts to strings.
 *
 * They are kept out of the components so they can be tested, and out of the
 * view models, which hold facts only.
 */

import type { AccountState } from "../../src/core/account.ts";
import type {
  AgentEvent,
  Answerer,
  FileRefusal,
  RefusedPart,
  ShowTry,
  ToolListing,
  UsageReport,
} from "../../src/core/agent-event.ts";
import type { CachePreview } from "../../src/core/cache.ts";
import type { ContextItem } from "../../src/core/context.ts";
import type { Message, ToolResultBlock } from "../../src/core/history.ts";
import type { PlanItem, PlanState } from "../../src/core/plan.ts";
import type { Question, QuestionAnswer } from "../../src/core/question.ts";
import { LIMIT_KINDS, type LimitKind, type LimitReached } from "../../src/core/rate-limits.ts";
import { CHARS_PER_TOKEN } from "../../src/core/relief.ts";
import type { AssistantBlock } from "../../src/core/reply.ts";
import type { Rule } from "../../src/core/rules.ts";
import type { OmissionReason } from "../../src/core/selection.ts";
import type { ListedSetting, SettingName, SettingSource } from "../../src/core/settings.ts";
import type { CallPricing, CostTotals, TokenTotals } from "../../src/core/totals.ts";
import type {
  Happened,
  TriedCall,
  Decision as TriedDecision,
  TriedSessions,
} from "../../src/core/try-rules.ts";
import type { WireHeaders, WireRequest } from "../../src/core/wire-observer.ts";
import type { ActivityStatus } from "./activity.ts";
import type { AgentStatus } from "./agent-status.ts";
import type { CallRow } from "./call-feed.ts";
import { type Decision, diffLines } from "./calls.ts";
import type {
  ContentsPart,
  Mark as EntryMark,
  Group,
  MessageEntry,
  ToolsText,
} from "./contents.ts";
import type { ReliefNote, Retry, ToolState } from "./conversation.ts";
import type { ConversationRow } from "./conversations.ts";
import type {
  ChainNode,
  Change,
  Cost,
  Desk,
  DeskItem,
  Fate,
  ItemKind,
  OfferedTool,
  Pile,
} from "./desk.ts";
import type { PiecesRow } from "./event-rows.ts";
import type { Exchange, ResponseStart } from "./exchanges.ts";
import type { Fill, Part, Rate } from "./fill.ts";
import type { Mark, Shown, Tally } from "./history.ts";
import { plainLines } from "./markdown.ts";
import type { ModelGroup, ModelOption } from "./model-choice.ts";
import type { PlanChange } from "./plan.ts";
import type { RuleRow, RulesView } from "./rules.ts";
import { folderName } from "./session-folder.ts";
import type { SessionTab } from "./session-tabs.ts";
import type { SubagentView, WorkLine } from "./subagents.ts";
import type { InputField, ToolUse } from "./tools.ts";
import { type LimitCard, PARTS as SPEND_PARTS, type Part as SpendPart } from "./usage.ts";

/** A request as it went out: request line, headers, a blank line, the body. */
export function requestText(request: WireRequest): string {
  const body = readableBody(request.body, headerOf(request.headers, "content-type"));
  return `${request.method} ${request.url}\n${headerLines(request.headers)}${body === "" ? "" : `\n${body}`}`;
}

/** A response as far as it has arrived: status, headers, a blank line, the body (or the part of it given). */
export function responseText(response: ResponseStart, text: string): string {
  const body = readableBody(text, headerOf(response.headers, "content-type"));
  return `${response.status}\n${headerLines(response.headers)}${body === "" ? "" : `\n${body}`}`;
}

/** How much of a response still arriving the Inspector draws: its end, in characters. */
export const ARRIVING_TAIL_CHARS = 65_536;

/**
 * The end of a text, at most `limit` characters, starting at a line's start
 * when one falls inside it, and how many characters were left out before it.
 */
export function tailOf(text: string, limit: number): { text: string; omitted: number } {
  if (text.length <= limit) return { text, omitted: 0 };
  const from = text.length - limit;
  const line = text.indexOf("\n", from);
  const start = line === -1 || line + 1 >= text.length ? from : line + 1;
  return { text: text.slice(start), omitted: start };
}

/** The note above a response of which only the end is drawn while it arrives. */
export function arrivingTailText(shown: number, total: number): string {
  return `While it arrives, only its last ${numberText(shown)} of ${numberText(total)} characters are drawn; the whole once it has ended.`;
}

/**
 * A body made easier to read without changing what it says. An event stream
 * is shown as it arrived; anything that parses as JSON is re-indented;
 * everything else is left alone. The terminal follows the same rule (ADR-0006).
 */
export function readableBody(body: string, contentType: string | undefined): string {
  if (contentType?.toLowerCase().startsWith("text/event-stream")) return body;
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

/** A header's value, whatever the capitals in its name. */
export function headerOf(headers: WireHeaders, name: string): string | undefined {
  const wanted = name.toLowerCase();
  return Object.entries(headers).find(([key]) => key.toLowerCase() === wanted)?.[1];
}

function headerLines(headers: WireHeaders): string {
  return Object.entries(headers)
    .map(([name, value]) => `${name}: ${value}\n`)
    .join("");
}

/** Where a request went, without the scheme: `api.example/v1/messages`. */
export function addressOf(url: string): string {
  try {
    const { host, pathname, search } = new URL(url);
    return `${host}${pathname}${search}`;
  } catch {
    return url;
  }
}

/** How long an exchange took, or has taken so far when `now` is given for an open one. */
export function elapsedOf(exchange: Exchange, now?: number): string {
  const until = exchange.end.status === "open" ? now : exchange.end.time;
  if (until === undefined) return "";
  return durationText(until - exchange.sentAt);
}

/** A length of time, in milliseconds below a second and in tenths of seconds above. */
export function durationText(milliseconds: number): string {
  const at = Math.max(0, milliseconds);
  return at < 1000 ? `${at} ms` : `${(at / 1000).toFixed(1)} s`;
}

/** A count of characters, short enough for a column. */
export function sizeText(characters: number): string {
  return characters < 1000 ? `${characters} ch` : `${(characters / 1000).toFixed(1)}k ch`;
}

/** The time of day an event was recorded, in the reader's own time zone. */
export function clock(time: number): string {
  const thousandths = String(new Date(time).getMilliseconds()).padStart(3, "0");
  return `${secondsClock(time)}.${thousandths}`;
}

/** The time of day to the second, in the reader's own time zone. */
export function secondsClock(time: number): string {
  const at = new Date(time);
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;
}

/** How many tools the run offers, and how much they add to every request. */
export function toolsSummaryText(count: number, characters: number): string {
  if (count === 0) return "No tools are offered in this run.";
  return `${countOf(count, "tool")}, offered with every request · ${countOf(characters, "character")}`;
}

/**
 * Whether a tool's call is asked about before it runs, as the Tools panel
 * marks it, with a line on why. A call that only reads runs without asking,
 * and so do two that change something: the memory tool, which writes its own
 * agent's memory alone (ADR-0030, decision 8), and `delegate`, whose subagent
 * asks before each change of its own (ADR-0039, decision 3).
 */
export function toolAccessText(tool: Pick<ToolListing, "readOnly" | "memory" | "delegates">): {
  readonly label: string;
  readonly asks: boolean;
  readonly why: string;
} {
  if (tool.delegates === true) {
    return {
      label: "starts an agent",
      asks: false,
      why: "Runs without asking. The subagent it starts works under its boss's profile rules, which its own profile can only narrow; it asks you about any other write or command.",
    };
  }
  if (tool.memory === true) {
    return {
      label: "its memory only",
      asks: false,
      why: "Runs without asking: it writes only to its own agent's memory.",
    };
  }
  if (tool.readOnly) {
    return { label: "read-only", asks: false, why: "Only reads, so it runs without asking." };
  }
  return {
    label: "asks first",
    asks: true,
    why: "Asks you before it runs, unless an allow rule covers the call.",
  };
}

/** What a field of a tool's input takes, in words: its kind, its limits, whether it is needed. */
export function fieldKindText(field: InputField): string {
  const { minimum, maximum } = field;
  const limits =
    minimum !== undefined && maximum !== undefined
      ? `${minimum} to ${maximum}`
      : minimum !== undefined
        ? `at least ${minimum}`
        : maximum !== undefined
          ? `at most ${maximum}`
          : undefined;
  return [kindOfField(field), limits, field.required ? "required" : "optional"]
    .filter((part) => part !== undefined)
    .join(" · ");
}

function kindOfField({ type, words, items }: InputField): string {
  if (words !== undefined) return `one of ${words.map((word) => JSON.stringify(word)).join(", ")}`;
  if (type === "array")
    return items === undefined ? "list" : `list of ${FIELD_KINDS[items] ?? items}`;
  return FIELD_KINDS[type] ?? type;
}

/** JSON Schema's words for a kind of value, in plain words. A kind not here is shown as JSON Schema names it. */
const FIELD_KINDS: Readonly<Record<string, string>> = {
  string: "text",
  integer: "whole number",
  number: "number",
  boolean: "true or false",
  object: "object",
};

/** How a tool was used in the session in front: its calls, and how they ended (ADR-0035). */
export function toolUseText(use: ToolUse | undefined): string {
  if (use === undefined || use.calls === 0) return "Not called in this session yet.";
  const parts = [
    countOf(use.calls, "call"),
    ...(use.running > 0 ? [`${use.running} running`] : []),
    ...(["done", "failed", "cancelled", "not_run", "denied"] as const)
      .filter((ended) => use.ended[ended] > 0)
      .map((ended) => `${use.ended[ended]} ${TOOL_STATES[ended]}`),
  ];
  return parts.join(" · ");
}

/** What became of a call, in a word or two, for its card. */
export function toolStateText(state: ToolState["state"]): string {
  return TOOL_STATES[state];
}

const TOOL_STATES: Record<ToolState["state"], string> = {
  running: "running…",
  done: "done",
  failed: "failed",
  cancelled: "stopped",
  not_run: "not run",
  denied: "denied",
};

/** An event's kind, and for a step of a reply the kind of step. */
export function labelOf(event: AgentEvent): string {
  return event.kind === "reply" ? `reply · ${event.event.type}` : event.kind;
}

/** What an item is, in a few words: `user text`, `assistant thinking · signed`, `user other (image)`. */
export function itemLabel(item: ContextItem): string {
  const marks = `${item.signed ? " · signed" : ""}${item.failed ? " · failed" : ""}`;
  return `${item.role === "" ? "" : `${item.role} `}${kindWords(item)}${marks}`;
}

/** An item's kind in words: a tool and a call by their name, and no code name such as `tool_call`. */
function kindWords({ kind, name, providerKind }: ContextItem): string {
  switch (kind) {
    case "tool":
      return `tool (${name ?? "?"})`;
    case "tool_call":
      return `tool call (${name ?? "?"})`;
    case "tool_result":
      return "tool result";
    case "other":
      return providerKind === undefined ? "other" : `other (${providerKind})`;
    default:
      return kind;
  }
}

/** The first line of a text that has anything on it, for a row that shows one line. */
export function firstLine(text: string): string {
  return (
    text
      .split("\n")
      .find((line) => line.trim() !== "")
      ?.trim() ?? ""
  );
}

/** A count with its noun: `1 item`, `2 items`. */
export function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Try in the Rules panel (ADR-0027, decision 4). */
export const TRY_HEADING = "Try other rules against this folder's saved calls";
export const TRY_NOTE = "Nothing is saved; the file changes only when you paste this text into it.";

/** What became of a saved call, in words. */
export function happenedText(happened: Happened): string {
  switch (happened.kind) {
    case "ran":
      return "ran (it only reads)";
    case "rule":
      return `${happened.effect === "allow" ? "allowed" : "denied"} by ${happened.rule}`;
    case "you":
      return `you ${happened.answer === "allow" ? "allowed" : "denied"} it${happened.always ? " for the run" : ""}`;
    case "nobody":
      return "denied with nobody to ask";
    case "not_decided":
      return "never decided";
  }
}

/** What the proposed rules would do with a saved call, in words. */
export function wouldText(now: TriedDecision): string {
  switch (now.kind) {
    case "runs":
      return "would run";
    case "rule":
      return `would be ${now.effect === "allow" ? "allowed" : "denied"} by ${now.rule}`;
    case "asks":
      return "would ask";
  }
}

/** A saved call as Try names it: its tool and its main argument, and where that argument came from. */
export function triedCallText({ name, target, fromInput }: TriedCall): string {
  const argument =
    target === undefined ? "" : ` ${"path" in target ? target.path : target.command}`;
  return `${name}${argument}${fromInput ? " (read from its input)" : ""}`;
}

/** The line over Try's answer: how many calls in how many sessions, and how many would come out otherwise. */
export function triedText({ sessions, calls, differ, unreadable }: TriedSessions): string {
  const tried = `${countOf(calls, "call")} in ${countOf(sessions.length, "session")}`;
  const files = unreadable === 0 ? "" : ` · ${countOf(unreadable, "file")} could not be read`;
  return `${tried} · ${differ} would come out otherwise${files}`;
}

/**
 * Refresh (↻) beside the model list, the button that asks every provider again
 * for its models (ADR-0029), named for those who cannot see the arrow.
 */
export const REFRESH_MODELS_LABEL = "Refresh the model lists";

/** A model in the picker: its name and id, and what sets it apart. */
export function modelOptionText(option: ModelOption): string {
  const { model, name, setUp, noReasoning } = option;
  const notes = [
    ...(name === undefined ? [] : [model]),
    ...(setUp ? ["default"] : []),
    ...(noReasoning ? ["no reasoning asked for"] : []),
  ];
  return [name ?? model, ...notes].join(" · ");
}

/** What is known of each provider's list, on one line: how many models, or that it is being asked. */
export function listsText(groups: readonly ModelGroup[]): string {
  return groups
    .map(({ provider, listed, asking }) =>
      asking
        ? `${provider} asking…`
        : listed === undefined
          ? `${provider} no list`
          : `${provider} ${countOf(listed, "model")}`,
    )
    .join(" · ");
}

/** Why a conversation takes no prompt: its provider is not set up in this run (ADR-0027). */
export function notSetUpText(answerer: Answerer): string {
  return `Answered by ${answererText(answerer)}, which this run has not set up. Split it to go on with another model.`;
}

/** Why a provider offers only its model set up. */
export function unlistedText(provider: string, problem: string): string {
  return `${provider} gave no list (${problem}): only its default model is offered.`;
}

/** The tab that starts a new session, and the line under it (ADR-0028). */
export const NEW_SESSION_TEXT = "New session";
export const NEW_CHAT_TEXT = "New chat";

/** The switch in the bar between chats and coding sessions (ADR-0054). */
export const SIDE_SWITCH_LABEL = "Chats or coding sessions";
export const CHAT_SIDE_TEXT = "Chat";
export const CODE_SIDE_TEXT = "Code";
export const NEW_SESSION_NOTE = "not saved until it starts";

type SavedTab = Extract<SessionTab, { kind: "saved" }>;

/** A saved session's name on its tab: the name the user gave it, its first prompt, or what else names it. */
export function tabTitle(tab: SavedTab): string {
  if (tab.name !== undefined) return tab.name;
  if (tab.title !== "") return tab.title;
  return tab.unreadable ? tab.session : "No prompt yet";
}

/** The line under a saved session's tab: when it started and what it holds. */
export function tabNote(tab: SavedTab, now: number): string {
  if (tab.unreadable) return "its file can't be read";
  return `${folderPart(tab.folder)}${startedText(tab.started, now)} · ${countOf(tab.conversations, "agent")}`;
}

/** The New session tab's small line: the folder it will work in, when it is the one open. */
export function newSessionNote(folder: string | undefined): string {
  return `${folderPart(folder)}${NEW_SESSION_NOTE}`;
}

/** A tab's folder, by its name, before the rest of its small line (ADR-0034). */
function folderPart(folder: string | undefined): string {
  return folder === undefined ? "" : `${folderName(folder)} · `;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** When something started, in the reader's own time zone: the time alone if today, else the day before it. */
export function startedText(time: number, now: number): string {
  const at = new Date(time);
  const today = new Date(now);
  const two = (value: number): string => String(value).padStart(2, "0");
  const hours = `${two(at.getHours())}:${two(at.getMinutes())}`;
  if (at.toDateString() === today.toDateString()) return `today ${hours}`;
  const year = at.getFullYear() === today.getFullYear() ? "" : ` ${at.getFullYear()}`;
  return `${at.getDate()} ${MONTHS[at.getMonth()]}${year} ${hours}`;
}

/**
 * An agent's name in the Session panel and in Calls: the name the user gave
 * it, or else the profile it started from, or else its first prompt's
 * opening line, or that it has had none.
 */
export function agentNameText({
  title,
  agent,
  prompt,
}: {
  readonly title?: string | undefined;
  readonly agent?: string | undefined;
  readonly prompt?: string | undefined;
}): string {
  if (title !== undefined) return title;
  if (agent !== undefined) return agent;
  const line = prompt === undefined ? "" : firstLine(prompt);
  return line === "" ? "New agent" : line;
}

/** How the log names an agent: by the id of the event that started it. */
export function agentIdText(id: number): string {
  return `Agent ${id}`;
}

/** How the Usage panel marks an agent the user closed, after its number, and in its row's hover text (ADR-0057). */
export const CLOSED_MARK_TEXT = "closed";

/** An agent's name in its Usage row's hover text, saying when the user closed it. */
export function usageNameText(name: string, closed: boolean): string {
  return closed ? `${name} (${CLOSED_MARK_TEXT})` : name;
}

/** Where a split began: after which item, and of which agent when that one is not listed above it. */
export function splitText({ from, depth }: ConversationRow): string | undefined {
  if (from === undefined) return undefined;
  const of = depth === 0 ? ` of ${agentIdText(from.conversation)}` : "";
  return `split after item ${from.after}${of}`;
}

/** The grey line under an agent's status: where it split, and its model; empty when neither is known. */
export function agentFactsText(row: ConversationRow): string {
  const split = splitText(row);
  return [
    ...(split === undefined ? [] : [split]),
    ...(row.answerer === undefined ? [] : [row.answerer.model]),
  ].join(" · ");
}

/** What that line holds when the pointer rests on it: who answers, the profile, its prompts, and the whole count. */
export function agentFactsTitle(row: ConversationRow, totals: TokenTotals): string {
  return [
    ...(row.answerer === undefined ? [] : [answererText(row.answerer)]),
    ...(row.agent === undefined ? [] : [`profile ${row.agent}`]),
    countOf(row.prompts, "prompt"),
    totalsText(totals),
  ].join("\n");
}

/** Who answers a conversation: the provider, as its adapter names itself, and the model. */
export function answererText({ provider, model }: Answerer): string {
  return `${provider} · ${model}`;
}

/** The line that heads a piece of reasoning in the conversation, and stays when it is folded away. */
export function reasoningLabel(text: string, writing: boolean): string {
  if (writing) return "Reasoning…";
  return text === ""
    ? "Reasoning · none shown"
    : `Reasoning · ${countOf(text.length, "character")}`;
}

/** Where the part of a split's own begins, in the conversation it shows. */
export function takenOverText(from: { conversation: number; after: number }): string {
  return `Taken over from agent ${from.conversation}, up to item ${from.after}. What follows was said here.`;
}

/**
 * What the provider counted of a request, with what it read from and wrote to
 * its cache when it said. `undefined` when it counted no input tokens.
 */
export function inputTokensText(usage: UsageReport): string | undefined {
  const { inputTokens, cacheReadTokens, cacheWriteTokens } = usage;
  if (inputTokens === undefined) return undefined;
  const cache = [
    ...(cacheReadTokens === undefined ? [] : [`${cacheReadTokens} read from its cache`]),
    ...(cacheWriteTokens === undefined ? [] : [`${cacheWriteTokens} written to its cache`]),
  ];
  return `${countOf(inputTokens, "input token")}${cache.length === 0 ? "" : ` (${cache.join(", ")})`}`;
}

/** What a block of the history is, in the words `itemLabel` uses for an item of a request. */
export function blockLabel(role: string, block: AssistantBlock | ToolResultBlock): string {
  if (block.type === "unrecognized") return `${role} other (${block.providerType})`;
  if (block.type === "tool_call") return `${role} tool call (${block.name})`;
  if (block.type === "tool_result") {
    return `${role} result (${block.name})${block.failed ? " · failed" : ""}`;
  }
  const signed = block.type === "thinking" && block.providerMetadata !== undefined;
  return `${role} ${block.type}${signed ? " · signed" : ""}`;
}

/**
 * A block's content as text. A block the harness does not model is shown as
 * the JSON that arrived, a tool call as its input as it arrived, and a result
 * as the text the model reads.
 */
export function blockText(block: AssistantBlock | ToolResultBlock): string {
  if (block.type === "unrecognized") return JSON.stringify(block.raw, null, 2);
  return block.type === "tool_call" ? block.input : block.text;
}

/** What a tile on the desk shows: a call with the name of its tool, anything else as `blockText`. */
export function tileText(block: AssistantBlock | ToolResultBlock): string {
  return block.type === "tool_call" ? `${block.name} ${block.input}` : blockText(block);
}

/** The line under a round whose reply the harness answered with a prompt file of the user's (ADR-0043). */
export function harnessSentText(prompt: string): string {
  return `It reached its output limit · the harness sent ${prompt}.md`;
}

/** The line a relief is folded to under its round (ADR-0044): what set it off, and what came of it. */
export function reliefNoteText({ reason, shape, prompt, state, why, error }: ReliefNote): string {
  const what = shape === "start" ? "the earlier turns" : "the turn so far";
  if (state === "writing") return `Summarizing ${what}…`;
  const lead =
    reason === "ceiling"
      ? "The context neared its window"
      : "The request was refused as longer than the window";
  if (state === "applied") return `${lead} · the harness summarized ${what} with ${prompt}.md`;
  return `${lead} · relief gave no summary: ${reliefWhyText(why, error)}`;
}

/** Why relief put no summary in place. */
export function reliefWhyText(why: ReliefNote["why"], error?: string): string {
  switch (why) {
    case "empty":
      return "its answer held no text";
    case "asked_for_tools":
      return "its answer asked for a tool";
    case "not_shorter":
      return "it was no shorter than what it would replace";
    default:
      return `the call failed${error === undefined ? "" : `: ${error}`}`;
  }
}

/** What an opened relief note says above the summary: what was reckoned against what. */
export function reliefFactsText({
  reason,
  shape,
  held,
  window,
  ceiling,
  state,
  text,
}: ReliefNote): string {
  const reckoned =
    reason === "ceiling"
      ? `About ${numberText(held)} of the window's ${numberText(window)} tokens, past its ceiling of ${numberText(ceiling)}.`
      : `The window holds ${numberText(window)} tokens; the harness reckoned about ${numberText(held)}.`;
  return state === "applied" && text !== undefined
    ? `${reckoned} The summary, ${numberText(text.length)} characters, now stands in for everything ${shape === "start" ? "before your new prompt" : "before this round but your prompt"}:`
    : reckoned;
}

/** What a round says in place of its stop when the reply was cut at the end of the model's window (ADR-0044). */
export const WINDOW_REACHED_TEXT = "It reached the model's window";

/** What a failure says first when the request was refused as longer than the model's window (ADR-0044). */
export const WINDOW_REFUSED_TEXT = "Longer than the model's window";

/** A message in one line: who it is from, and for a reply what became of it. */
export function messageLine(message: Message): string {
  if (message.role === "user") {
    if (message.source === "harness") return `Message · from the harness, ${message.prompt}.md`;
    return `Prompt · from ${message.source === "client" ? "a client" : "the command line"}`;
  }
  if (message.role === "tool") return `Tool results · for model call ${message.call}`;
  const { outcome } = message;
  if (outcome.status === "arriving") return "Reply · arriving";
  if (outcome.status === "completed") return `Reply · completed, ${outcome.stopReason}`;
  if (outcome.status === "cancelled") return "Reply · cancelled";
  return `Reply · failed: ${outcome.error.name}, ${outcome.error.message}`;
}

const REASONS: Record<OmissionReason, string> = {
  failed: "the reply failed",
  cancelled: "the reply was cancelled",
  arriving: "the reply was still arriving",
  removed: "removed by you",
  unbound: "its reasoning no longer fits what is sent",
  unmodelled: "a kind the harness does not model",
  unanswered: "a tool call whose result is not sent",
  unasked: "a tool result whose call is not sent",
  unsigned: "no provider data to send back with it",
  not_sent_back: "never sent back to this provider",
  other_model: "written by another model",
  tools_changed: "written when other tools were offered",
  system_changed: "written under another system prompt",
  summarized: "sent as a summary of its turns",
  empty: "nothing left of it to send",
};

/** What a request did with one thing in the history. */
export function markText(mark: Mark): string {
  switch (mark.status) {
    case "sent":
      return mark.version === undefined ? "sent" : "sent, edited";
    case "omitted":
      return `left out: ${REASONS[mark.reason]}`;
    case "newer":
      return "newer than the request";
    case "unrecorded":
      return "not in the record";
  }
}

/** Which request the marks of the history panel are read from. */
export function marksLine(shown: Shown): string {
  const { choice, request, position, total } = shown;
  if (request === undefined) {
    return choice === undefined
      ? "no request has been built yet"
      : `marks for the choice in event ${choice.id}, which no request has carried`;
  }
  const place = position === 0 ? "" : `, ${position} of ${total}`;
  return choice === undefined
    ? `the log holds no choice for request ${request}`
    : `marks for request ${request}${place}`;
}

/** The marks of the whole history, counted. */
export function tallyText(tally: Tally): string {
  const { items, sent, omitted, newer } = tally;
  return `${sent} of ${countOf(items, "item")} sent, ${omitted} left out, ${newer} newer than the request.`;
}

const ACTIVITY: Record<ActivityStatus, string> = {
  idle: "Idle",
  working: "Working",
  retrying: "Retrying",
  stopping: "Stopping",
  waiting: "Waiting for you",
};

/** A call that waits for the user, on its card. */
export const WAITING_TEXT = "waiting for you";

/** A call whose input the model is still writing, on its card. */
export const WRITING_TEXT = "writing…";

/** A call's result, folded on its card when it is longer than a few lines. */
export function resultText(lines: number): string {
  return `Result · ${numberText(lines)} lines`;
}

/** What a reasoning block says when the provider sent none of its text. */
export const NO_REASONING_TEXT = "The provider returned no summary of the reasoning.";

/** A task's box in a reply's list (ADR-0045), ticked or not. */
export const TASK_MARKS: Readonly<Record<"done" | "open", string>> = { done: "☑", open: "☐" };

/** A picture in a reply (ADR-0045), which is never fetched: its words, then its address beside it. */
export function pictureText(words: string): string {
  return words === "" ? "Picture" : `Picture: ${words}`;
}

/** A code block's button in a reply (ADR-0045, increment 2), and what it says for two seconds after. */
export const COPY_CODE_TEXT = "Copy";
export const CODE_COPIED_TEXT = "Copied";
export const COPY_REFUSED_TEXT = "Not allowed: select the text instead";

/** What hovering over a link in a reply says: where a click sends it (ADR-0045, increment 2). */
export function openLinkTitle(address: string): string {
  return `Opens in your browser: ${address}`;
}

/** What hovering over the Session panel's folder says: where a click sends it (ADR-0033, decision 5). */
export function openFolderTitle(folder: string): string {
  return `Opens in your file manager: ${folder}`;
}

/** What the page says under the folder when nothing could open it, with what each program said. */
export function folderNotOpenedText(tries: readonly ShowTry[]): string {
  const said = tries
    .map(({ program, exit, problem }) => `${program}: ${problem ?? `exited with ${exit}`}`)
    .join("; ");
  return `The folder couldn't be opened${said === "" ? "" : ` (${said})`}.`;
}

/** What the page says under a reply when nothing could open its link, with what each program said. */
export function linkNotOpenedText(tries: readonly ShowTry[]): string {
  const said = tries
    .map(({ program, exit, problem }) => `${program}: ${problem ?? `exited with ${exit}`}`)
    .join("; ");
  return `The link couldn't be opened${said === "" ? "" : ` (${said})`}.`;
}

/** Each item's mark in a plan (ADR-0043): text, coloured by the page's tokens. */
export const PLAN_MARKS: Readonly<Record<PlanState | "removed", string>> = {
  pending: "○",
  in_progress: "▸",
  done: "✓",
  dropped: "−",
  removed: "×",
};

/** How far a plan has come, on its card and its strip: `1 of 5 done`, or `cleared` when it is empty. */
export function planCountText(items: readonly PlanItem[]): string {
  if (items.length === 0) return "cleared";
  return `${items.filter(({ state }) => state === "done").length} of ${items.length} done`;
}

/** The plan's line above the prompt box. */
export function planHeadText(items: readonly PlanItem[]): string {
  return `Plan · ${planCountText(items)}`;
}

/** What a call did to an item of the plan before it, beside the item on the call's card. */
export function planChangeText({ state, added }: PlanChange): string {
  if (added) return "added";
  switch (state) {
    case "removed":
      return "removed";
    case "in_progress":
      return "started";
    case "done":
      return "done";
    case "dropped":
      return "dropped";
    case "pending":
      return "back to pending";
  }
}

/** On a plan's card, when the call sent the plan unchanged. */
export const PLAN_SAME_TEXT = "No change to the plan.";

/** What a question's call is about, on its card: its first question, and how many follow (ADR-0038). */
export function questionsWhatText(questions: readonly Question[]): string {
  const [first] = questions;
  const more = questions.length - 1;
  return `${first?.question ?? ""}${more > 0 ? ` +${more}` : ""}`;
}

/** A subagent, on its boss's `delegate` card (ADR-0039). */
export function subagentIdText(id: number): string {
  return `Subagent ${id}`;
}

/** What a subagent runs as, and what it is doing, after its id on the card. */
export function subagentFactsText({ profile, model, status }: SubagentView): string {
  return [profile, model, agentStatusText(status)].filter((part) => part !== undefined).join(" · ");
}

export const OPEN_TEXT = "Open";

/** In Open's place on a `delegate` card, for a subagent the user closed. */
export const CLOSED_TEXT = "Closed";

/** The fold on a `delegate` card that holds the subagent's work. */
export const WORK_TEXT = "Its work";

export const NO_WORK_TEXT = "Nothing yet.";

/** One line of a subagent's work: what it wrote, on one line, or a call with its path or command and its state. */
export function workLineText(line: WorkLine): string {
  // A subagent's text read for its words, without the marks of its Markdown (ADR-0045).
  if (line.kind === "text") return plainLines(line.text).join(" ").replace(/\s+/g, " ");
  const what = line.what === undefined ? "" : ` ${line.what}`;
  const state = line.state === undefined ? "not run yet" : toolStateText(line.state);
  return `${line.name}${what} · ${state}`;
}

/** At the top of a subagent's own view: the agent that started it. */
export function subagentOfText(boss: number, name: string): string {
  return `Subagent of ${agentIdText(boss)} · ${name}`;
}

export const OPEN_BOSS_TEXT = "Open its boss";

/** How a prompt its boss gave a subagent is labelled, where the user's is "You". */
export function bossLabelText(boss: number): string {
  return `${agentIdText(boss)}, its boss`;
}

/** On a card whose questions wait: where they are answered. */
export const ANSWER_BELOW_TEXT = "Answer in the box below the conversation.";

/** Above the prompt box, which question is shown. */
export function questionCountText(at: number, count: number): string {
  return `Question ${at + 1} of ${count}`;
}

/** After the last question: what will be sent. */
export const YOUR_ANSWERS_TEXT = "Your answers";

/** Beside a question that takes more than one pick. */
export const SEVERAL_TEXT = "pick any";

/** The field for an answer in the user's own words. */
export const OWN_WORDS_TEXT = "Or in your own words";

export const SEND_ANSWERS_TEXT = "Send answers";

/** An answer on one line: the labels picked, then the user's own words, quoted. */
export function answerText(answer: QuestionAnswer | undefined): string {
  const said = answer?.text === undefined ? [] : [`“${answer.text}”`];
  const chosen = answer?.chosen ?? [];
  return [...(chosen.length === 0 ? [] : [chosen.join(", ")]), ...said].join(" · ");
}

/** In the bar once the session's file could not be written: the run goes on in memory. */
export const UNSAVED_TEXT = "Session not saved";

/** The field beside Allow once and Deny. */
export const DENY_WORDS_PLACEHOLDER = "Words for the model, if you deny (optional)";

/** Under the answers of a call matched by its path: what Always allow would let it do, and for how long. */
export function alwaysFileText(tool: string, path: string): string {
  return `Always allow: ${tool} on ${path} without asking, until the program stops.`;
}

/** The field for the words Always allow takes for a command, which start as the whole command. */
export const ALWAYS_WORDS_LABEL = "The words the rule allows";

/** Under that field. */
export const ALWAYS_WORDS_HINT =
  "Always allow: every command that begins with these words, until the program stops. Fewer words allow more.";

/**
 * The tag under a call's head that names who decided it, when it was not
 * only you: a rule and where it came from, or the rule your Always allow
 * made. Nothing for an answer you gave once, or for nobody's.
 */
export function decisionText(
  decision: Decision | undefined,
  made: string | undefined,
): string | undefined {
  if (made !== undefined) return `you allowed it always · rule ${made} made for this run`;
  if (decision?.by !== "rule" || decision.rule === undefined) return undefined;
  // A rule of neither, a profile's (ADR-0046), is named alone until the page knows profiles' rules.
  const from =
    decision.from === "run"
      ? " · made this run"
      : decision.from === "file"
        ? " · from the rules file"
        : "";
  return `rule ${decision.rule}${from}`;
}

/** The Rules panel's first line: how many rules, and where they came from. */
export function rulesSummaryText(view: RulesView): string {
  const file = view.file ?? ".transparentty/rules.json";
  const count = (source: RuleRow["from"]) => view.rows.filter(({ from }) => from === source).length;
  if (view.rows.length === 0) {
    return view.found
      ? `${file} holds no rules, and none was made this run: every call that changes something asks.`
      : `There is no ${file}, and no rule was made this run: every call that changes something asks.`;
  }
  const profiles = count("profile");
  const fromProfiles = profiles === 0 ? "" : ` · ${profiles} from profiles`;
  return `${countOf(view.rows.length, "rule")} · ${count("file")} from ${file} · ${count("run")} made this run${fromProfiles}`;
}

/** Where a rule in the Rules panel came from. */
export function ruleFromText(from: RuleRow["from"]): string {
  return { file: "file", run: "this run", profile: "profile" }[from];
}

/** What a rule matches, in words: its tool, or the tools its argument fits, and the argument. */
export function ruleMatchText({ tool, path, command }: Rule): string {
  const who = tool ?? (command === undefined ? "any file tool" : "run_command");
  if (path !== undefined) return `${who} · ${path}`;
  return command === undefined ? who : `${who} · ${JSON.stringify(command)}`;
}

/** How many calls a rule decided in the session in front (ADR-0035). */
export function decidedText(count: number): string {
  return count === 0 ? "none in this session yet" : `${countOf(count, "call")} in this session`;
}

/** Above the file's text with this run's rules added. */
export const KEEP_RULES_TEXT =
  "To keep this run's rules, paste this over the rules file and start the program again.";

/** A change folded under a call's result: "The change · +2 −1". */
export function changeText(diff: string): string {
  return `The change · ${changeCountText(diff)}`;
}

/** How many lines a diff adds and removes, read as its drawing reads them. */
export function changeCountText(diff: string): string {
  let added = 0;
  let removed = 0;
  for (const { kind } of diffLines(diff)) {
    if (kind === "add") added += 1;
    if (kind === "del") removed += 1;
  }
  return `+${added} −${removed}`;
}

/** An agent's line in the Session panel: what it is doing now, or how its last reply ended. */
export function agentStatusText(status: AgentStatus): string {
  switch (status.kind) {
    case "waiting":
      return `waits for you · ${status.call.name} ${status.call.what}${besideText(status.more)}`;
    case "stopping":
      return "stopping…";
    case "retrying":
      return "waiting to try again";
    case "running":
      return `running ${status.call.name} · ${status.call.what}${besideText(status.more)}`;
    case "delegating":
      return `waits for ${status.subagents} ${status.subagents === 1 ? "subagent" : "subagents"}`;
    case "writing":
      return WRITING[status.block].replace("{tool}", status.tool ?? "a tool");
    case "rationing":
      return "rationing a result";
    case "summarizing":
      return "writing a summary";
    case "idle":
      return lastReplyText(status.last);
  }
}

const WRITING: Record<Extract<AgentStatus, { kind: "writing" }>["block"], string> = {
  none: "waiting for the first word",
  reasoning: "reasoning…",
  text: "writing a reply…",
  call: "asking for {tool}…",
};

/** How many other calls wait or run beside the one named. */
function besideText(more: number): string {
  return more === 0 ? "" : ` +${more}`;
}

function lastReplyText(last: Extract<AgentStatus, { kind: "idle" }>["last"]): string {
  if (last === undefined) return "no prompt yet";
  if (last.outcome === "cancelled") return "stopped";
  if (last.outcome === "failed")
    return `the reply failed: ${last.error.errorType ?? last.error.message}`;
  // The words of the reply's first line, without the marks of its Markdown (ADR-0045).
  const [line] = plainLines(last.text);
  if (line !== undefined) return line;
  return last.asked ? "ended after asking for tools" : "replied with no text";
}

export const SHARED_LABEL = "Shared by the sessions of a folder";
export const CLOSE_SHEET_LABEL = "Close";
export const SHEET_WIDTH_LABEL = "The sheet's width";

/** A sheet's heading: the panel, and the folder whose it is, the folder of the session in front. */
export function sheetTitleText(title: string, folder: string | undefined): string {
  return folder === undefined ? title : `${title} · ${folder}`;
}

export const CALLS_LABEL = "Calls";
export const NO_CALLS_TEXT = "No agent in this session has called a tool yet.";
export const CALL_COLUMNS = ["When", "Agent", "Tool", "What", "Decided by", "Ended"] as const;
export const SHOW_CALL_TEXT = "Show this call in the Agent panel";

/** The Usage panel (ADR-0056): what the session and each agent cost, at list prices. */
export const USAGE_LABEL = "Usage";
export const SESSION_HEADING = "This session";
export const SPEND_COLUMNS = ["Agent", "Model", "Cost", "Where it went", "Last call"] as const;
export const SESSION_ROW_TEXT = "This session";
export const CHOOSE_AGENT_TEXT = "Choose this agent";
export const SPENT_LABEL = "Spent";
export const CACHE_SAVED_LABEL = "The cache saved";
export const OWN_WORK_LABEL = "Harness's own work";
export const OWN_WORK_NOTE = "rationing, summaries, relief";
/** What each part of the bar is, as the legend says it. */
export const PART_TEXT: Readonly<Record<SpendPart, string>> = {
  input: "input",
  cacheWrite: "cache write",
  cacheRead: "cache read",
  output: "output and thinking",
};
/** Before a narrow row's last call, where the table's head is not shown. */
export const LAST_CALL_PREFIX = "last ";

/** The line beside the session's heading: the day the prices were read. */
export function estimateText(asOf: readonly string[]): string {
  return asOf.length === 0 ? "no prices known" : `estimate at list prices of ${asOf.join(" and ")}`;
}

/** What that line says when the pointer rests on it. */
export function estimateTitle(asOf: readonly string[]): string {
  const how =
    "Worked out by the harness from each call's token counts and its provider's list prices, for the model that answered.";
  const read =
    asOf.length === 0
      ? ""
      : ` The prices were read from each provider's page on ${asOf.join(" and ")}.`;
  return `${how}${read} Gemini's are the paid tier's: a key on the free tier pays nothing. The local endpoint is free. What Anthropic bills is its own figure.`;
}

/** Dollars to the cent; under a cent but above nought, "<$0.01"; below nought, with a minus sign. */
export function moneyText(dollars: number): string {
  const cents = Math.round(Math.abs(dollars) * 100);
  if (cents === 0 && dollars > 0) return "<$0.01";
  const sign = dollars < 0 && cents > 0 ? "−" : "";
  return `${sign}$${(cents / 100).toFixed(2)}`;
}

/** Dollars to a hundredth of a cent, for a figure's hover text. */
export function exactMoneyText(dollars: number): string {
  return `${dollars < 0 ? "−" : ""}$${Math.abs(dollars).toFixed(4)}`;
}

/** A cost's cell: dollars when something was priced, else why there are none; a dash before any call. */
export function spendText(costs: CostTotals): string {
  const { priced, free, unpriced, uncounted, total } = costs;
  if (priced > 0) return moneyText(total);
  if (unpriced > 0) return "no price";
  if (free > 0) return "free";
  return uncounted > 0 ? "not counted" : "—";
}

/** What a cost's cell says when the pointer rests on it: the figure exactly, in its parts, and what was left out. */
export function spendTitle(costs: CostTotals): string {
  const { priced, free, unpriced, uncounted, total } = costs;
  const parts = SPEND_PARTS.map((part) => `${PART_TEXT[part]} ${exactMoneyText(costs[part])}`);
  const figure =
    priced === 0
      ? ""
      : `About ${exactMoneyText(total)} at list prices, for ${countOf(priced, "call")}: ${parts.join(", ")}.`;
  const others = [
    free === 0 ? "" : `${countOf(free, "call")} free`,
    unpriced === 0 ? "" : `${countOf(unpriced, "call")} with no price known for its model`,
    uncounted === 0 ? "" : `${countOf(uncounted, "call")} the provider counted nothing of`,
  ].filter((text) => text !== "");
  const rest = others.length === 0 ? "" : `${others.join("; ")}.`;
  return [figure, rest].filter((text) => text !== "").join(" ") || "No call yet.";
}

/** What an agent's newest call of its own cost; a dash before one. */
export function lastCallText(last: CallPricing | undefined): string {
  if (last === undefined) return "—";
  switch (last.kind) {
    case "priced":
      return moneyText(last.cost.total);
    case "free":
      return "free";
    case "unpriced":
      return "no price";
    case "uncounted":
      return "not counted";
  }
}

/** A row's hover text: everything its cells hold, for a narrow panel that shows only some. */
export function spendRowTitle(
  name: string,
  model: string | undefined,
  costs: CostTotals,
  last: CallPricing | undefined,
): string {
  const by = model === undefined ? "" : ` · ${model}`;
  const exact = last?.kind === "priced" ? exactMoneyText(last.cost.total) : lastCallText(last);
  const lastCall = last === undefined ? "" : ` Last call: ${exact}.`;
  return `${name}${by}. ${spendTitle(costs)}${lastCall}`;
}

/** The Usage panel's account block (ADR-0056): what the provider's own responses said. */
export const ACCOUNT_HEADING = "Anthropic account";

/** The reset card: when the tier's monthly spend cap starts again. */
export const CAP_RESET_LABEL = "Spend cap resets";
export const CAP_RESET_NOTE = "00:00 UTC";

/** The day it resets, as UTC counts it: "1 Dec". */
export function capResetText(at: number): string {
  const day = new Date(at);
  return `${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`;
}

export function capResetTitle(at: number): string {
  return `Anthropic's monthly spend cap, set by the organization's tier, starts again at 00:00 UTC on the first of each month: ${new Date(at).toLocaleString()} where you are. A request past the cap is refused until then.`;
}

/** The link to the Console's Billing page, which the agent opens in the browser (ADR-0045). */
export const BILLING_LABEL = "Billing ↗";
export const BILLING_TITLE =
  "Open the Console's Billing page in your browser: the credit balance is there, as no API gives it.";

/** Why the panel shows no account for a provider set up besides Anthropic. */
const NO_ACCOUNT_TEXT: Readonly<Record<string, string>> = {
  gemini: "Gemini: its API key gives no account data",
  "openai-compatible": "The endpoint: counted as free",
};

/** One line for the providers set up besides Anthropic. */
export function otherAccountsText(providers: readonly string[]): string {
  return providers.map((name) => NO_ACCOUNT_TEXT[name] ?? `${name}: no account data`).join(" · ");
}

/** The month's card: Anthropic's own figure, read with the Admin key. */
export const MONTH_SPENT_LABEL = "Spent this month";
export const READ_ACCOUNT_LABEL = "Read the month again";
const NO_ACCOUNT_KEY_NOTE = "set an Admin key in Settings";
const NO_ACCOUNT_KEY_TITLE =
  "An Admin key, in Settings under Anthropic, lets this panel read what the organization has spent this month from Anthropic's Admin API. Only an organization can make one: an individual account must be made an organization first, in the Console.";

/** The card's value: Anthropic's figure to the cent, that it is being read, or a dash. */
export function monthSpentText({ keyed, asking, read, failed }: AccountState): string {
  if (read !== undefined) return moneyText(read.spent);
  return keyed && asking !== undefined && failed === undefined ? "reading…" : "—";
}

/** The line under it: that no key is set, that the newest read failed, or how fresh the figure is. */
export function monthNoteText({ keyed, read, failed }: AccountState, now: number): string {
  if (!keyed) return NO_ACCOUNT_KEY_NOTE;
  if (failed !== undefined) return `not read: ${failed.message}`;
  if (read?.refreshedAt === undefined) return "";
  return `complete to ${startedText(Date.parse(read.refreshedAt), now)}`;
}

/** What the card says on hover: whose figure, for which month, each model, how fresh, and when it was read. */
export function monthTitle(
  { keyed, read, failed }: AccountState,
  nameOf: (model: string) => string,
): string {
  if (!keyed) return NO_ACCOUNT_KEY_TITLE;
  const lines: string[] = [];
  if (read !== undefined) {
    const [year, month] = read.month.split("-");
    lines.push(
      `Anthropic's own figure for ${MONTHS[Number(month) - 1]} ${year}, after discounts and before credits, read at ${timeOfDayText(read.at)}:`,
      ...read.byModel.map(
        ({ model, spent }) => `${model === null ? "no model" : nameOf(model)}: ${moneyText(spent)}`,
      ),
      read.refreshedAt === undefined
        ? "Anthropic did not say how far its data is complete."
        : `Its data is complete to ${new Date(read.refreshedAt).toLocaleString()}: it runs an hour or more behind.`,
    );
  }
  if (failed !== undefined) {
    lines.push(`The newest read, at ${timeOfDayText(failed.at)}, failed: ${failed.message}`);
  }
  return lines.length === 0 ? "Reading the month from Anthropic's Admin API." : lines.join("\n");
}

/** Each limit as a card's line says it. */
const LIMIT_TEXT: Readonly<Record<LimitKind, string>> = {
  requests: "requests",
  tokens: "tokens",
  "input-tokens": "input",
  "output-tokens": "output",
};

/** A rate-limit card's label: the model it is for. */
export function rateLimitLabel(model: string): string {
  return `Rate limit · ${model}`;
}

/** The share of the tightest limit left, rounded down, so it never says more than there is. */
export function freeText(free: number): string {
  return `${Math.floor(free * 100)}% free`;
}

/** A count rounded down to three figures: 1.99M, 400K, 3,998. */
export function shortCountText(count: number): string {
  if (count >= 1_000_000) return `${Math.floor(count / 10_000) / 100}M`;
  if (count >= 10_000) return `${Math.floor(count / 100) / 10}K`;
  return numberText(count);
}

/** A moment as the clock on the wall shows it, in the user's own time: 14:02:31. */
export function timeOfDayText(moment: number): string {
  const time = new Date(moment);
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${two(time.getHours())}:${two(time.getMinutes())}:${two(time.getSeconds())}`;
}

/** The card's line: the tightest limit, what is left of it, and when it is full again. */
export function limitNoteText(card: LimitCard): string {
  if (card.tightest === undefined) return "";
  const { kind, limit } = card.tightest;
  return `${LIMIT_TEXT[kind]} ${shortCountText(limit.remaining)} of ${shortCountText(limit.limit)} left · full by ${timeOfDayText(Date.parse(limit.reset))}`;
}

/** What the card says when the pointer rests on it: every limit, and when the response said them. */
export function limitTitle(card: LimitCard): string {
  const { limits, model, at } = card.limits;
  const each = LIMIT_KINDS.flatMap((kind) => {
    const limit = limits[kind];
    return limit === undefined
      ? []
      : [
          `${LIMIT_TEXT[kind]} ${numberText(limit.remaining)} of ${numberText(limit.limit)} left, full by ${timeOfDayText(Date.parse(limit.reset))}`,
        ];
  });
  return `As the newest response for ${model} said at ${timeOfDayText(at)}: ${each.join("; ")}. A limit refills all the time, not at a fixed moment.`;
}

export const PAUSED_LABEL = "Anthropic paused";

/** When a paused account returns, short: "until 1 Dec"; as the refusal said it when it is not a date. */
export function pausedText({ until }: LimitReached): string {
  const date = until === undefined ? null : /^(\d{4})-(\d{2})-(\d{2})/.exec(until);
  if (date === null) return until === undefined ? "until access returns" : `until ${until}`;
  return `until ${Number(date[3])} ${MONTHS[Number(date[2]) - 1]}`;
}

/** Which limit paused it, and the time of day access returns. */
export function pausedNoteText({ kind, until }: LimitReached): string {
  const which = kind === "spend_cap" ? "monthly spend cap reached" : "your own spend limit reached";
  const time = until === undefined ? null : / (\d{2}:\d{2} UTC)$/.exec(until);
  return time === null ? which : `${time[1]} · ${which}`;
}

/** Which agent made a call: its conversation, and the profile it was started as. */
export function calledByText(row: CallRow): string {
  const { conversation } = row;
  if (conversation === undefined) return "";
  return `${agentNameText(row)} (${agentIdText(conversation)})`;
}

/** What a call names, with how many lines it changed when it wrote a file. */
export function callWhatText({ what, diff }: CallRow): string {
  return diff === undefined ? what : `${what} · ${changeCountText(diff)}`;
}

/** Who let a call run or stopped it: a rule, you, or nobody, or that it was never asked about. */
export function deciderText({ decision, asked, made, end }: CallRow): string {
  if (end === "waiting") return "waits for you";
  if (made !== undefined) return `you · made rule ${made}`;
  switch (decision?.by) {
    case "rule": {
      const rule = decision.rule === undefined ? "a rule" : `rule ${decision.rule}`;
      return decision.from === "run" ? `${rule} · this run` : rule;
    }
    case "client":
      return "you";
    case "nobody":
      return "nobody to ask";
    default:
      if (asked) return "no answer";
      return end === "pending" ? "" : "not asked";
  }
}

/** How a call ended, and how long its run took. */
export function endedText({ end, took }: CallRow): string {
  if (end === "waiting") return "waiting";
  if (end === "pending") return "not run yet";
  const state = toolStateText(end);
  return took === undefined ? state : `${state} · ${durationText(took)}`;
}

/** What a call asked to do, folded on its card once its ask is over and it changed nothing. */
export function askedText(summary: string): string {
  return `What it asked to do: ${summary}`;
}

/** What the agent is doing, in a word, for the bar. */
export function activityText(status: ActivityStatus): string {
  return ACTIVITY[status];
}

/** An attempt that failed and why, and when the same request goes out again. */
export function retryText(retry: Retry): string {
  const { attempt, maxAttempts, waitMs, waitFrom, error } = retry;
  const cause = error.cause === undefined ? "" : ` (${error.cause.name}: ${error.cause.message})`;
  const asked = waitFrom === "provider" ? ", as the provider asked" : "";
  const why = `${error.message}${cause}`;
  return (
    // A provider's message may or may not end its own sentence.
    `Attempt ${attempt - 1} failed: ${why}${/[.!?]$/.test(why) ? "" : "."} ` +
    `Trying again after ${(waitMs / 1000).toFixed(1)} s${asked} (attempt ${attempt} of ${maxAttempts}).`
  );
}

const WHO: Record<ItemKind, string> = {
  you: "you",
  reasoning: "reasoning",
  reply: "reply",
  tool_use: "tool use",
  other: "other",
};

/** What an item of the desk is, in a word. */
export function whoText(item: DeskItem): string {
  const { block } = item;
  if (block.type === "tool_call") return `tool call (${block.name})`;
  if (block.type === "tool_result") return `result (${block.name})`;
  if (item.fromFile !== undefined) return `the harness (${item.fromFile}.md)`;
  return block.type === "unrecognized" ? `other (${block.providerType})` : WHO[item.kind];
}

const PILES: Record<ItemKind, string> = {
  you: "You",
  reasoning: "Reasoning",
  reply: "Replies",
  tool_use: "Tool use",
  other: "Other",
};

/** The heading of the pile of tools the next request offers. */
/** The words before the choice of a conversation's prompt (ADR-0030). */
export const PROMPT_LABEL = "Prompt";

/** The first choice of a new conversation's prompt: none named, so `code` (ADR-0054, decision 18). */
export const DEFAULT_PROMPT_TEXT = "code (the default)";

/** The same first choice in a chat, whose default is `chat` (ADR-0054). */
export const CHAT_PROMPT_TEXT = "chat (the default)";

/** The first choice of a split's prompt: none named, so the conversation's own, as recorded. */
export function ownPromptText(prompt: string | undefined): string {
  return prompt === undefined ? "none (this agent's)" : `${prompt} (this agent's)`;
}

/** Where a prompt lives, as its group is headed; `stock` for the ones the program ships (ADR-0059). */
export function promptFromText(from: "project" | "yours" | "stock"): string {
  return from === "project" ? "the project's" : from === "yours" ? "yours" : "stock";
}

/** A type of prompt's heading in the Prompts panel, and what it is for (ADR-0059). */
export function promptTypeHeading(type: "agent" | "harness"): string {
  return type === "agent" ? "Agent prompts" : "Harness prompts";
}
export function promptTypeNote(type: "agent" | "harness"): string {
  return type === "agent" ? "an agent starts with one" : "the harness sends them on its own";
}
/** A prompt's type, beside its name in the Prompts panel. */
export function promptTypeText(type: "agent" | "harness"): string {
  return type === "agent" ? "agent prompt" : "harness prompt";
}

/** When the harness sends each of its own prompts, for the Prompts panel (ADR-0059). */
const HARNESS_PROMPT_USES: Readonly<Record<string, string>> = {
  ration: "Sent with each tool result the harness rations, while rationing is on.",
  summary: "Sent when you ask for earlier turns to be summarized.",
  "output-limit": "Sent when a reply reaches its output limit, so the model goes on.",
  relief: "Sent when an agent's context nears its window during a turn.",
  "relief-start": "Sent when a turn starts with the context already past its ceiling.",
  "session-title":
    "Added to the system prompt of a new session's first agent, whose first reply then names the session's tab.",
};

/** What one of the harness's prompts is for; for your file of it and for the stock one. */
export function harnessPromptNote(name: string): string {
  return HARNESS_PROMPT_USES[name] ?? "Sent by the harness on its own.";
}

/**
 * What a stock prompt is, chosen in the list (ADR-0060): used as it is, with
 * no file, until it is edited and saved, or what stands in its place.
 */
export function stockPromptNote(replaced: "project" | "yours" | undefined): string {
  return replaced === undefined
    ? "As the program ships it, and used as it is: there is no file of it. Edit it and save to make it yours."
    : replaced === "yours"
      ? "As the program ships it, read only: yours of this name is used in its place. Delete yours to use this one again."
      : "As the program ships it, read only: the project's of this name is used in its place.";
}
/** Under a prompt of yours that carries one of the program's own names. */
export const REPLACES_STOCK_NOTE =
  "Yours is used in place of the stock prompt of this name. Delete it to use the stock prompt again.";
/** Under a prompt of yours that says what the stock prompt of its name says. */
export const SAME_AS_STOCK_NOTE =
  "It says the same as the stock prompt, so deleting it changes nothing an agent is sent.";
export const DISCARD_TEXT = "Discard changes";
export const COPY_PROMPT_TEXT = "Copy into a new prompt";
export const NEW_PROMPT_TEXT = "New prompt";
/** The button that makes a new prompt from a stock one. */
export function newPromptFromText(name: string): string {
  return `New prompt from ${name}`;
}
/** Why a new prompt of this name is not made: you have one, or it is one of the program's own. */
export function newPromptProblemText(name: string, problem: "taken" | "stock"): string {
  return problem === "taken"
    ? `You already have a prompt called ${name}; choose it in the list to edit it.`
    : `${name} is one of the program's own prompts; choose it in the list and edit it to make it yours.`;
}

/** A prompt as the picker offers it: its name, its size, and whether the project's hides it. */
export function promptOptionText(prompt: {
  readonly name: string;
  readonly text: string;
  readonly hidden?: true;
}): string {
  return prompt.hidden === true
    ? `${prompt.name} (hidden by the project's)`
    : `${prompt.name} · ${sizeText(prompt.text.length)}`;
}

/** Where a part of a system prompt is from when it has no file: a prompt the program ships (ADR-0060). */
export const STOCK_PART_NOTE = "the program's stock prompt, no file";

/** The Prompts panel's words (ADR-0030). */
export const PROMPTS_NOTE =
  "An agent keeps the prompt it started with; what you save here reaches new agents.";
export const DEFAULT_PROMPT_NOTE = "Used by every new agent that names no prompt.";
/** The same note for `chat`, the Chat side's default (ADR-0054, decision 20). */
export const CHAT_PROMPT_NOTE = "Used by every new agent of a chat that names no prompt.";
export const HIDDEN_PROMPT_NOTE =
  "The project has a prompt of this name, which wins: no agent can start with this one while the project's is there.";
export const AGENTS_NOTE =
  "A profile is a prompt, a preferred model and a memory; an agent starts from one in the Session panel's New agent. It keeps what its profile was when it started; what you save here reaches new ones.";
export const HIDDEN_AGENT_NOTE =
  "The project has a profile of this name, which wins: no agent can start from this one while the project's is there.";
export const MEMORY_NOTE =
  "What agents started from this profile noted with their remember tool, kept in your data folder; the next ones read it whole.";
export const NEW_AGENT_PLACEHOLDER = "A new profile's name, such as reviewer";
export const NEW_PROFILE_TEXT = "New profile";
/** What an empty list of profiles says, so its fixed height is not a blank. */
export const NO_PROFILES_TEXT = "No profiles yet";
export const NO_PROFILES_NOTE = "Name one below, then save it to keep it.";
export const BAD_AGENT_NAME_TEXT =
  "A profile's name is letters, digits, dots, dashes and underscores, and starts with a letter or digit.";
export const NOT_SAVED_NOTE = "not saved yet";
export const PROFILE_HEADING = "Profile";
export const PROFILE_RULES_HEADING = "Rules";
export const PROFILE_RULES_NOTE =
  "What an agent you start as this profile does about each tool that asks, and every subagent it starts with it. A subagent the model starts as this profile takes only its Always deny.";

/** A profile's choice for a tool that asks (ADR-0046): none asks each time. */
export function profileRuleText(effect: "allow" | "deny" | undefined): string {
  if (effect === undefined) return "Ask each time";
  return effect === "allow" ? "Always allow" : "Always deny";
}
export const MEMORY_HEADING = "Memory";
export const DESCRIPTION_FIELD = "Description";

/** Says which agent a conversation is answered as. */
export function asAgentText(name: string): string {
  return `from ${name}`;
}

/** A profile's model is a preference, or none, when the agent is started (ADR-0030, decision 6). */
export const PREFERRED_MODEL_FIELD = "Preferred model";
export const NO_PREFERENCE_TEXT = "None: chosen at start";

/** A profile's preferred model as a project's profile is read: a model, a provider's own, or none. */
export function profileModelText({
  provider,
  model,
}: {
  readonly provider?: string;
  readonly model?: string;
}): string {
  if (provider === undefined) return NO_PREFERENCE_TEXT;
  return model === undefined
    ? `${provider} · the model set up for it`
    : answererText({ provider, model });
}

/** The choice of a new agent's profile, and its first choice: none. */
export const PROFILE_FIELD = "Profile";
export const NO_PROFILE_TEXT = "None";

/**
 * Under a new agent's model, what its profile prefers: that this is it, or
 * what it is, or that this run does not offer it, so another was chosen.
 */
export function preferenceText(
  name: string,
  { provider, model }: { readonly provider: string; readonly model?: string },
  passedOver: boolean,
  same: boolean,
): string {
  const preferred =
    model === undefined ? `${provider}'s model set up` : answererText({ provider, model });
  if (passedOver) return `${name} prefers ${preferred}, which isn't offered here`;
  return same ? `${name}'s preferred model` : `${name} prefers ${preferred}`;
}

/** The button that starts an agent from a profile. */
export function agentStartText(name: string): string {
  return `Start agent from ${name}`;
}

/** What the list says beside an agent: whether the project's hides it, or it does not fit. */
export function agentStateText(agent: {
  readonly hidden?: true;
  readonly problems?: readonly string[];
}): string {
  if (agent.hidden === true) return "hidden";
  return agent.problems === undefined ? "" : "does not fit";
}

/** Asks before an agent of the user's is deleted; its memory stays. */
export function deleteAgentConfirmText(name: string): string {
  return `Delete ${name} for good? Its memory is kept.`;
}

/** Says where a project's agent is changed: in its file, not here. */
export function projectAgentNote(file: string): string {
  return `The project's profiles are edited as files: ${file}`;
}

export const NEW_PROMPT_PLACEHOLDER = "A new prompt's name, such as code-review";
export const BAD_PROMPT_NAME_TEXT =
  "A prompt's name is letters, digits, dots, dashes and underscores, and starts with a letter or digit.";

/** Asks before one of your prompts is deleted; one of the program's own names gives way to the stock prompt. */
export function deleteConfirmText(name: string, stock = false): string {
  return stock
    ? `Delete your ${name} for good, and use the stock prompt again?`
    : `Delete ${name} for good?`;
}

/** Says where a project's prompt is changed: in its file, not here. */
export function projectPromptNote(file: string): string {
  return `The project's prompts are edited as files: ${file}`;
}

/** Why the fence on a project's files did not let one through, after "it". */
function refusalWords(why: FileRefusal, code?: string): string {
  switch (why) {
    case "outside":
      return "is a link that leads outside the project folder";
    case "denied":
      return "leads to a file on the deny list, which no tool reads";
    case "not_a_file":
      return "is not a regular file";
    case "unreadable":
      return `cannot be read (${code ?? "an unknown error"})`;
  }
}

/** The Prompts sheet's word for a project's prompt the fence refused, where a size would be. */
export const NOT_USED_TEXT = "not used";

/** Why a project's prompt in the Prompts sheet is not used, and what is used in its place. */
export function refusedPromptNote(
  name: string,
  refused: { why: FileRefusal; code?: string },
): string {
  return `This prompt is not used: it ${refusalWords(refused.why, refused.code)}. Yours called ${name}, if you have one, is used in its place.`;
}

/** Why a project's file was not sent with a conversation's system prompt. */
export function refusedPartNote({ part, name, why, code }: RefusedPart): string {
  const what =
    part === "agents_md" ? "AGENTS.md was not sent" : `The project's prompt ${name} was not used`;
  return `${what}: it ${refusalWords(why, code)}.`;
}

/** The folder a file is in. */
export function folderOf(file: string): string {
  const slash = file.lastIndexOf("/");
  return slash <= 0 ? file : file.slice(0, slash);
}

/** What a part of the system prompt with no text says on its tile: it is recorded, and not sent. */
export const EMPTY_PART_TEXT = "empty, so nothing of it is sent";

/** The heading of the system prompt's pile: its parts, and how much text they hold together (ADR-0030). */
export function toldText(parts: readonly { text: string }[]): { title: string; total: string } {
  const characters = parts.reduce((sum, { text }) => sum + text.length, 0);
  return {
    title: "System prompt",
    total: `${countOf(parts.length, "part")} · ${countOf(characters, "character")}`,
  };
}

export function offeredText(tools: readonly Pick<OfferedTool, "characters">[]): {
  title: string;
  total: string;
} {
  const characters = tools.reduce((sum, tool) => sum + tool.characters, 0);
  return {
    title: "Tools offered",
    total: `${countOf(tools.length, "tool")} · ${countOf(characters, "character")}`,
  };
}

/** The heading of a pile: what is in it, how many, and how much text they hold together. */
export function pileText(pile: Pile): { title: string; total: string } {
  return {
    title: PILES[pile.kind],
    total: `${countOf(pile.items.length, "item")} · ${countOf(pile.characters, "character")}`,
  };
}

const OFF: Record<OmissionReason, string> = {
  failed: "its reply failed",
  cancelled: "its reply was cancelled",
  arriving: "still arriving",
  removed: "thrown away by you",
  unbound: "its reasoning no longer fits",
  unmodelled: "a kind the harness does not model",
  unanswered: "a tool call whose result is not sent",
  unasked: "a tool result whose call is not sent",
  unsigned: "no provider data to send back with it",
  not_sent_back: "never sent back to this provider",
  other_model: "written by another model",
  tools_changed: "written when other tools were offered",
  system_changed: "written under another system prompt",
  summarized: "in a summary",
  empty: "nothing left of it",
};

/** Why an item is not on the desk. */
export function offText(reason: OmissionReason): string {
  return OFF[reason];
}

/** How much is on the desk, and the nearest count in tokens there is. */
export function deskLine(
  desk: Pick<Desk, "items" | "characters">,
  lastUsage: UsageReport | undefined,
): string {
  const held = `${countOf(desk.items, "item")}, ${countOf(desk.characters, "character")} on the desk.`;
  const counted = lastUsage === undefined ? undefined : inputTokensText(lastUsage);
  if (lastUsage === undefined) {
    return `${held} No request has been answered yet, so there is no count in tokens.`;
  }
  return counted === undefined
    ? `${held} The provider did not count the tokens of the last request it answered.`
    : `${held} The provider counted ${counted} for the last request it answered.`;
}

/** The label of the cache's lifetime, beside the model (ADR-0031). */
export const LIFETIME_LABEL = "kept in the cache";

/** A cache lifetime in words. */
export function lifetimeText(lifetime: "5m" | "1h"): string {
  return lifetime === "1h" ? "an hour" : "5 minutes";
}

/** A split's first choice of lifetime: the conversation's own, which it keeps unless another is chosen. */
export function ownLifetimeText(lifetime: "5m" | "1h"): string {
  return `${lifetimeText(lifetime)} (this agent's)`;
}

/** Where the last request's markers stood, and for how long it asked (ADR-0031). */
export function markersText(after: readonly (number | "system")[], lifetime: "5m" | "1h"): string {
  if (after.length === 0) return "The last request asked the cache to keep nothing.";
  const places = after.map((place) => (place === "system" ? "the system prompt" : `item ${place}`));
  const joined =
    places.length === 1 ? places[0] : `${places.slice(0, -1).join(", ")} and ${places.at(-1)}`;
  return `The last request asked the cache to keep its start up to ${joined}, for ${lifetimeText(lifetime)}.`;
}

/** A conversation's or the session's token totals, short (ADR-0031): what the cache read and wrote, and what went at the full price. */
export function totalsText(totals: TokenTotals): string {
  const { requests, read, written, sent, generated } = totals;
  return `${countOf(requests, "request")} · ${numberText(read)} read from the cache · ${numberText(written)} written to it · ${numberText(sent)} at full price · ${numberText(generated)} out`;
}

/** A count with its thousands set apart, as in 2,529. */
export function numberText(count: number): string {
  return count.toLocaleString("en-US");
}

/** What the next request would likely read from the cache and write to it (ADR-0031), in tokens: an estimate. */
export function cacheText(preview: CachePreview): string {
  if (preview.expired) {
    return `The cache has likely let this start go: the next request would write about ${countOf(preview.written, "token")} to it again (an estimate).`;
  }
  return `The next request would likely read about ${countOf(preview.read, "token")} from the cache and write about ${preview.written} to it (an estimate from characters).`;
}

/** How a change would move what the next request writes to the cache, or nothing when it would not. */
export function cacheChangeText(cache: {
  readonly before: CachePreview;
  readonly after: CachePreview;
}): string {
  const more = cache.after.written - cache.before.written;
  if (more === 0) return "";
  return more > 0
    ? ` The next request would also write about ${countOf(more, "token")} more to the cache.`
    : ` The next request would write about ${countOf(-more, "token")} fewer to the cache.`;
}

/** A node of a chain: its id, what it is, whether it was edited, and why it is off the desk when it is. */
export function nodeText(node: ChainNode): string {
  const label = `${node.id} ${whoText(node)}${editedText(node)}`;
  return node.off === undefined ? label : `${label} · ${offText(node.off)}`;
}

/** " · edited" for an item with an edited version in force, and nothing for one without. */
export function editedText(item: Pick<DeskItem, "version" | "rationedBy">): string {
  if (item.version === undefined) return "";
  return item.rationedBy === undefined ? " · edited" : ` · rationed by ${item.rationedBy}`;
}

/** The words of closing session tabs (the owner's choice, 2026-11-16). */
export const CLOSE_SESSION_LABEL = "Close";
export const REOPEN_SESSION_TEXT = "Reopen";
export const CLOSED_SESSIONS_LABEL = "Closed sessions";

/** The button at the end of the strip that shows the closed sessions. */
export function closedSessionsText(count: number): string {
  return `Closed · ${count}`;
}

/** Asks before a closed session is deleted for good. */
export function deleteSessionConfirmText(title: string): string {
  return `Delete "${title}" for good? Its file is removed.`;
}

/** Said in the bar when the agent has refused requests; nothing is said when it has refused none. */
export function refusedText(count: number): string {
  return count === 1 ? "1 request refused" : `${count} requests refused`;
}

/** The Conversation panel before the session has a conversation (G3, increment 2). */
export const NO_CONVERSATION_TEXT = "No agent yet";

/** The Agent panel's heading once every agent of the session is closed. */
export const ALL_CLOSED_HEADING = "Every agent is closed";
export const START_ONE_TEXT = "Start one in the Session panel; then it answers here.";
export const SHOW_CONVERSATIONS_TEXT = "Show the Session panel";

/** A chat with no agent yet (ADR-0054): its first prompt starts one, from the box below. */
export const CHAT_START_HEADING = "A new chat";
export const CHAT_START_TEXT =
  "Send a question below: it starts this chat's agent on the model chosen there. The Chat panel's New agent has more choices.";
export const CHAT_PROMPT_PLACEHOLDER = "Ask a question";
/** The prompt box's placeholder in a coding session, as plain as a chat's. */
export const CODE_PROMPT_PLACEHOLDER = "Describe a task, or ask a question";
/** A next prompt the model suggested, under its reply (ADR-0055), and the button that takes it. */
export const SUGGESTED_TEXT = "Suggested";
export const USE_SUGGESTION_TEXT = "Use";
export const USE_SUGGESTION_TITLE =
  "Put it in the prompt box, to edit or send. Tab in the empty box does the same.";
/** Where an agent would be started, when the run has no provider (ADR-0049). */
export const NO_PROVIDER_TEXT =
  "No provider is set up. Set one up in Settings, behind the gear at the foot of the rail.";

/** The Session panel's parts (ADR-0034, G3 increment 3). */
export const FOLDER_HEADING = "Folder";
export const CHANGE_FOLDER_TEXT = "Change\u2026";
export const FOLDER_GONE_TEXT =
  "This folder can't be opened: the session can be read, and nothing new runs in it.";
/** Where a chat's folder would be (ADR-0054). */
export const NO_FOLDER_TEXT = "None: a chat has no files, no tools and no rules.";
export const CONVERSATIONS_HEADING = "Agents";
/** The Session panel's menu of what can be done with the session as a whole. */
export const THIS_SESSION_MENU_TEXT = "This session";
export const NEW_AGENT_HEADING = "New agent";
export const START_AGENT_TEXT = "Start agent";
/** The names of the agent's settings in a form, shorter than beside the desk's choices. */
export const MODEL_FIELD = "Model";
export const LIFETIME_FIELD = "Cache";
/** The effort an agent works at (ADR-0037): beside the desk's choices, and in a form. */
export const EFFORT_LABEL = "effort";
export const EFFORT_FIELD = "Effort";

/** Why a model offers no effort level: no list from its provider yet, or none in it for this model. */
export function noEffortText(why: "no_list" | "not_offered"): string {
  return why === "no_list" ? "its provider has given no list yet" : "not offered for this model";
}

/** The bar's menu of panels, each ticked while it is open (G2, increment 5). */
export const PANELS_MENU_TEXT = "Panels";
export const RESET_LAYOUT_TEXT = "Reset layout";

/** The desktop window's own buttons, at the end of the bar (ADR-0033, increment 3b). */
export const MINIMIZE_WINDOW_LABEL = "Minimize";
export const MAXIMIZE_WINDOW_LABEL = "Maximize";
export const RESTORE_WINDOW_LABEL = "Restore";
export const CLOSE_WINDOW_LABEL = "Close the window";

/** The words of a session's right-click menu (ADR-0033). */
export const SESSION_MENU_LABEL = "Session";
export const SHOW_IN_FILE_MANAGER_TEXT = "Show in file manager";
export const CLOSE_SESSION_MENU_TEXT = "Close session";
export const DELETE_SESSION_MENU_TEXT = "Delete\u2026";
export const NOT_SAVED_YET_TEXT = "Not saved until it starts";
export const RENAME_SESSION_TEXT = "Rename\u2026";
export const SESSION_NAME_LABEL = "Session's name";

/** The words of an agent's right-click menu in the Session panel. */
export const AGENT_MENU_LABEL = "Agent";
export const RENAME_AGENT_TEXT = "Rename\u2026";
export const CLOSE_AGENT_TEXT = "Close agent";
export const AGENT_NAME_LABEL = "Agent's name";
export const ALL_AGENTS_CLOSED_TEXT = "Every agent of this session is closed.";

/** Asks once before an agent is closed, since nothing on the page brings it back. */
export function closeAgentConfirmText(name: string, id: number, subagents: number): string {
  const with_ =
    subagents === 0
      ? ""
      : ` Its ${subagents === 1 ? "subagent closes" : `${subagents} subagents close`} with it.`;
  return `Close ${name} (${agentIdText(id)}) for good? It takes no more prompts; what it did stays in the log.${with_}`;
}

/**
 * What the page says when showing a file fell short: only its folder opened,
 * or nothing could show it, with what each program that did not work said.
 * Nothing when the file was shown selected.
 */
export function showShortfallText(
  outcome: { readonly selected?: boolean; readonly tries: readonly ShowTry[] } | undefined,
): string | undefined {
  if (outcome === undefined || outcome.selected === true) return undefined;
  const failed = outcome.selected === false ? outcome.tries.slice(0, -1) : outcome.tries;
  const said = failed
    .map(({ program, exit, problem }) => `${program}: ${problem ?? `exited with ${exit}`}`)
    .join("; ");
  const why = said === "" ? "" : ` (${said})`;
  return outcome.selected === false
    ? `Only its folder could be opened, so the file isn't selected${why}.`
    : `The file couldn't be shown${why}.`;
}

/** The words of the desk's summaries (ADR-0032, decision 9). */
export const SUMMARIES_HEADING = "Summaries";
export const SUMMARY_FROM_LABEL = "turns from";
export const SUMMARY_TO_LABEL = "through";
export const ASK_SUMMARY_TEXT = "Ask for a summary";
export const ACCEPT_SUMMARY_TEXT = "Accept this summary";
export const UNDO_SUMMARY_TEXT = "Undo";
export const PIN_TEXT = "Pin";
export const UNPIN_TEXT = "Let it go";

/** A prompt as a choice of where a run of turns begins or ends: its id and the start of its text. */
export function promptChoiceText(id: number, text: string): string {
  const short = text.length > 40 ? `${text.slice(0, 40)}…` : text;
  return short === "" ? `item ${id}` : `${id} · ${short}`;
}

/** The relief in force on the desk (ADR-0044): whose it is, the turn it was made in, and how much it stands for. */
export function reliefInForceText(
  prompt: string | undefined,
  messages: number,
  shape: "round" | "start" = "round",
): string {
  const where = shape === "start" ? "at the start of the turn" : "in the turn";
  const turn =
    prompt === undefined
      ? ""
      : ` ${where} "${prompt.length > 40 ? `${prompt.slice(0, 40)}…` : prompt}"`;
  return `Relief · by the harness${turn} · stands for ${countOf(messages, "message")}`;
}

export const EDIT_RELIEF_TEXT = "Edit";
export const SAVE_RELIEF_TEXT = "Save";
export const CANCEL_EDIT_TEXT = "Cancel";

/** A summary being written. */
export function summaryWritingText(from: number, to: number): string {
  return from === to
    ? `A summary of the turn of item ${from} is being written.`
    : `A summary of the turns from item ${from} through item ${to}'s is being written.`;
}

/** A summary that could not be written. */
export function summaryFailedText(why: string): string {
  return `A summary could not be written: ${why}`;
}

/** The label of a conversation's rationing on the desk (ADR-0032). */
export const RATIONING_LABEL = "ration tool results";
export const RATIONING_OFF_TEXT = "no";
export const RATIONING_ON_TEXT = "when each turn ends";
export const RATIONED_BY_LABEL = "rationed by";

/** The line above a chain: which item it is, where it is, and how much text it holds. */
export function chainHeading(node: ChainNode): string {
  const where = node.off === undefined ? "on the desk" : `off the desk: ${offText(node.off)}`;
  return `Item ${node.id} · ${whoText(node)}${editedText(node)} · ${where} · ${countOf(node.characters, "character")}`;
}

/** The size of a text being edited, beside the size it is sent with now. */
export function editSizeText(now: number, was: number): string {
  return now === was ? countOf(now, "character") : `${countOf(now, "character")}, was ${was}`;
}

/** How many items of a chain's side are not shown, in words, or nothing when all are. */
export function moreText(count: number, side: "earlier" | "later"): string {
  return count === 0 ? "" : `… ${count} ${side}`;
}

/** Items named by their ids, as one phrase: "item 16", "items 21, 29 and 33". */
export function itemsText(ids: readonly number[]): string {
  if (ids.length === 1) return `item ${ids[0]}`;
  return `items ${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`;
}

/** What a change would cost beyond the items it names, for the bar that asks before it is made. */
export function costText(change: Change, cost: Cost): string {
  const { items } = change;
  const one = items.length === 1;
  const back = cost.regained.length === 0 ? "" : ` It brings ${itemsText(cost.regained)} back.`;
  const lost = itemsText(cost.lost);
  switch (change.kind) {
    case "remove":
      return (
        `Throwing away ${itemsText(items)} also takes ${lost} off the desk: ` +
        `reasoning that was written with ${one ? "it" : "them"} in view. The text of those replies is still sent.`
      );
    case "restore":
      return (
        `Putting back ${itemsText(items)} also takes ${lost} off the desk: ` +
        `reasoning that was written while ${one ? "it was" : "they were"} gone.${back}`
      );
    case "edit":
      return (
        `Editing ${itemsText(items)} also takes ${lost} off the desk: ` +
        "reasoning that was written with its old text in view. The text of those replies is still sent."
      );
    case "revert":
      return (
        `Putting back the original of ${itemsText(items)} also takes ${lost} off the desk: ` +
        `reasoning that was written while it was edited.${back}`
      );
  }
}

const FATES: Record<Fate, string> = {
  going: "about to be thrown away",
  falling: "would fall off with it",
  returning: "would come back",
  editing: "about to be edited",
  reverting: "would go back to its original",
};

/** What a change that is being considered would do to one item. */
export function fateText(fate: Fate): string {
  return FATES[fate];
}

/** The Monitor panel (ADR-0048): a section for each agent, its context, its turn, its newest calls. */
export const MONITOR_LABEL = "Monitor";

export const NO_AGENTS_TEXT = "No agent has started yet. Start one in the Session panel.";

export const CONTEXT_HEADING = "Context";

export const TOOL_CALLS_HEADING = "Tool calls";

export const NO_CALLS_YET_TEXT = "None yet.";

export const NO_PROMPT_YET_TEXT = "No prompt yet.";

export const KEPT_TEXT = "Kept free for relief";

export const FREE_TEXT = "Free space";

/** The turn section's heading: the turn under way, or the one that ended. */
export function turnHeading(working: boolean): string {
  return working ? "Current turn" : "Last turn";
}

/** The names of a turn's numbers, in the order they are shown. */
export const TURN_FIELDS = {
  input: "In",
  output: "Out",
  speed: "Speed",
  rounds: "Rounds",
  took: "Time",
  cost: "Cost",
} as const;

/** An agent's cost in its Monitor head, on hover: whose it is, the figure exactly, and where a click goes (ADR-0056). */
export function agentCostTitle(costs: CostTotals): string {
  return `Everything this agent has cost, its side work included. ${spendTitle(costs)} Opens Usage.`;
}

/** The link at the end of each line the Monitor draws only while the account has something wrong. */
export const OPEN_USAGE_TEXT = "Usage →";

/** A pause at a spend limit, as one line: when access returns and which limit. */
export function pausedAlertText(reached: LimitReached): string {
  return `${PAUSED_LABEL} ${pausedText(reached)} · ${pausedNoteText(reached)}`;
}

/** A model nearly out of a rate limit, as one line: its name and the share left. */
export function lowLimitAlertText(name: string, card: LimitCard): string {
  return `${rateLimitLabel(name)}: ${freeText(card.free)}`;
}

/** Such a line on hover: what it rests on, as a sentence, and where a click goes. */
export function alertTitle(detail: string): string {
  return `${detail}${/[.!?]$/.test(detail) ? "" : "."} Opens Usage.`;
}

/** The bar's title: what a click does. */
export function partsToggleTitle(open: boolean): string {
  return open ? "Close the parts" : "Show the parts: what the context holds";
}

/** How full an agent's context is: its share of the window, or its tokens when no window is listed. */
export function contextShareText(fill: Fill): string {
  return fill.window === undefined
    ? `~${numberText(fill.used)} tokens · no window listed`
    : partShareText(fill.used, fill.window);
}

const PART_TITLES: Record<string, string> = {
  prompt: "System prompt",
  agents_md: "AGENTS.md",
  memory: "Memory",
  tools: "Tools",
  messages: "Messages",
  ...PILES,
  summary: "Summaries",
  arriving: "Arriving now",
  off: "Not sent",
  kept: KEPT_TEXT,
  free: FREE_TEXT,
};

/** What a part has, the system prompt's parts and a reply arriving being one thing each. */
const ONE_EACH: ReadonlySet<string> = new Set(["prompt", "agents_md", "memory", "arriving"]);

/** A row's name, with how many things it holds. */
export function partLabelText(part: Part<string>): string {
  const title = PART_TITLES[part.kind] ?? part.kind;
  return ONE_EACH.has(part.kind) ? title : `${title} (${numberText(part.count)})`;
}

/** What a row is made of, for the pointer resting on it. */
export function partDetailText(part: Part<string>): string {
  return `${numberText(part.characters)} characters, reckoned as ${numberText(part.tokens)} tokens.`;
}

/** A row's share of the window, to a tenth of a percent; a dash with no window to share. */
export function partShareText(tokens: number, window: number | undefined): string {
  return window === undefined ? "—" : `${((tokens / window) * 100).toFixed(1)}%`;
}

/** What a turn sent: a dash until its provider has counted any of it, which some do only at a reply's end. */
export function turnInputText(input: number, uncounted: boolean): string {
  return input === 0 && uncounted ? "—" : numberText(input);
}

/** Tokens a second, whole; a dash while nothing is arriving. */
export function speedText(speed: number | undefined): string {
  return speed === undefined ? "—" : `${numberText(Math.round(speed))} tok/s`;
}

/** A length of time as a clock shows it: 0:42, 12:05, 1:02:03. */
export function clockText(milliseconds: number): string {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000);
  const two = (value: number): string => String(value).padStart(2, "0");
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  return hours > 0
    ? `${hours}:${two(minutes)}:${two(seconds % 60)}`
    : `${minutes}:${two(seconds % 60)}`;
}

/** How long ago something happened, in its largest whole unit: 4s, 12m, 3h, 2d; a dash when it has not. */
export function agoText(milliseconds: number | undefined): string {
  if (milliseconds === undefined) return "—";
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000);
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}

/** Where the parts' tokens come from: the newest count's rate, or relief's rule before one. */
export function rateText(rate: Rate): string {
  if (rate.from === undefined) {
    return `No request of this agent's has been counted yet, so each part is reckoned at ${CHARS_PER_TOKEN} characters a token, which errs high.`;
  }
  const { tokens, characters } = rate.from;
  return `Each part is its characters at the newest count's rate: the provider counted ${numberText(tokens)} tokens for ${numberText(characters)} characters, ${(1 / rate.perCharacter).toFixed(1)} characters a token.`;
}

/** A piece of the bar, for the pointer resting on it: its part, its tokens, and where a click goes. */
export function meterPieceTitle(label: string, tokens: number, opens: boolean): string {
  return `${label} · ~${numberText(tokens)} tokens${opens ? " · open in Context" : ""}`;
}

/** A row of the Monitor's parts, for the pointer resting on it. */
export function partLinkTitle(part: Part<string>): string {
  return `${partDetailText(part)} Open in Context.`;
}

/** The toggle beside Messages that shows its kinds. */
export function kindsToggleTitle(open: boolean): string {
  return open ? "Hide its kinds" : "Show its kinds";
}

// --- Context (ADR-0053) ---

export const CONTENTS_LABEL = "Context";
export const CONTENTS_HEAD_NOTE = "what the next request will hold";
export const CONTENTS_NO_AGENT_TEXT =
  "No agent yet. Start one in the Session panel, and what its next request will hold shows here.";
export const CONTENTS_NO_DESK_TEXT =
  "This agent's context is worked out once its provider is known, which its first request records.";
export const TOOLS_MODEL_TEXT =
  "The provider then turns them into the text its model reads, in a form of its own that no request shows.";
export const COPY_ALL_TEXT = "Copy all";
export const ALL_KINDS_TEXT = "All";
export const FOLD_TEXT = "Fold";
export const OFF_NOTE_TEXT = "Left out of the next request, each for the reason beside it.";
export const ARRIVING_NOTE_TEXT =
  "The reply as it arrives. Once it ends it joins the messages, and the next request sends it.";
export const WITHHELD_TEXT =
  "(The provider withheld this reasoning's text. It is sent back as it came, with its signature.)";
export const CONTENTS_FOOT_TEXT =
  "This is the text the harness hands the provider. Each provider wraps it in its own form; the Inspector shows the bytes as sent.";
export const OPEN_INSPECTOR_TEXT = "Open the Inspector";
export const NONE_SENT_TEXT = "Nothing of it is sent with the next request.";
export const EMPTY_ENTRY_TEXT = "It holds no text.";
export const NOTHING_ARRIVED_TEXT = "Nothing of it has arrived yet.";
export const NOTHING_ARRIVING_TEXT = "No reply is arriving now.";
export const NOTHING_OF_KIND_TEXT = "The next request sends nothing of this kind.";
export const SUMMARY_GROUP_TEXT = "In place of earlier turns";
export const START_GROUP_TEXT = "Before the first prompt sent";

/** Where the tools' text was read: the newest request, or the harness's own list, and why. */
export function toolsFromText(from: ToolsText["from"]): string {
  if (from.kind === "request") {
    return `As request ${from.request} sent them, the agent's newest: each tool's JSON as the provider was given it, re-indented for reading. The next request sends the same list.`;
  }
  return from.why === "none_sent"
    ? "No request has been sent yet, so this is the harness's own list; the provider is sent each tool in its own form."
    : "The tools changed after the newest request, so this is the harness's own list; the next request sends each in the provider's form.";
}

/** A part's name, without its count, for the reader's heading. */
export function partTitleText(part: ContentsPart): string {
  return PART_TITLES[part] ?? part;
}

/** How much of the window the next request fills: its tokens, of the window when one is listed. */
export function windowLineText(fill: Fill): string {
  return fill.window === undefined
    ? `~${numberText(fill.used)} tokens · no window listed`
    : `~${numberText(fill.used)} of ${numberText(fill.window)} tokens · ${partShareText(fill.used, fill.window)}`;
}

/** Where the sizes come from, in one line under the bar. */
export function rateLineText(rate: Rate): string {
  return rate.from === undefined
    ? `reckoned at ${CHARS_PER_TOKEN} characters a token until a request is counted`
    : `1 token ≈ ${(1 / rate.perCharacter).toFixed(1)} characters, from the newest count`;
}

/** A number of characters, its digits grouped: 17,410 characters. */
export function charactersText(characters: number): string {
  return `${numberText(characters)} ${characters === 1 ? "character" : "characters"}`;
}

/** What a part's things are called: tools, the system prompt's parts, and else items. */
const PART_NOUNS: Record<string, string> = {
  tools: "tool",
  prompt: "part",
  agents_md: "part",
  memory: "part",
  summary: "summary",
};

/** The reader's figures for a part: how many things, their tokens, characters and share of the window. */
export function readerFiguresText(part: Part<string>, window: number | undefined): string {
  const share =
    window === undefined ? "" : ` · ${partShareText(part.tokens, window)} of the window`;
  const noun = PART_NOUNS[part.kind] ?? "item";
  return `${countOf(part.count, noun)} · ~${numberText(part.tokens)} tokens · ${charactersText(part.characters)}${share}`;
}

/** A chip of the Messages filter: its kind and how many there are. */
export function kindChipText(kind: ContentsPart | "all", count: number): string {
  const title =
    kind === "all"
      ? ALL_KINDS_TEXT
      : ((PILES as Record<string, string>)[kind] ?? partTitleText(kind));
  return `${title} ${numberText(count)}`;
}

/** A heading in Messages: a turn, with the time its prompt was sent when the log has it. */
export function groupHeadingText(heading: Group["heading"], time: number | undefined): string {
  if (heading.kind === "summary") return SUMMARY_GROUP_TEXT;
  if (heading.kind === "start") return START_GROUP_TEXT;
  return time === undefined ? `Turn ${heading.number}` : `Turn ${heading.number} · ${clock(time)}`;
}

/** What an entry of the messages is. */
export function entryLabelText(entry: MessageEntry): string {
  switch (entry.shape) {
    case "prompt":
      return entry.marks.some(({ kind }) => kind === "from_file") ? "The harness" : "You";
    case "reasoning":
      return "Reasoning";
    case "text":
      return "Reply";
    case "call":
      return `Tool call · ${entry.tool ?? ""}`;
    case "result":
      return `Result · ${entry.tool ?? ""}`;
    case "summary":
      return "Summary";
    default:
      return "Other";
  }
}

/** Something said about an entry beside its text. */
export function entryMarkText(mark: EntryMark): string {
  switch (mark.kind) {
    case "edited":
      return "edited";
    case "rationed":
      return `rationed by ${mark.by}`;
    case "from_file":
      return `from ${mark.file}.md`;
    case "failed":
      return "failed";
    case "signed":
      return "signed";
    case "relief":
      return "made inside the turn";
  }
}

/** The button that opens a folded text whole. */
export function showAllText(lines: number, characters: number): string {
  return `Show all · ${countOf(lines, "line")}, ${charactersText(characters)}`;
}

/** What the reader says of the room relief keeps, and of the free space: neither holds any text. */
export function roomText(part: "kept" | "free", tokens: number, window: number): string {
  const share = `${numberText(tokens)} tokens, ${partShareText(tokens, window)} of the window`;
  return part === "kept"
    ? `${share}. Relief keeps this room free below the window: once the context grows into it, the harness summarizes the turn so far (ADR-0044). No text is in it.`
    : `${share}. What the next requests can still grow into before they reach relief's room. No text is in it.`;
}

// --- Settings (ADR-0049) ---

export const SETTINGS_LOADING_TEXT = "Reading the settings…";

/** The sheet's groups, each a heading and its settings in order. */
export const SETTING_GROUPS: readonly {
  readonly heading: string;
  /** Beside the heading, when its settings wait for the next start (ADR-0049, decision 5). */
  readonly note?: string;
  /** Under the heading, what to know before setting the group up. */
  readonly about?: string;
  readonly names: readonly SettingName[];
}[] = [
  {
    heading: "Anthropic",
    // The Admin API answers an organization only (ADR-0056, the probe's note).
    about:
      "The admin key lets Usage read what the organization spent this month. Only an organization can make one: an individual account must be made an organization first, in the Console.",
    names: ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "ANTHROPIC_THINKING", "ANTHROPIC_ADMIN_KEY"],
  },
  {
    heading: "OpenAI-compatible endpoint",
    names: ["OPENAI_BASE_URL", "OPENAI_API_KEY"],
  },
  {
    heading: "Google Gemini",
    // Google's terms for unpaid use (ADR-0052, decision 8).
    about:
      "On a free key, Google may use what is sent, your code among it, to improve its products.",
    names: ["GEMINI_API_KEY", "GEMINI_BASE_URL"],
  },
  {
    heading: "Limits",
    names: [
      "TRANSPARENTTY_MAX_ROUNDS",
      "TRANSPARENTTY_SILENCE_SECONDS",
      "TRANSPARENTTY_COMMAND_SECONDS",
      "TRANSPARENTTY_SEARCH_SECONDS",
      "TRANSPARENTTY_RESULT_CHARS",
    ],
  },
  {
    heading: "Folders",
    note: "requires restart",
    names: [
      "TRANSPARENTTY_SESSIONS_DIR",
      "TRANSPARENTTY_PROMPTS_DIR",
      "TRANSPARENTTY_PROFILES_DIR",
      "TRANSPARENTTY_MEMORY_DIR",
    ],
  },
];

export const SETTING_LABELS: Readonly<Record<SettingName, string>> = {
  ANTHROPIC_API_KEY: "API key",
  ANTHROPIC_BASE_URL: "Address",
  ANTHROPIC_THINKING: "Reasoning",
  ANTHROPIC_ADMIN_KEY: "Admin key",
  OPENAI_BASE_URL: "Address",
  OPENAI_API_KEY: "API key",
  GEMINI_API_KEY: "API key",
  GEMINI_BASE_URL: "Address",
  TRANSPARENTTY_MAX_ROUNDS: "Rounds per prompt",
  TRANSPARENTTY_SILENCE_SECONDS: "Silence, seconds",
  TRANSPARENTTY_COMMAND_SECONDS: "Command, seconds",
  TRANSPARENTTY_SEARCH_SECONDS: "Search, seconds",
  TRANSPARENTTY_RESULT_CHARS: "Result, characters",
  TRANSPARENTTY_SESSIONS_DIR: "Sessions",
  TRANSPARENTTY_PROMPTS_DIR: "Prompts",
  TRANSPARENTTY_PROFILES_DIR: "Profiles",
  TRANSPARENTTY_MEMORY_DIR: "Memory",
};

/** What a setting left unset means, where its default is not one value. */
const UNSET_TEXT: Readonly<Partial<Record<SettingName, string>>> = {
  ANTHROPIC_API_KEY: "not set: Anthropic is off",
  ANTHROPIC_BASE_URL: "Anthropic's own",
  ANTHROPIC_ADMIN_KEY: "not set: no month's spend in Usage",
  OPENAI_BASE_URL: "not set: the endpoint is off",
  OPENAI_API_KEY: "not set: none is sent",
  GEMINI_API_KEY: "not set: Gemini is off",
  GEMINI_BASE_URL: "Google's own",
  TRANSPARENTTY_MAX_ROUNDS: "no limit",
  TRANSPARENTTY_SILENCE_SECONDS: "60 for Anthropic and Gemini, 300 for the endpoint",
};

/** A setting's value as the sheet shows it: the value; a secret as set, never its value; or what unset means. */
export function settingValueText(setting: ListedSetting): string {
  const unset = UNSET_TEXT[setting.name] ?? "not set";
  if (setting.secret === true) {
    if (setting.source === "default") return unset;
    return setting.ends === undefined ? "set" : `set · ends …${setting.ends}`;
  }
  return setting.value ?? unset;
}

/** Where a value comes from, in a word beside it. */
export const SETTING_SOURCES: Readonly<Record<SettingSource, string>> = {
  file: "settings.json",
  environment: "environment",
  default: "default",
};

/** A setting's row on hover: its name in the environment and the file, and where its value comes from. */
export function settingTitleText(setting: ListedSetting): string {
  const from = {
    file: "from the settings file",
    environment: "from the environment, which wins over the settings file",
    default: "not set: its default",
  }[setting.source];
  return `${setting.name}, ${from}`;
}

/** Under the settings: the file they are kept in, and how the environment stands over it. */
export function settingsFileText(file: string | undefined): string {
  if (file === undefined)
    return "There is no settings file: neither XDG_CONFIG_HOME nor HOME is set.";
  return `Kept in ${file}, which only you can read once it is saved from here. A value set in the environment wins over the file's.`;
}

export const SAVE_SETTINGS_TEXT = "Save";
export const CLEAR_SETTING_TEXT = "Clear";
export const KEEP_SETTING_TEXT = "Keep in file";
export const ALSO_FILED_TEXT = "also in the file";
/** Beside a setting saved since the agent started that waits for its next start: a folder. */
export const PENDING_SETTING_TEXT = "saved · requires restart";
export const SETTINGS_SAVED_TEXT =
  "Saved. Providers and limits apply now; the folders require a restart.";

/** The recording switch in a panel's head (ADR-0051). */
export const RECORDING_ON_TEXT = "● Recording";
export const RECORDING_OFF_TEXT = "Recording off";
export const RECORDING_ON_TITLE =
  "Stop recording: nothing that begins from now on is added to this panel, and what is arriving is cut where it stands";
export const RECORDING_OFF_TITLE = "Record again: what begins from now on is added to this panel";

/** The row limit in a list panel's head (ADR-0051). */
export const LIMIT_LABEL = "Show newest";

export function limitText(limit: number | "all"): string {
  return limit === "all" ? "All" : numberText(limit);
}

/**
 * What the Events panel holds: its rows, and while it records, how many
 * events the log holds. Off, it takes in nothing, so a count of the log
 * would only be where it stood.
 */
export function eventsHeadText(rows: number, inLog: number | undefined): string {
  const held = `${numberText(rows)} ${rows === 1 ? "row" : "rows"}`;
  return inLog === undefined ? held : `${held} · ${numberText(inLog)} events in the log`;
}

/** The note above a list that draws only its newest rows. */
export function olderRowsText(older: number, noun: string): string {
  return `${numberText(older)} older ${older === 1 ? noun : `${noun}s`} not drawn. Show more with ${LIMIT_LABEL}; the session's file holds every event.`;
}

/** A stretch of the log a panel did not record, or is not recording now; `events` counts a closed one. */
export function gapText(
  gap: { readonly from: number; readonly to: number | undefined },
  events: number,
): string {
  if (gap.to === undefined) {
    const since = gap.from === 1 ? "" : ` since event ${numberText(gap.from)}`;
    return `Recording is off${since}: nothing more is added to this panel until you switch it on.`;
  }
  const count = `${numberText(events)} ${events === 1 ? "event" : "events"}`;
  return `Recording was off from event ${numberText(gap.from)} to ${numberText(gap.to)}: ${count} not recorded.`;
}

/**
 * A gap in a list that names what it left out in its own entries, for a gap
 * that has closed: "Recording was off from event 46,711 to 50,920: 2 requests
 * were sent then and are not shown."
 */
export function listGapText(
  gap: { readonly from: number; readonly to: number | undefined },
  count: number,
  noun: string,
  verb: string,
): string {
  if (gap.to === undefined) return gapText(gap, 0);
  const span = `Recording was off from event ${numberText(gap.from)} to ${numberText(gap.to)}`;
  if (count === 0) return `${span}.`;
  const one = count === 1;
  return `${span}: ${numberText(count)} ${one ? noun : `${noun}s`} ${one ? "was" : "were"} ${verb} then and ${one ? "is" : "are"} not shown.`;
}

/** An entry that was still arriving when recording stopped. */
export const STOPPED_HERE_TEXT = "Recording stopped here; the rest was not recorded.";
export const STOPPED_CALL_TEXT = "recording stopped";

/** The Monitor while its recording is off: since when, or since it opened. */
export function monitorOffText(since: number | undefined): string {
  return since === undefined
    ? "Recording is off. Switch it on to see every agent live."
    : `Recording off since ${secondsClock(since)}: this is how things stood then.`;
}

/** A run of pieces of something arriving, folded into one row of the Events panel (ADR-0051). */
export function piecesText(run: PiecesRow): string {
  return `▸ ${numberText(run.count)} pieces: ${kindsText(run)}`;
}

/** A run of pieces opened: how many, which events, over how long, and of what. */
export function piecesDetailText(run: PiecesRow): string {
  const span = durationText(run.lastTime - run.firstTime);
  return `${numberText(run.count)} events in a row, ${numberText(run.first)} to ${numberText(run.last)}, over ${span}: ${kindsText(run)}. The Inspector shows a response's raw stream, and the Agent panel the reply.`;
}

function kindsText({ kinds }: PiecesRow): string {
  return Object.entries(kinds)
    .map(([kind, count]) => `${numberText(count)} ${kind}`)
    .join(", ");
}
