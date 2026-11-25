/**
 * The desk: what the next request will hold, computed from the event log.
 *
 * The desk is sorted into piles by kind: what the user said, the model's
 * reasoning, its replies. A pile shows what takes up the room; the order the
 * items are sent in is kept inside each pile, and whole in `sent`, with the
 * summaries sent in place of turns, which lie on no pile.
 *
 * Nothing here was sent. It is worked out in the page with the function the
 * agent uses when it builds a request (`selectContext`), from the same three
 * things: the history, what the user threw away, and the provider's policy
 * for reasoning. So the desk cannot disagree with what is then sent
 * (ADR-0018, ADR-0019, ADR-0020).
 *
 * Like the other view models this is a fold and holds no display text.
 */

import type {
  AgentEvent,
  Answerer,
  EditedItem,
  EventId,
  ProviderOffer,
  RefusedPart,
  SystemPart,
  ToolListing,
} from "../../src/core/agent-event.ts";
import {
  applyCacheEvent,
  type CacheLifetime,
  type CacheMarker,
  type CachePreview,
  type CacheRequests,
  itemKey,
  NO_CACHE_REQUESTS,
  previewCache,
} from "../../src/core/cache.ts";
import {
  applyHistoryEvent,
  EMPTY_HISTORY,
  firstConversation,
  type History,
  type HistoryBlock,
  hasMemory,
  lineOf,
  type Message,
  systemKey,
  toolsOfferedIn,
} from "../../src/core/history.ts";
import type { ReasoningPolicy } from "../../src/core/reasoning.ts";
import {
  applyEditEvent,
  type ContextEdits,
  type EditRecord,
  EMPTY_EDIT_RECORD,
  editsIn,
  isEditable,
  type OmissionReason,
  selectContext,
  type Version,
} from "../../src/core/selection.ts";
import {
  applySummaryEvent,
  NO_SUMMARIES,
  type Relief,
  reliefIn,
  type Summary,
  type SummaryState,
  summariesIn,
} from "../../src/core/summary.ts";
import { sizeOfTool } from "./tools.ts";

export type DeskView = {
  readonly history: History;
  /** What was thrown away, in every conversation, and what each call sent. */
  readonly edits: EditRecord;
  /** The providers the run can ask, as the log put them on record. Empty in a log that does not say. */
  readonly providers: readonly ProviderOffer[];
  /**
   * The policy of the provider that was asked last, as its model call
   * recorded it: what the desk applies in a log that names no providers.
   * `undefined` before any call.
   */
  readonly reasoning: ReasoningPolicy | undefined;
  /** For each prompt, the first model call that was made for it. */
  readonly calls: ReadonlyMap<EventId, EventId>;
  /** For each model call, the prompt it was made for: a prompt that used tools has a call per round. */
  readonly promptOf: ReadonlyMap<EventId, EventId>;
  /** The tools of the run, as `tools_available` recorded them; an agent's memory tool is offered only where there is a memory. */
  readonly tools: readonly ToolListing[];
  /** The requests that asked for the cache and were counted, for the preview (ADR-0031). */
  readonly cache: CacheRequests;
  /** Each rationing call's model, by its `ration_started` id, and each edit a rationing made, by the edit's id (ADR-0032). */
  readonly rationers: ReadonlyMap<EventId, string>;
  readonly rationed: ReadonlyMap<EventId, string>;
  /** The summaries in force and the pins, so the desk sends what the agent will (ADR-0032). */
  readonly summaries: SummaryState;
};

export const EMPTY_DESK_VIEW: DeskView = {
  history: EMPTY_HISTORY,
  edits: EMPTY_EDIT_RECORD,
  providers: [],
  reasoning: undefined,
  calls: new Map(),
  promptOf: new Map(),
  tools: [],
  cache: NO_CACHE_REQUESTS,
  rationers: new Map(),
  rationed: new Map(),
  summaries: NO_SUMMARIES,
};

/** The view after one more event. An event that says nothing new returns the view it was given. */
export function applyDeskEvent(view: DeskView, event: AgentEvent): DeskView {
  const cache = applyCacheEvent(view.cache, event);
  const summaries = applySummaryEvent(view.summaries, event);
  const viewed =
    cache === view.cache && summaries === view.summaries ? view : { ...view, cache, summaries };
  return applyOwnEvent(viewed, event);
}

function applyOwnEvent(view: DeskView, event: AgentEvent): DeskView {
  if (event.kind === "providers_available") return { ...view, providers: event.providers };
  if (event.kind === "ration_started") {
    return { ...view, rationers: new Map(view.rationers).set(event.id, event.model) };
  }
  if (event.kind === "context_item_edited" && event.ration !== undefined) {
    const model = view.rationers.get(event.ration) ?? "";
    const rationed = new Map(view.rationed).set(event.id, model);
    const edits = applyEditEvent(view.edits, event);
    return { ...view, rationed, edits, history: applyHistoryEvent(view.history, event) };
  }
  // The history reads the tools too: reasoning written when others were offered is not sent (ADR-0027).
  if (event.kind === "tools_available") {
    return { ...view, tools: event.tools, history: applyHistoryEvent(view.history, event) };
  }
  if (event.kind === "model_call_started") {
    const { parent: prompt, reasoning } = event;
    const calls =
      prompt === undefined || view.calls.has(prompt)
        ? view.calls
        : new Map(view.calls).set(prompt, event.id);
    const promptOf =
      prompt === undefined ? view.promptOf : new Map(view.promptOf).set(event.id, prompt);
    // The history reads this event too: it is how a reply learns its conversation.
    return {
      ...view,
      reasoning,
      calls,
      promptOf,
      history: applyHistoryEvent(view.history, event),
    };
  }
  const history = applyHistoryEvent(view.history, event);
  const edits = applyEditEvent(view.edits, event);
  return history === view.history && edits === view.edits ? view : { ...view, history, edits };
}

/**
 * What an item is, which decides the pile it lies in: something the user
 * said, the model's reasoning, the model's reply, a tool call or its result,
 * which lie together since they are sent together or not at all, or a block
 * of a kind the harness does not model.
 */
export type ItemKind = "you" | "reasoning" | "reply" | "tool_use" | "other";

/** The piles in the order they are laid out. */
const KINDS: readonly ItemKind[] = ["you", "reasoning", "reply", "tool_use", "other"];

/**
 * A tool the next request offers, as the run listed it, schema and all. It is
 * not an item of the history, so it cannot be thrown away. Its size is the
 * characters of its name, description and schema: each provider writes them
 * its own way, so this is not the bytes sent.
 */
export type OfferedTool = ToolListing & { readonly characters: number };

/** One item of the history: a prompt, or a block of a reply. Its id is what a removal names. */
export type DeskItem = {
  readonly id: EventId;
  readonly kind: ItemKind;
  readonly role: Message["role"];
  readonly block: HistoryBlock;
  /** How much text it holds, which is what its tile is sized by: its edited version's when it has one. */
  readonly characters: number;
  /** The edited version in force, which the next request sends in its place (ADR-0024). */
  readonly version?: Version;
  /** The model that rationed it, when the version in force is a rationing's (ADR-0032). */
  readonly rationedBy?: string;
  /** The prompt file its text is from, when the harness added it (ADR-0043). */
  readonly fromFile?: string;
};

/** The items of one kind that are on the desk, oldest first, and how much text they hold together. */
export type Pile = {
  readonly kind: ItemKind;
  readonly items: readonly DeskItem[];
  readonly characters: number;
};

/** An item that will not be sent, and why. */
export type OffItem = DeskItem & { readonly reason: OmissionReason };

/**
 * A summary the next request sends in place of what it stands for: of whole
 * turns (ADR-0032), or the relief made inside a turn (ADR-0044). It is not an
 * item of the history; its id is the one the request names it by.
 */
export type DeskSummary = {
  readonly kind: "summary";
  readonly id: EventId;
  readonly of: "turns" | "relief";
  readonly text: string;
  readonly characters: number;
};

/** One thing the next request's messages hold, in the order they are sent. */
export type SentEntry = DeskItem | DeskSummary;

export type Desk = {
  /** What will be sent, sorted into piles by kind. A kind with nothing on the desk has no pile. */
  readonly piles: readonly Pile[];
  /** What will not, in the order the history has it. */
  readonly off: readonly OffItem[];
  /** Everything the messages hold, in the order it is sent: the items and the summaries. */
  readonly sent: readonly SentEntry[];
  /** The summaries sent in place of turns, oldest first; they lie on no pile. */
  readonly summaries: readonly DeskSummary[];
  /** How many items are on the desk, and how many characters they hold together. */
  readonly items: number;
  readonly characters: number;
  /** The tools the next request offers, beside the items, in the order they are offered. */
  readonly offered: readonly OfferedTool[];
  /** The conversation's system prompt, part by part, as recorded when it started (ADR-0030). */
  readonly told: readonly SystemPart[];
  /** The project's files that were there when it started but were not read, and why. */
  readonly refused: readonly RefusedPart[];
  /** What the next request will likely read from the cache and write to it (ADR-0031); absent with nothing to go by. */
  readonly cache?: CachePreview;
  /** Where the conversation's last request asked the cache to keep its start, and for how long. */
  readonly markers?: { readonly after: readonly CacheMarker[]; readonly lifetime: CacheLifetime };
};

/**
 * The line the desk shows: the conversation the reader chose, or the first,
 * where a prompt that names none goes.
 */
function shownLine(view: DeskView, conversation?: EventId): History {
  return lineOf(view.history, conversation ?? firstConversation(view.history));
}

/** What was thrown away in that conversation, and what each call sent. */
function shownEdits(
  view: DeskView,
  conversation?: EventId,
): ContextEdits & { readonly summaries: readonly Summary[]; readonly relief?: Relief } {
  const shown = conversation ?? firstConversation(view.history);
  const summaries = shown === undefined ? [] : summariesIn(view.summaries, shown);
  // The relief in force too, so the desk sends what the agent will (ADR-0044).
  const relief = shown === undefined ? undefined : reliefIn(view.summaries, shown);
  return { ...editsIn(view.edits, shown), summaries, ...(relief === undefined ? {} : { relief }) };
}

/** The prompt a conversation started with, by name (ADR-0030): what a split of it keeps unless it names another. */
export function ownPromptOf(view: DeskView, conversation?: EventId): string | undefined {
  const shown = conversation ?? firstConversation(view.history);
  return shown === undefined ? undefined : view.history.systems.get(shown)?.prompt;
}

/** The provider that answers that conversation, as the run offered it, or else the first offered. */
export function answererOf(view: DeskView, conversation?: EventId): ProviderOffer | undefined {
  const shown = conversation ?? firstConversation(view.history);
  const named = shown === undefined ? undefined : view.history.answeredBy.get(shown);
  // A conversation may have any model its provider listed (ADR-0029): it keeps its own.
  const offer = view.providers.find(({ name }) => name === named?.provider);
  return offer === undefined || named === undefined
    ? view.providers[0]
    : { ...offer, model: named.model };
}

/**
 * How the provider that answers that conversation treats reasoning, and who
 * it is, which the agent's selection takes: the same rule and the same
 * answerer the agent will apply. In a log that names no providers, the rule
 * of the call made last. `undefined` when there is no rule to apply yet.
 */
function ruleFor(
  view: DeskView,
  conversation?: EventId,
):
  | {
      readonly reasoning: ReasoningPolicy;
      readonly asked?: Answerer;
      readonly system: string;
      readonly tools?: string;
    }
  | undefined {
  const offer = answererOf(view, conversation);
  // The system prompt the request goes with, so reasoning written under another is left out as the agent leaves it.
  const shown = conversation ?? firstConversation(view.history);
  const system = systemKey(
    shown === undefined ? undefined : view.history.systems.get(shown)?.parts,
  );
  // And the tools it offers, which differ where there is an agent's memory (ADR-0030, decision 8).
  const offered = toolsOfferedIn(view.history, shown);
  const keys = { system, ...(offered === undefined ? {} : { tools: offered }) };
  if (offer !== undefined) {
    return {
      reasoning: offer.reasoning,
      asked: { provider: offer.name, model: offer.model },
      ...keys,
    };
  }
  return view.reasoning === undefined ? undefined : { reasoning: view.reasoning, ...keys };
}

/** The desk as it stands. `undefined` while there is no rule for reasoning to apply. */
export function deskOf(
  view: DeskView,
  conversation?: EventId,
  now: number = Date.now(),
): Desk | undefined {
  const rule = ruleFor(view, conversation);
  const history = shownLine(view, conversation);
  const edits = shownEdits(view, conversation);
  if (rule === undefined) return undefined;
  const selection = selectContext(history, { ...edits, ...rule });
  const sent = new Set(selection.sent);
  const reasons = new Map(selection.omitted.map(({ id, reason }) => [id, reason]));

  const on: DeskItem[] = [];
  const off: OffItem[] = [];
  for (const message of history.messages) {
    for (const block of message.blocks) {
      // The same test the selection makes, so the tile shows the text that is sent.
      const version = isEditable(block) ? edits.edited?.get(block.id) : undefined;
      const item: DeskItem = {
        id: block.id,
        kind: kindOf(message.role, block),
        role: message.role,
        block,
        characters: version?.text.length ?? sizeOf(block),
        ...(version === undefined ? {} : { version }),
        ...rationedOf(view, version),
        ...(message.role === "user" && message.source === "harness" && message.prompt !== undefined
          ? { fromFile: message.prompt }
          : {}),
      };
      if (sent.has(block.id)) {
        on.push(item);
        continue;
      }
      // A block's own reason comes before its message's: it says more.
      const reason = reasons.get(block.id) ?? reasons.get(message.id);
      if (reason !== undefined) off.push({ ...item, reason });
    }
  }
  const piles = KINDS.map((kind): Pile => {
    const items = on.filter((item) => item.kind === kind);
    return { kind, items: kind === "tool_use" ? paired(items) : items, characters: total(items) };
  }).filter(({ items }) => items.length > 0);
  const summaries = summariesSent(edits);
  // The order the selection sends them in, summaries where they stand.
  const byId = new Map<EventId, SentEntry>([
    ...on.map((item) => [item.id, item] as const),
    ...summaries.map((summary) => [summary.id, summary] as const),
  ]);
  const ordered = selection.sent.flatMap((id) => {
    const entry = byId.get(id);
    return entry === undefined ? [] : [entry];
  });
  const offered = offeredIn(view, conversation).map((tool) => ({
    ...tool,
    characters: sizeOfTool(tool),
  }));
  const system = view.history.systems.get(conversation ?? firstConversation(view.history) ?? 0);
  const told = system?.parts ?? [];
  const refused = system?.refused ?? [];
  const cache = cacheOf(view, selection, conversation, now);
  const markers = markersOf(view, conversation ?? firstConversation(view.history));
  return {
    piles,
    off,
    sent: ordered,
    summaries,
    items: on.length,
    characters: total(on),
    offered,
    told,
    refused,
    ...(cache === undefined ? {} : { cache }),
    ...(markers === undefined ? {} : { markers }),
  };
}

/**
 * The tools a conversation's requests offer, as the turn picks them: an
 * agent's memory tool only where there is a memory (ADR-0030, decision 8), and
 * a tool that starts subagents only for an agent that is not one (ADR-0039,
 * decision 7).
 */
function offeredIn(view: DeskView, conversation: EventId | undefined): readonly ToolListing[] {
  const shown = conversation ?? firstConversation(view.history);
  const memory = hasMemory(view.history, shown);
  const subagent = shown !== undefined && view.history.bosses.has(shown);
  return view.tools.filter(
    (tool) => (memory || tool.memory !== true) && (!subagent || tool.delegates !== true),
  );
}

/** The summaries the selection sends: those of whole turns, then the relief in force, by the id it is sent under. */
function summariesSent(edits: {
  readonly summaries: readonly Summary[];
  readonly relief?: Relief;
}): DeskSummary[] {
  const entry = (id: EventId, of: DeskSummary["of"], text: string): DeskSummary => ({
    kind: "summary",
    id,
    of,
    text,
    characters: text.length,
  });
  const { summaries, relief } = edits;
  return [
    ...summaries.map(({ id, text }) => entry(id, "turns", text)),
    ...(relief === undefined ? [] : [entry(relief.version, "relief", relief.text)]),
  ];
}

/** The model that made an item's version in force, when a rationing made it. */
function rationedOf(
  view: DeskView,
  version: Version | undefined,
): { readonly rationedBy?: string } {
  const by = version === undefined ? undefined : view.rationed.get(version.id);
  return by === undefined ? {} : { rationedBy: by };
}

/** Where the conversation's last request that asked for the cache put its markers. */
function markersOf(view: DeskView, conversation: EventId | undefined): Desk["markers"] | undefined {
  const last = [...view.cache.asked].findLast(
    ([call]) => view.history.callsIn.get(call) === conversation,
  );
  if (last === undefined) return undefined;
  const [, { after, lifetime }] = last;
  return { after, lifetime };
}

/**
 * What a request the selection made would likely read from the cache and
 * write to it, set against the requests answered so far (ADR-0031, decision
 * 4). Nothing is sent: tokens are worked out from characters.
 */
function cacheOf(
  view: DeskView,
  selection: { readonly sent: readonly EventId[]; readonly edited: readonly EditedItem[] },
  conversation: EventId | undefined,
  now: number,
): CachePreview | undefined {
  const model = answererOf(view, conversation)?.model;
  if (model === undefined) return undefined;
  const shown = conversation ?? firstConversation(view.history);
  const parts = shown === undefined ? undefined : view.history.systems.get(shown)?.parts;
  const startOf = (system: string | undefined, tools: string | undefined) => `${system}\n${tools}`;
  const sizes = new Map(
    view.history.messages.flatMap(({ blocks }) => blocks.map((block) => [block.id, sizeOf(block)])),
  );
  const versions = new Map(selection.edited.map(({ item, version }) => [item, version]));
  const edits = shownEdits(view, conversation).edited;
  const tools = offeredIn(view, conversation);
  return previewCache(
    view.cache.answered,
    (call) => startOf(view.history.systemAt.get(call), view.history.toolsAt.get(call)),
    (key) => sizes.get(Number.parseInt(key, 10)) ?? 0,
    {
      model,
      start: startOf(systemKey(parts), toolsOfferedIn(view.history, shown)),
      sent: selection.sent.map((id) => itemKey(id, versions.get(id))),
      startCharacters:
        tools.reduce((sum, tool) => sum + sizeOfTool(tool), 0) +
        (parts ?? []).reduce((sum, { text }) => sum + (text.trim() === "" ? 0 : text.length), 0),
      itemCharacters: selection.sent.map((id) => edits?.get(id)?.text.length ?? sizes.get(id) ?? 0),
    },
    now,
  );
}

/**
 * Tool use in pairs: each call followed by its result, which the history
 * keeps in the next message. A result whose call is not on the desk comes last.
 */
function paired(items: readonly DeskItem[]): DeskItem[] {
  const results = new Map(
    items.flatMap((item) =>
      item.block.type === "tool_result" ? [[item.block.answers, item]] : [],
    ),
  );
  const pairs = items.flatMap((item) => {
    if (item.block.type !== "tool_call") return [];
    const result = results.get(item.id);
    results.delete(item.id);
    return result === undefined ? [item] : [item, result];
  });
  return [...pairs, ...results.values()];
}

function kindOf(role: Message["role"], block: HistoryBlock): ItemKind {
  if (block.type === "unrecognized") return "other";
  if (block.type === "tool_call" || block.type === "tool_result") return "tool_use";
  if (role === "user") return "you";
  return block.type === "thinking" ? "reasoning" : "reply";
}

function total(items: readonly DeskItem[]): number {
  return items.reduce((sum, { characters }) => sum + characters, 0);
}

/** An item as a node of a chain: on the desk, or off it for a reason. */
export type ChainNode = DeskItem & { readonly off: OmissionReason | undefined };

/**
 * Whether a conversation can be split after this item. Not after an item of
 * a reply still arriving: the agent refuses it, since what the split takes
 * over would still be changing. Anything else can, an item off the desk
 * included; the new conversation then starts with it off.
 */
export function canSplitAfter(node: ChainNode): boolean {
  return node.off !== "arriving";
}

/**
 * Whether an item's text can be edited from the desk: a prompt, a reply's
 * text or a tool result (ADR-0024, decision 1), on the desk or thrown away by
 * the user. An item a rule left off is not sent whatever its text says.
 */
export function canEdit(node: ChainNode): boolean {
  return isEditable(node.block) && (node.off === undefined || node.off === "removed");
}

/**
 * Where one item sits in the conversation, by what was in view when things
 * were written. Both sides are in the order the items are sent.
 */
export type Chain = {
  readonly item: ChainNode;
  /** What was on the desk when the item was written. */
  readonly before: readonly ChainNode[];
  /** What was written with the item on the desk. */
  readonly after: readonly ChainNode[];
};

/**
 * The chain of the item with this id, or `undefined` when the history holds
 * no such item.
 *
 * The log records what every model call sent. So what a block of a reply was
 * written with is what its call sent, and the blocks of the same reply before
 * it. A prompt is treated the same way: it was sent with what its call sent
 * before it. What was written with an item is then every item that has it on
 * that list. Nothing here is worked out from the order of events.
 */
export function chainOf(
  view: DeskView,
  desk: Desk,
  id: EventId,
  conversation?: EventId,
): Chain | undefined {
  const nodes = new Map<EventId, ChainNode>();
  for (const item of desk.piles.flatMap(({ items }) => items))
    nodes.set(item.id, { ...item, off: undefined });
  for (const { reason, ...item } of desk.off) nodes.set(item.id, { ...item, off: reason });
  const item = nodes.get(id);
  if (item === undefined) return undefined;

  // For every item of the history, in its order, the ids of what was in view when it was written.
  const inView = new Map<EventId, readonly EventId[]>();
  for (const message of shownLine(view, conversation).messages) {
    const call = message.role === "user" ? view.calls.get(message.id) : message.call;
    const sent = (call === undefined ? undefined : view.edits.sentByCall.get(call)) ?? [];
    message.blocks.forEach((block, at) => {
      // A prompt is on its own call's list: what stood before it there was in view.
      const own = sent.indexOf(block.id);
      const earlier = own === -1 ? sent : sent.slice(0, own);
      inView.set(block.id, [...earlier, ...message.blocks.slice(0, at).map((held) => held.id)]);
    });
  }
  const known = (ids: readonly EventId[]): ChainNode[] =>
    ids.flatMap((held) => {
      const node = nodes.get(held);
      return node === undefined ? [] : [node];
    });
  const after = [...inView].flatMap(([other, list]) => (list.includes(id) ? [other] : []));
  return { item, before: known(inView.get(id) ?? []), after: known(after) };
}

/**
 * A chain cut down to the items nearest the chosen one on each side, with how
 * many were left out. Late in a conversation an item was written with
 * everything before it, and the graph is meant to stay a few lines tall.
 */
export function nearestOf(
  chain: Chain,
  limit: number,
): { before: readonly ChainNode[]; earlier: number; after: readonly ChainNode[]; later: number } {
  const earlier = Math.max(0, chain.before.length - limit);
  const later = Math.max(0, chain.after.length - limit);
  return {
    before: chain.before.slice(earlier),
    earlier,
    after: chain.after.slice(0, limit),
    later,
  };
}

/**
 * Something the user is about to do to the desk: throw items away or put them
 * back, give an item a new text, or put its original back.
 */
export type Change =
  | { readonly kind: "remove" | "restore" | "revert"; readonly items: readonly EventId[] }
  | { readonly kind: "edit"; readonly items: readonly EventId[]; readonly text: string };

/** The id of an edit not yet made. The log numbers its events from 1, so no event has it. */
const NOT_YET_RECORDED = 0;

/** What a change does to the desk beyond the items it names. */
export type Cost = {
  /** Items that are on the desk now and would not be after the change. */
  readonly lost: readonly EventId[];
  /** Items that are off the desk now and would be on it after the change. */
  readonly regained: readonly EventId[];
  /** What the next request would likely read and write without the change, and with it (ADR-0031). */
  readonly cache?: { readonly before: CachePreview; readonly after: CachePreview };
};

/**
 * What a change would cost, worked out by making the selection twice: as
 * things stand, and with the change applied. Nothing is recorded or sent.
 * It is the agent's own selection, so the answer is what will happen.
 */
export function costOf(
  view: DeskView,
  change: Change,
  conversation?: EventId,
  at: number = Date.now(),
): Cost {
  const rule = ruleFor(view, conversation);
  const history = shownLine(view, conversation);
  const edits = shownEdits(view, conversation);
  if (rule === undefined) return { lost: [], regained: [] };
  const removed = new Set(edits.removed);
  const edited = new Map(edits.edited);
  for (const item of change.items) {
    if (change.kind === "remove") removed.add(item);
    else if (change.kind === "restore") removed.delete(item);
    // A version with an id no call has sent, so the rule sees the item changed.
    else if (change.kind === "edit") edited.set(item, { id: NOT_YET_RECORDED, text: change.text });
    else edited.delete(item);
  }
  const before = selectContext(history, { ...edits, ...rule });
  const after = selectContext(history, { ...edits, removed, edited, ...rule });
  const now = new Set(before.sent);
  const then = new Set(after.sent);
  const named = new Set(change.items);
  // The change's own new version has no id yet, so its key differs from every request's, as it will.
  const cacheNow = cacheOf(view, before, conversation, at);
  const cacheThen = cacheOf(view, after, conversation, at);
  return {
    lost: [...now].filter((id) => !then.has(id) && !named.has(id)),
    regained: [...then].filter((id) => !now.has(id) && !named.has(id)),
    ...(cacheNow === undefined || cacheThen === undefined
      ? {}
      : { cache: { before: cacheNow, after: cacheThen } }),
  };
}

/**
 * What a change that is being considered would do to an item: the item is
 * `going` off the desk, `returning` to it, `editing` or `reverting` to its
 * original because the user said so, or it is `falling` off or `returning`
 * because of what the change does to the rest.
 */
export type Fate = "going" | "falling" | "returning" | "editing" | "reverting";

/** What a change does to the items it names. */
const NAMED: Record<Change["kind"], Fate> = {
  remove: "going",
  restore: "returning",
  edit: "editing",
  revert: "reverting",
};

/** The fate of every item a change touches, by the item's id. */
export function fatesOf(change: Change, cost: Cost): ReadonlyMap<EventId, Fate> {
  const fates = new Map<EventId, Fate>();
  for (const item of change.items) fates.set(item, NAMED[change.kind]);
  for (const item of cost.lost) fates.set(item, "falling");
  for (const item of cost.regained) fates.set(item, "returning");
  return fates;
}

/**
 * The items of the turn an item belongs to that can still be thrown away: the
 * prompt and every block of its reply, leaving out what is already thrown
 * away and what is never sent, such as the blocks of a failed reply.
 */
export function turnOf(view: DeskView, id: EventId, conversation?: EventId): readonly EventId[] {
  const { messages } = shownLine(view, conversation);
  const holder = messages.find(({ blocks }) => blocks.some((block) => block.id === id));
  if (holder === undefined) return [];
  // A turn is a prompt and every call made for it, a round each, with the results between them.
  const prompt =
    holder.role === "user"
      ? holder.id
      : holder.call === undefined
        ? undefined
        : view.promptOf.get(holder.call);
  const ofTurn = (call: EventId | undefined) =>
    call !== undefined && prompt !== undefined && view.promptOf.get(call) === prompt;
  const { removed } = shownEdits(view, conversation);
  return messages
    .filter((message) => {
      if (message.role === "user") return message.id === prompt;
      if (message.role === "tool") return ofTurn(message.call);
      return ofTurn(message.call) && message.outcome.status === "completed";
    })
    .flatMap(({ blocks }) => blocks.map((block) => block.id))
    .filter((item) => !removed.has(item));
}

/** The text a block holds: a call's input. A block the harness does not model holds none it can show a size for. */
function sizeOf(block: HistoryBlock): number {
  if (block.type === "unrecognized") return 0;
  return block.type === "tool_call" ? block.input.length : block.text.length;
}

/**
 * How large an item's tile is drawn: how wide it wants to be, in pixels, and
 * how many lines of its text it shows. Both grow with the text and stop at a
 * limit, so a very long item is the largest thing on the desk without
 * covering it. An item at the limit also takes whatever room is left beside
 * it; a smaller one keeps its own size, so a short prompt stays small.
 */
export function tileShape(characters: number): { basis: number; lines: number; fills: boolean } {
  const basis = Math.min(WIDEST, NARROWEST + Math.round(characters * 0.4));
  return {
    basis,
    lines: Math.min(10, Math.max(2, Math.ceil(characters / 160))),
    fills: basis === WIDEST,
  };
}

/** The widths, in pixels, of the smallest tile, which still has to hold its heading, and of the largest. */
const NARROWEST = 140;
const WIDEST = 640;
