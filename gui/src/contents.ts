/**
 * The Context panel's view model (ADR-0053): the text each part of an
 * agent's next request holds, as the harness hands it to the provider. The
 * parts are the desk's, as the Monitor's bar draws them (ADR-0047), so a
 * click on a piece of that bar lands on the text it stands for.
 *
 * Pure, and holds no display text: the panel draws it.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import type { OmissionReason } from "../../src/core/selection.ts";
import type { SentContext } from "./context.ts";
import { inConversation } from "./conversations.ts";
import type { Desk, DeskItem, ItemKind, OfferedTool, SentEntry } from "./desk.ts";
import type { ContextFolds, Fill, MessagesKind, Part, PartKind } from "./fill.ts";
import { blockText } from "./text.ts";

/** What the panel can be opened at: a part of the bar, a kind of message, what is not sent, or the room around them. */
export type ContentsPart = PartKind | MessagesKind | "off" | "kept" | "free";

/** The kinds Messages can be narrowed to, in the order its chips show them. */
export const MESSAGE_KINDS: readonly (ItemKind | "summary")[] = [
  "you",
  "reasoning",
  "reply",
  "tool_use",
  "summary",
  "other",
];

/** What one entry of the messages is, which its label says. */
export type Shape = "prompt" | "reasoning" | "text" | "call" | "result" | "summary" | "other";

/** Something said about an entry beside its text. */
export type Mark =
  | { readonly kind: "edited" }
  | { readonly kind: "rationed"; readonly by: string }
  | { readonly kind: "from_file"; readonly file: string }
  | { readonly kind: "failed" }
  | { readonly kind: "signed" }
  | { readonly kind: "relief" };

/** One thing the messages hold, its text as it is sent. */
export type MessageEntry = {
  readonly id: EventId;
  readonly kind: ItemKind | "summary";
  readonly shape: Shape;
  /** A call's or a result's tool. */
  readonly tool?: string;
  readonly text: string;
  readonly marks: readonly Mark[];
};

/** A run of entries under one heading: a turn, from its prompt on, or a summary of earlier turns. */
export type Group = {
  readonly heading:
    | { readonly kind: "turn"; readonly number: number; readonly prompt: EventId }
    | { readonly kind: "summary" }
    | { readonly kind: "start" };
  readonly entries: readonly MessageEntry[];
};

/** An entry that will not be sent, and why. */
export type OffEntry = MessageEntry & { readonly reason: OmissionReason };

/** The entry a desk item or a summary makes. */
export function entryOf(entry: SentEntry): MessageEntry {
  if (entry.kind === "summary") {
    const marks: Mark[] = entry.of === "relief" ? [{ kind: "relief" }] : [];
    return { id: entry.id, kind: "summary", shape: "summary", text: entry.text, marks };
  }
  return itemEntry(entry);
}

function itemEntry(item: DeskItem): MessageEntry {
  const { block } = item;
  const marks: Mark[] = [];
  if (item.version !== undefined) {
    marks.push(
      item.rationedBy === undefined
        ? { kind: "edited" }
        : { kind: "rationed", by: item.rationedBy },
    );
  }
  if (item.fromFile !== undefined) marks.push({ kind: "from_file", file: item.fromFile });
  if (block.type === "thinking" && block.providerMetadata !== undefined)
    marks.push({ kind: "signed" });
  if (block.type === "tool_result" && block.failed) marks.push({ kind: "failed" });
  const tool = block.type === "tool_call" || block.type === "tool_result" ? block.name : undefined;
  return {
    id: item.id,
    kind: item.kind,
    shape: shapeOf(item),
    ...(tool === undefined ? {} : { tool }),
    text: item.version?.text ?? blockText(block),
    marks,
  };
}

function shapeOf({ role, block }: DeskItem): Shape {
  switch (block.type) {
    case "thinking":
      return "reasoning";
    case "tool_call":
      return "call";
    case "tool_result":
      return "result";
    case "unrecognized":
      return "other";
    default:
      return role === "user" ? "prompt" : "text";
  }
}

/** A prompt the user wrote, which begins a turn; a message the harness added does not. */
function isPrompt(item: DeskItem): boolean {
  return item.role === "user" && item.kind === "you" && item.fromFile === undefined;
}

/**
 * The messages in the order sent, narrowed to one kind or not, under their
 * headings. A turn is numbered among every prompt the desk knows, those
 * summarized away included, so its number holds as turns are summarized.
 */
export function groupsOf(desk: Desk, kind: ItemKind | "summary" | "all"): readonly Group[] {
  const prompts = [...desk.sent, ...desk.off]
    .flatMap((entry) => (entry.kind !== "summary" && isPrompt(entry) ? [entry.id] : []))
    .sort((a, b) => a - b);
  const number = new Map(prompts.map((id, index) => [id, index + 1]));
  const groups: { heading: Group["heading"]; entries: MessageEntry[] }[] = [];
  for (const sent of desk.sent) {
    const begins =
      sent.kind === "summary"
        ? sent.of === "turns"
          ? { kind: "summary" as const }
          : undefined
        : isPrompt(sent)
          ? { kind: "turn" as const, number: number.get(sent.id) ?? 0, prompt: sent.id }
          : undefined;
    if (begins !== undefined || groups.length === 0) {
      groups.push({ heading: begins ?? { kind: "start" }, entries: [] });
    }
    const entry = entryOf(sent);
    if (kind === "all" || entry.kind === kind) groups.at(-1)?.entries.push(entry);
  }
  return groups.filter(({ entries }) => entries.length > 0);
}

/** How many entries of each kind the messages hold, for the chips. */
export function kindCounts(desk: Desk): ReadonlyMap<ItemKind | "summary", number> {
  const counts = new Map<ItemKind | "summary", number>();
  for (const entry of desk.sent) counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
  return counts;
}

/** The kind Messages shows when the panel is opened at a part: all, for Messages itself. */
export function filterOf(part: ContentsPart): ItemKind | "summary" | "all" | undefined {
  if (part === "messages") return "all";
  return (MESSAGE_KINDS as readonly string[]).includes(part)
    ? (part as ItemKind | "summary")
    : undefined;
}

/** What will not be sent, a reply still arriving apart: that has a view of its own. */
export function offOf(desk: Desk): readonly OffEntry[] {
  return desk.off
    .filter(({ reason }) => reason !== "arriving")
    .map((item) => ({ ...itemEntry(item), reason: item.reason }));
}

/** The reply arriving: its blocks so far, as the history holds them. */
export function arrivingOf(desk: Desk): readonly MessageEntry[] {
  return desk.off.filter(({ reason }) => reason === "arriving").map(itemEntry);
}

/** The part the panel opens at when none was chosen: the first that holds anything. */
export function firstPartOf(fill: Fill): ContentsPart {
  return fill.parts[0]?.kind ?? "messages";
}

/** A part's size, as the bar reckons it; `undefined` for the room, which holds no text, and for a part with nothing in it. */
export function partFigures(fill: Fill, part: ContentsPart): Part<string> | undefined {
  if (part === "off") return fill.off;
  return [...fill.parts, ...fill.messages].find(({ kind }) => kind === part);
}

/** One tool's text: its name, its JSON re-indented for reading, and its characters as sent. */
export type ToolText = {
  readonly name: string;
  readonly text: string;
  readonly characters: number;
};

/**
 * The Tools part's text, and where it was read: the agent's newest request,
 * each tool as its provider's reader read it back from the bytes sent; or,
 * before any request or once the list changed, the harness's own list.
 */
export type ToolsText = {
  readonly from:
    | { readonly kind: "request"; readonly request: EventId }
    | { readonly kind: "harness"; readonly why: "none_sent" | "changed" };
  readonly tools: readonly ToolText[];
};

/**
 * The tools as the provider is sent them. A conversation offers the same list
 * with every request, so the newest request's tools are the next one's, as
 * long as they name the same tools in the same order.
 */
export function toolsTextOf(
  offered: readonly OfferedTool[],
  newest: SentContext | undefined,
): ToolsText {
  const sent = newest?.items.filter(({ kind }) => kind === "tool") ?? [];
  const same =
    sent.length === offered.length && sent.every(({ name }, at) => name === offered[at]?.name);
  if (newest !== undefined && same) {
    const tools = sent.map(({ name, text }) => ({
      name: name ?? "",
      text: readable(text),
      characters: text.length,
    }));
    return { from: { kind: "request", request: newest.request }, tools };
  }
  const tools = offered.map(({ name, description, inputSchema, characters }) => ({
    name,
    text: JSON.stringify({ name, description, inputSchema }, null, 2),
    characters,
  }));
  return { from: { kind: "harness", why: sent.length === 0 ? "none_sent" : "changed" }, tools };
}

/** JSON re-indented for reading, as the Inspector shows a body; anything else as it is. */
function readable(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** The newest request an agent sent for its own turns, a summary's or a rationing's apart; `undefined` before one. */
export function newestRequestOf(
  folds: ContextFolds,
  conversation: EventId,
): SentContext | undefined {
  const inIt = inConversation(folds.view.history, conversation);
  return folds.contexts.list.findLast(
    ({ call }) => call !== undefined && inIt(call) && folds.totals.kinds.get(call) === "turn",
  );
}

/** The entries under their headings as one text to copy, each entry's text whole. */
export function groupsTextOf(groups: readonly Group[], heading: (group: Group) => string): string {
  return groups
    .map((group) => [heading(group), ...group.entries.map(({ text }) => text)].join("\n\n"))
    .join("\n\n");
}

/** How many lines a long text is folded to. */
export const FOLD_LINES = 12;
/** And how many characters at most, for a text of few, long lines. */
export const FOLD_CHARACTERS = 4_000;

/** A text cut to its first lines, and how many lines it has in all. */
export type Folded = { readonly text: string; readonly lines: number; readonly cut: boolean };

/** The start of a text, to draw it folded; the whole when it is short. */
export function foldedOf(text: string, lines = FOLD_LINES, characters = FOLD_CHARACTERS): Folded {
  const total = lineCount(text);
  let end = -1;
  for (let line = 0; line < lines; line++) {
    end = text.indexOf("\n", end + 1);
    if (end === -1) break;
  }
  const at = Math.min(end === -1 ? text.length : end, characters);
  return { text: text.slice(0, at), lines: total, cut: at < text.length };
}

/** How many lines a text has: one more than its line breaks. */
export function lineCount(text: string): number {
  let count = 1;
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) count++;
  return count;
}

/** When the event with this id happened, from a log in order of id; `undefined` when it is not there. */
export function timeOf(events: readonly AgentEvent[], id: EventId): number | undefined {
  let [low, high] = [0, events.length - 1];
  while (low <= high) {
    const middle = (low + high) >> 1;
    const event = events[middle];
    if (event === undefined) return undefined;
    if (event.id === id) return event.time;
    if (event.id < id) low = middle + 1;
    else high = middle - 1;
  }
  return undefined;
}
