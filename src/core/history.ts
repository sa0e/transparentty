/**
 * The conversation so far, worked out from the event log (ADR-0013).
 *
 * The log is the only record. The history is a reading of it, as a fold:
 *
 *   events.reduce(applyHistoryEvent, EMPTY_HISTORY)
 *
 * It is the record of what was said, not what is sent to a model. A reply
 * that failed or was cut off stays in it as far as it arrived, marked as
 * failed, and one that was cancelled stays the same way, marked as cancelled.
 * Which of these messages go into the next request is decided in a
 * step of its own.
 *
 * A reply's events name the model call they belong to as their parent
 * (ADR-0014), and that is what holds a reply together here: events of two
 * calls may arrive mixed, and each still goes to its own reply. Events that
 * name no call are taken to belong to one reply, in the order the log has them.
 *
 * One log can hold more than one conversation (ADR-0021). A prompt names its
 * conversation as its parent, and a reply belongs to the conversation of the
 * prompt its call was made for. The fold reads the whole log; `lineOf` gives
 * the messages of one conversation, which is what a request is built from.
 *
 * The tools a reply asks for are run, and their results are a message of
 * their own, with the role `tool`, that follows the reply (ADR-0023). A run
 * names the model call whose reply asked as its parent, and that is what
 * puts its result in the right message.
 */

import { applyStreamEvent, EMPTY_DRAFT, type ReplyDraft } from "./accumulator.ts";
import type {
  Agent,
  AgentEvent,
  Answerer,
  ConversationOrigin,
  ErrorDescription,
  EventId,
  PromptSource,
  RefusedPart,
  SystemPart,
  ToolListing,
  UsageReport,
} from "./agent-event.ts";
import { type CacheLifetime, DEFAULT_LIFETIME } from "./cache.ts";
import type { Effort } from "./effort.ts";
import type { AssistantBlock, StopKind } from "./reply.ts";

/**
 * What became of a call the model made, as the history holds it. `answers` is
 * the id of the call's block, and `callId` the provider's id for the call,
 * which the result is sent with. A call that was not run to its end has a
 * result too, written here, saying why: the model then sees what became of
 * every call it made, and Anthropic, which refuses a call without its result,
 * takes the next request.
 */
export type ToolResultBlock = {
  readonly type: "tool_result";
  readonly answers: EventId;
  readonly callId: string;
  readonly name: string;
  readonly text: string;
  readonly failed: boolean;
  /** What became of the run: it ended, failed, was stopped, never ran, or was denied. */
  readonly ended: "done" | "failed" | "cancelled" | "not_run" | "denied";
};

/**
 * One piece of a message. Its `id` is the id of the event that started it: a
 * prompt's `prompt_submitted` event, a reply block's `block_start` event, or
 * the event that ended a run or skipped it, for a result. The id never
 * changes, and no two blocks share one.
 */
export type HistoryBlock = (AssistantBlock | ToolResultBlock) & { readonly id: EventId };

/** What became of a reply. `arriving` means its events are still coming in. */
export type ReplyOutcome =
  | { readonly status: "arriving" }
  | {
      readonly status: "completed";
      readonly stop: StopKind;
      readonly stopReason: string;
      readonly usage: UsageReport;
    }
  /** No whole reply was obtained. The message holds what had arrived, which may be nothing. */
  | { readonly status: "failed"; readonly error: ErrorDescription }
  /** The reply was stopped on request. `by` is the id of the `cancel_requested` event. */
  | { readonly status: "cancelled"; readonly by: EventId };

/**
 * A prompt, or a message the harness added (ADR-0043). Its id is that of its
 * `prompt_submitted` or `harness_message_sent` event, and its one block has
 * the same id.
 */
export type UserMessage = {
  readonly role: "user";
  readonly id: EventId;
  readonly blocks: readonly HistoryBlock[];
  readonly source: PromptSource | "harness";
  /** For a message the harness added, the prompt file its text is from. */
  readonly prompt?: string;
  /** The conversation it was said in: the id of a `conversation_started` event. Absent when the prompt named none. */
  readonly conversation?: EventId;
};

/**
 * A reply, whole or not. Its id is that of the first event recorded for it:
 * its first `reply` event, or the event of its outcome when nothing arrived
 * before that.
 */
export type AssistantMessage = {
  readonly role: "assistant";
  readonly id: EventId;
  /**
   * The model call the reply came from: the id of its `model_call_started`
   * event, which in turn names the prompt. Absent when the reply's events
   * name no call.
   */
  readonly call?: EventId;
  /** The conversation of the prompt its call was made for. Absent when the log does not say. */
  readonly conversation?: EventId;
  /** In the order the reply has them. */
  readonly blocks: readonly HistoryBlock[];
  readonly outcome: ReplyOutcome;
};

/**
 * The results of one round, in the order of the calls they answer, whatever
 * order their runs ended in (ADR-0025, decision 9), so the bytes sent never
 * depend on which run was faster. Its id is that of the result recorded
 * first; `call` is the model call whose reply asked for the tools, which it
 * follows.
 */
export type ToolMessage = {
  readonly role: "tool";
  readonly id: EventId;
  readonly call: EventId;
  /** The conversation of the prompt the call was made for. Absent when the log does not say. */
  readonly conversation?: EventId;
  readonly blocks: readonly HistoryBlock[];
};

export type Message = UserMessage | AssistantMessage | ToolMessage;

export type History = {
  /** In the order the log recorded them, whatever conversation they were said in. */
  readonly messages: readonly Message[];
  /**
   * Every conversation, by the id of its `conversation_started` event, with
   * where it was split from. `undefined` for one that began from nothing.
   */
  readonly conversations: ReadonlyMap<EventId, ConversationOrigin | undefined>;
  /** For each model call, by its id, the conversation of the prompt it was made for. */
  readonly callsIn: ReadonlyMap<EventId, EventId>;
  /** Who answers each conversation, by its id, when its `conversation_started` event says. */
  readonly answeredBy: ReadonlyMap<EventId, Answerer>;
  /** Who was asked in each model call, by its id: the provider and model that wrote its reply. */
  readonly writtenBy: ReadonlyMap<EventId, Answerer>;
  /**
   * The replies that are arriving, by the model call they belong to: what the
   * next `reply` event of that call is folded into.
   */
  readonly open: ReadonlyMap<EventId | undefined, OpenReply>;
  /** Every run that started, by the id of its `tool_run_started` event: what its result answers. */
  readonly runs: ReadonlyMap<EventId, Run>;
  /**
   * The tools offered now, as one text that is the same exactly when they are
   * (`toolsKey`); `undefined` before the log lists them.
   */
  readonly tools: string | undefined;
  /** The tools offered now, as listed; each conversation is offered those `toolsOfferedIn` keeps. */
  readonly toolListing: readonly ToolListing[] | undefined;
  /** Each subagent's boss, by the subagent's id (ADR-0039). */
  readonly bosses: ReadonlyMap<EventId, EventId>;
  /** The tools that were offered when each model call was made, by its id, as `toolsOfferedIn` gave them then. */
  readonly toolsAt: ReadonlyMap<EventId, string>;
  /** Each conversation's system prompt, by its id, as recorded when it started (ADR-0030). */
  readonly systems: ReadonlyMap<EventId, SystemPrompt>;
  /** The system prompt each model call was sent with, by its id, as `systemKey` gives it. */
  readonly systemAt: ReadonlyMap<EventId, string>;
  /** The agent each conversation is answered as, by its id, when it was started with one (ADR-0030). */
  readonly agents: ReadonlyMap<EventId, Agent>;
  /** The name the user gave each conversation, by its id, where it has one now. */
  readonly names: ReadonlyMap<EventId, string>;
  /** The conversations closed for good, which take no more prompts. */
  readonly closed: ReadonlySet<EventId>;
  /** The title the session's first turn gave it, the first recorded (ADR-0059). */
  readonly sessionTitle?: string;
  /** The cache lifetime each conversation was given, by its id, where one was (ADR-0031); see `lifetimeOf`. */
  readonly lifetimes: ReadonlyMap<EventId, CacheLifetime>;
  /** The effort each conversation was given, by its id, where one was (ADR-0037); see `effortOf`. */
  readonly efforts: ReadonlyMap<EventId, Effort>;
  /** Each conversation's rationing, by its id, where it was set (ADR-0032); see `rationingOf`. */
  readonly rationing: ReadonlyMap<EventId, Rationing>;
};

/** Whether a conversation's tool results are rationed, and by whom (ADR-0032). */
export type Rationing = { readonly on: boolean; readonly provider: string; readonly model: string };

/**
 * A conversation's system prompt: the prompt it was started with, by name,
 * the parts sent, and the project's files that were there but not read.
 */
export type SystemPrompt = {
  readonly prompt: string;
  readonly parts: readonly SystemPart[];
  readonly refused?: readonly RefusedPart[];
};

/** A run, as its result needs it: the model call whose reply asked, the call's block, the tool's name. */
type Run = { readonly call: EventId; readonly item: EventId; readonly name: string };

/** What has to be remembered about a reply between two of its events. */
type OpenReply = {
  /** The id of the assistant message this reply is. */
  readonly id: EventId;
  readonly draft: ReplyDraft;
  /** For each block of the draft, by its index, the id of the event that started it. */
  readonly starts: ReadonlyMap<number, EventId>;
};

export const EMPTY_HISTORY: History = {
  messages: [],
  conversations: new Map(),
  callsIn: new Map(),
  answeredBy: new Map(),
  writtenBy: new Map(),
  open: new Map(),
  runs: new Map(),
  tools: undefined,
  toolListing: undefined,
  bosses: new Map(),
  toolsAt: new Map(),
  systems: new Map(),
  systemAt: new Map(),
  agents: new Map(),
  names: new Map(),
  closed: new Set(),
  lifetimes: new Map(),
  efforts: new Map(),
  rationing: new Map(),
};

/**
 * A system prompt as one text that is the same exactly when what is sent is:
 * its parts' texts, in order. A conversation with none gives the empty text.
 */
export function systemKey(parts: readonly SystemPart[] | undefined): string {
  return parts === undefined || parts.length === 0
    ? ""
    : JSON.stringify(parts.map(({ text }) => text));
}

/**
 * The tools a request offers as one text: each one's name, description and
 * input schema, in the order of their names. Anthropic's signature covers the
 * tools as a set sorted by name, so this is the same exactly when what it
 * covers is (ADR-0027, decision 12); whether a tool only reads is not sent.
 */
export function toolsKey(tools: readonly ToolListing[]): string {
  const byName = [...tools].sort((one, other) => (one.name < other.name ? -1 : 1));
  return JSON.stringify(
    byName.map(({ name, description, inputSchema }) => [name, description, inputSchema]),
  );
}

/**
 * How long a conversation's start is to be kept (ADR-0031, decision 6): its
 * own lifetime, else its origin's, else 5 minutes.
 */
export function lifetimeOf(history: History, conversation: EventId | undefined): CacheLifetime {
  const seen = new Set<EventId>();
  for (let at = conversation; at !== undefined && !seen.has(at); ) {
    seen.add(at);
    const own = history.lifetimes.get(at);
    if (own !== undefined) return own;
    at = history.conversations.get(at)?.conversation;
  }
  return DEFAULT_LIFETIME;
}

/**
 * The effort a conversation was given (ADR-0037): its own, else its
 * origin's; `undefined` when none was, and `effortFor` then chooses.
 */
export function effortOf(history: History, conversation: EventId | undefined): Effort | undefined {
  const seen = new Set<EventId>();
  for (let at = conversation; at !== undefined && !seen.has(at); ) {
    seen.add(at);
    const own = history.efforts.get(at);
    if (own !== undefined) return own;
    at = history.conversations.get(at)?.conversation;
  }
  return undefined;
}

/** A conversation's rationing (ADR-0032, decision 5): its own, else its origin's, else none. */
export function rationingOf(
  history: History,
  conversation: EventId | undefined,
): Rationing | undefined {
  const seen = new Set<EventId>();
  for (let at = conversation; at !== undefined && !seen.has(at); ) {
    seen.add(at);
    const own = history.rationing.get(at);
    if (own !== undefined) return own;
    at = history.conversations.get(at)?.conversation;
  }
  return undefined;
}

/**
 * The tools a conversation is offered, as `toolsKey` gives them: every tool,
 * an agent's memory tool only where the system prompt holds a memory
 * (ADR-0030, decision 8), and a tool that starts subagents only where the
 * conversation is not one (ADR-0039, decision 7). `undefined` before the
 * log lists the tools.
 */
export function toolsOfferedIn(
  history: History,
  conversation: EventId | undefined,
): string | undefined {
  const listing = history.toolListing;
  if (listing === undefined) return undefined;
  const memory = hasMemory(history, conversation);
  const subagent = conversation !== undefined && history.bosses.has(conversation);
  return toolsKey(
    listing.filter(
      (tool) => (memory || tool.memory !== true) && (!subagent || tool.delegates !== true),
    ),
  );
}

/** Whether a conversation's system prompt holds an agent's memory. */
export function hasMemory(history: History, conversation: EventId | undefined): boolean {
  if (conversation === undefined) return false;
  return history.systems.get(conversation)?.parts.some(({ kind }) => kind === "memory") ?? false;
}

/** The history a list of events gives, in one go. */
export function historyOf(events: readonly AgentEvent[]): History {
  return events.reduce(applyHistoryEvent, EMPTY_HISTORY);
}

/**
 * The history after one more event. Never throws, and returns the history it
 * was given, the same object, for every kind of event that says nothing new.
 */
export function applyHistoryEvent(history: History, event: AgentEvent): History {
  switch (event.kind) {
    case "conversation_started": {
      const { id, from, provider, model, boss } = event;
      return {
        ...history,
        conversations: new Map(history.conversations).set(id, from),
        bosses: boss === undefined ? history.bosses : new Map(history.bosses).set(id, boss),
        answeredBy:
          provider === undefined || model === undefined
            ? history.answeredBy
            : new Map(history.answeredBy).set(id, { provider, model }),
      };
    }
    case "prompt_submitted": {
      const { id, text, source, parent } = event;
      const prompt: UserMessage = {
        role: "user",
        id,
        blocks: [{ id, type: "text", text }],
        source,
        ...(parent === undefined ? {} : { conversation: parent }),
      };
      return { ...history, messages: [...history.messages, prompt] };
    }
    case "harness_message_sent": {
      // Said in the conversation of the call whose reply it answers.
      const { id, text, prompt, parent } = event;
      const conversation = parent === undefined ? undefined : history.callsIn.get(parent);
      const message: UserMessage = {
        role: "user",
        id,
        blocks: [{ id, type: "text", text }],
        source: "harness",
        prompt,
        ...(conversation === undefined ? {} : { conversation }),
      };
      return { ...history, messages: [...history.messages, message] };
    }
    case "system_prompt_set": {
      const conversation = event.parent;
      if (conversation === undefined) return history;
      const { prompt, parts } = event;
      return { ...history, systems: new Map(history.systems).set(conversation, { prompt, parts }) };
    }
    case "prompt_file_refused": {
      // A project's file not read for a conversation's system prompt goes with it, so the page can say why.
      const conversation = event.parent;
      const system = conversation === undefined ? undefined : history.systems.get(conversation);
      if (conversation === undefined || system === undefined) return history;
      const { part, name, file, why, code } = event;
      const refused: RefusedPart = {
        part,
        name,
        file,
        why,
        ...(code === undefined ? {} : { code }),
      };
      return {
        ...history,
        systems: new Map(history.systems).set(conversation, {
          ...system,
          refused: [...(system.refused ?? []), refused],
        }),
      };
    }
    case "rationing_set": {
      const conversation = event.parent;
      if (conversation === undefined) return history;
      const { on, provider, model } = event;
      return {
        ...history,
        rationing: new Map(history.rationing).set(conversation, { on, provider, model }),
      };
    }
    case "cache_lifetime_set": {
      const conversation = event.parent;
      if (conversation === undefined) return history;
      return {
        ...history,
        lifetimes: new Map(history.lifetimes).set(conversation, event.lifetime),
      };
    }
    case "effort_set": {
      const conversation = event.parent;
      if (conversation === undefined) return history;
      return { ...history, efforts: new Map(history.efforts).set(conversation, event.effort) };
    }
    case "agent_set": {
      const conversation = event.parent;
      if (conversation === undefined) return history;
      return { ...history, agents: new Map(history.agents).set(conversation, event.agent) };
    }
    case "agent_renamed": {
      const conversation = event.parent;
      if (conversation === undefined) return history;
      const names = new Map(history.names);
      if (event.name === undefined) names.delete(conversation);
      else names.set(conversation, event.name);
      return { ...history, names };
    }
    case "agent_closed": {
      const conversation = event.parent;
      if (conversation === undefined || history.closed.has(conversation)) return history;
      return { ...history, closed: new Set(history.closed).add(conversation) };
    }
    case "session_titled":
      return history.sessionTitle === undefined
        ? { ...history, sessionTitle: event.title }
        : history;
    case "tools_available": {
      // Every session's start lists the tools again; only a different list is news.
      const tools = toolsKey(event.tools);
      if (tools === history.tools) return history;
      return { ...history, tools, toolListing: event.tools };
    }
    case "model_call_started": {
      // A call names its prompt, and the prompt its conversation.
      const prompt = history.messages.findLast(
        (held) => held.role === "user" && held.id === event.parent,
      );
      const { id, provider, model } = event;
      const writtenBy = new Map(history.writtenBy).set(id, { provider, model });
      const offered = toolsOfferedIn(history, prompt?.conversation);
      const toolsAt =
        offered === undefined ? history.toolsAt : new Map(history.toolsAt).set(id, offered);
      if (prompt?.conversation === undefined) return { ...history, writtenBy, toolsAt };
      // Sent with its conversation's system prompt, which is fixed once the conversation starts.
      const systemAt = new Map(history.systemAt).set(
        id,
        systemKey(history.systems.get(prompt.conversation)?.parts),
      );
      return {
        ...history,
        writtenBy,
        toolsAt,
        systemAt,
        callsIn: new Map(history.callsIn).set(id, prompt.conversation),
      };
    }
    case "reply": {
      const call = event.parent;
      const open = history.open.get(call) ?? {
        id: event.id,
        draft: EMPTY_DRAFT,
        starts: new Map(),
      };
      const draft = fold(open.draft, event);
      // A block that is in the draft now and was not before was started by this event.
      const starts = new Map(open.starts);
      for (const index of draft.blocks.keys()) if (!starts.has(index)) starts.set(index, event.id);
      const next: OpenReply = { id: open.id, draft, starts };
      return {
        ...history,
        messages: withReply(history, next, call, { status: "arriving" }),
        open: new Map(history.open).set(call, next),
      };
    }
    case "reply_completed": {
      const { stop, stopReason, usage } = event;
      return close(history, event, { status: "completed", stop, stopReason, usage });
    }
    case "reply_failed":
      return close(history, event, { status: "failed", error: event.error });
    case "reply_cancelled":
      return close(history, event, { status: "cancelled", by: event.by });
    case "tool_run_started": {
      const { id, parent, item, name } = event;
      if (parent === undefined) return history;
      return { ...history, runs: new Map(history.runs).set(id, { call: parent, item, name }) };
    }
    case "tool_run_finished": {
      const run = event.parent === undefined ? undefined : history.runs.get(event.parent);
      return run === undefined ? history : withResult(history, event.id, run, resultOf(event));
    }
    case "tool_run_skipped": {
      const { id, parent, item, name } = event;
      if (parent === undefined) return history;
      return withResult(history, id, { call: parent, item, name }, skippedResult(event));
    }
    default:
      return history;
  }
}

/** What a call that was not run tells the model: why, and the user's words with a denial. */
function skippedResult(event: Extract<AgentEvent, { kind: "tool_run_skipped" }>): Ending {
  switch (event.reason) {
    case "stopped":
      return { text: "Not run: the user stopped the turn first.", failed: true, ended: "not_run" };
    case "round_limit": {
      const text = `Not run: this prompt reached its limit of ${event.rounds} rounds.`;
      return { text, failed: true, ended: "not_run" };
    }
    case "denied": {
      if (event.rule !== undefined) {
        const why = event.said === undefined ? "." : `: ${event.said}`;
        return { text: `Denied by rule ${event.rule}${why}`, failed: true, ended: "denied" };
      }
      // Quoted, so the user's words stand apart from the harness's.
      const said = event.said === undefined ? "" : ` They said: ${JSON.stringify(event.said)}`;
      return { text: `The user did not allow this to run.${said}`, failed: true, ended: "denied" };
    }
    case "nobody_to_ask": {
      const text = "Not run: this tool asks the user first, and nobody can answer in this run.";
      return { text, failed: true, ended: "denied" };
    }
    case "program_stopped":
      // The program ended while the call waited; no one stopped it (ADR-0028).
      return {
        text: "Not run: the program stopped before this ran.",
        failed: true,
        ended: "not_run",
      };
  }
}

/** What a run that ended tells the model. A run the stop ended says so. */
function resultOf({ outcome }: Extract<AgentEvent, { kind: "tool_run_finished" }>): Ending {
  if (outcome.kind === "cancelled") {
    // A stop from the user, or the program ending while it ran (ADR-0028): either way, stopped.
    const text = "The run was stopped before it finished.";
    return { text, failed: true, ended: "cancelled" };
  }
  return { text: outcome.text, failed: outcome.kind === "failed", ended: outcome.kind };
}

type Ending = Pick<ToolResultBlock, "text" | "failed" | "ended">;

/** A round's results ordered by the call each answers; a call's id grows with its place in the reply. */
function inCallOrder(blocks: readonly HistoryBlock[]): HistoryBlock[] {
  const answers = (block: HistoryBlock): number =>
    block.type === "tool_result" ? block.answers : 0;
  return blocks.toSorted((a, b) => answers(a) - answers(b));
}

/** The history with one more result, in the message of its round: the one that answers its call, or a new one. */
function withResult(
  history: History,
  id: EventId,
  run: Run,
  { text, failed, ended }: Ending,
): History {
  const { messages } = history;
  const asked = messages.find((held) => held.role === "assistant" && held.call === run.call);
  const call = asked?.blocks.find((block) => block.id === run.item);
  const callId = call?.type === "tool_call" ? call.callId : "";
  const { item: answers, name } = run;
  const block: HistoryBlock = {
    id,
    type: "tool_result",
    answers,
    callId,
    name,
    text,
    failed,
    ended,
  };
  const at = messages.findLastIndex((held) => held.role === "tool" && held.call === run.call);
  const round = messages[at];
  if (round !== undefined && at !== -1) {
    return {
      ...history,
      messages: messages.with(at, { ...round, blocks: inCallOrder([...round.blocks, block]) }),
    };
  }
  const conversation = history.callsIn.get(run.call);
  const message: ToolMessage = {
    role: "tool",
    id,
    call: run.call,
    ...(conversation === undefined ? {} : { conversation }),
    blocks: [block],
  };
  return { ...history, messages: [...messages, message] };
}

/**
 * The conversation a prompt goes to when it names none: the first the log
 * holds that is not closed. `undefined` when it holds none.
 */
export function firstConversation(history: History): EventId | undefined {
  for (const conversation of history.conversations.keys()) {
    if (!history.closed.has(conversation)) return conversation;
  }
  return undefined;
}

/**
 * The history of one conversation: the same history with only the messages of
 * that conversation's line, in the order they are sent.
 *
 * A conversation that began from nothing holds what was said in it. One that
 * was split from another first takes over that conversation's line, up to and
 * including the message its origin names, and then holds what was said in it.
 * What was said in the other conversation after the split is not in it.
 *
 * `undefined` asks for the messages that name no conversation. Never throws:
 * an origin that names a message its conversation does not hold takes over
 * nothing.
 */
export function lineOf(history: History, conversation: EventId | undefined): History {
  const own = history.messages.filter((message) => message.conversation === conversation);
  const origin = conversation === undefined ? undefined : history.conversations.get(conversation);
  // A conversation can only have been split from an earlier one, so this ends.
  if (conversation === undefined || origin === undefined || origin.conversation >= conversation) {
    return { ...history, messages: own };
  }
  const before = lineOf(history, origin.conversation).messages;
  const at = before.findIndex(
    ({ id, blocks }) => id === origin.after || blocks.some((block) => block.id === origin.after),
  );
  return { ...history, messages: [...before.slice(0, at + 1), ...own] };
}

/**
 * An event that cannot follow what the draft holds leaves the draft as it was.
 * The agent hit the same error when the event arrived, and records it as `reply_failed`.
 */
function fold(draft: ReplyDraft, event: Extract<AgentEvent, { kind: "reply" }>): ReplyDraft {
  try {
    return applyStreamEvent(draft, event.event);
  } catch {
    return draft;
  }
}

/**
 * Ends the reply that is arriving for the event's call. With none arriving
 * for it, the outcome is a message of its own with no blocks.
 */
function close(history: History, event: AgentEvent, outcome: ReplyOutcome): History {
  const call = event.parent;
  const reply = history.open.get(call) ?? { id: event.id, draft: EMPTY_DRAFT, starts: new Map() };
  const open = new Map(history.open);
  open.delete(call);
  return { ...history, messages: withReply(history, reply, call, outcome), open };
}

/** The messages with this reply as it now stands: put in place of its earlier state, or added at the end. */
function withReply(
  { messages, callsIn }: History,
  reply: OpenReply,
  call: EventId | undefined,
  outcome: ReplyOutcome,
): readonly Message[] {
  const conversation = call === undefined ? undefined : callsIn.get(call);
  const blocks = [...reply.draft.blocks]
    .sort(([a], [b]) => a - b)
    // Every block of a draft has a start recorded; the message's id only satisfies the type.
    .map(([index, block]): HistoryBlock => ({ ...block, id: reply.starts.get(index) ?? reply.id }));
  const message: AssistantMessage = {
    role: "assistant",
    id: reply.id,
    ...(call === undefined ? {} : { call }),
    ...(conversation === undefined ? {} : { conversation }),
    blocks,
    outcome,
  };
  const at = messages.findLastIndex((held) => held.role === "assistant" && held.id === reply.id);
  return at === -1 ? [...messages, message] : messages.with(at, message);
}
