/**
 * What an interface may ask the harness to do.
 *
 * Events go out and commands come in. A command arrives from another process,
 * so it is untrusted until `parseCommand` has checked it. Its result is not
 * returned to the sender: it shows up as events in the log.
 */

import type { EventId, ProfileRules } from "./agent-event.ts";
import type { CacheLifetime } from "./cache.ts";
import { type Effort, isEffort } from "./effort.ts";
import { MAX_ADDRESS, webAddress } from "./link.ts";
import type { AnswerProblem, QuestionAnswer } from "./question.ts";
import type { NoRule } from "./rules.ts";
import { SETTING_NAMES, type SettingName } from "./settings.ts";
import { PROMPT_NAME } from "./system-prompt.ts";

export type Command =
  /** A prompt, said in the conversation it names; one that names none is refused as `no_conversation_named`. */
  | { readonly kind: "prompt"; readonly text: string; readonly conversation?: EventId }
  /** Stop the reply that is being awaited in the conversation it names, or every one when it names none. */
  | { readonly kind: "cancel"; readonly conversation?: EventId }
  /**
   * Take an item out of what the conversation named, or else the first, sends,
   * or put it back. `item` is a block's id.
   */
  | { readonly kind: "remove"; readonly item: EventId; readonly conversation?: EventId }
  | { readonly kind: "restore"; readonly item: EventId; readonly conversation?: EventId }
  /**
   * Change the text of an item in what the conversation named, or else the
   * first, sends, or put its original back (ADR-0024). `item` is a prompt, a
   * reply's text or a tool result. Taken only between turns.
   */
  | {
      readonly kind: "edit";
      readonly item: EventId;
      readonly text: string;
      readonly conversation?: EventId;
    }
  | { readonly kind: "revert"; readonly item: EventId; readonly conversation?: EventId }
  /**
   * Start a conversation that takes over the line of the one named, or else the
   * one `after` was said in, up to the message that holds `after`, a block's id.
   * It is answered by the provider named, or else by its origin's (ADR-0022).
   */
  | {
      readonly kind: "fork";
      readonly after: EventId;
      readonly conversation?: EventId;
      readonly provider?: string;
      /** The model the split is answered by, as for `start` (ADR-0029). */
      readonly model?: string;
      /** The prompt the split is started with; without it, its origin's (ADR-0030). */
      readonly prompt?: string;
      /** A profile, whose prompt it takes, and its preferred provider and model when none is named (ADR-0030, decision 6). */
      readonly agent?: string;
      /** How long its start is kept in the cache; without it, its origin's (ADR-0031). */
      readonly cache?: CacheLifetime;
      /** The effort it works at; without it, its origin's, as far as its model takes it (ADR-0037). */
      readonly effort?: Effort;
    }
  /**
   * Start a conversation from nothing, answered by the provider named, or else
   * by the first, with the model named, or else the one set up for it (ADR-0029).
   */
  | {
      readonly kind: "start";
      readonly provider?: string;
      readonly model?: string;
      /** The prompt it is started with, by name; without it, `code`, or `chat` in a chat (ADR-0030, ADR-0054). */
      readonly prompt?: string;
      /** A profile, whose prompt it takes, and its preferred provider and model when none is named (ADR-0030, decision 6). */
      readonly agent?: string;
      /** How long its start is kept in the cache; without it, 5 minutes (ADR-0031). */
      readonly cache?: CacheLifetime;
      /** The effort it works at; without it, `high`, as far as its model takes it (ADR-0037). */
      readonly effort?: Effort;
    }
  /** Set the effort a conversation works at (ADR-0037); the first when none is named. */
  | {
      readonly kind: "set_effort";
      readonly effort: Effort;
      readonly conversation?: EventId;
    }
  /** Name a conversation, as `nameOf` gives the name; the empty name takes its name away. */
  | { readonly kind: "rename_agent"; readonly conversation: EventId; readonly name: string }
  /** Close a conversation for good, and every subagent it started; a turn either is answering stops. */
  | { readonly kind: "close_agent"; readonly conversation: EventId }
  /** Set how long a conversation's start is kept in the provider's cache (ADR-0031); the first when none is named. */
  | {
      readonly kind: "set_cache";
      readonly lifetime: CacheLifetime;
      readonly conversation?: EventId;
    }
  /** Switch a conversation's rationing on or off, by the provider and model named, or its own (ADR-0032). */
  | {
      readonly kind: "set_rationing";
      readonly on: boolean;
      readonly conversation?: EventId;
      readonly provider?: string;
      readonly model?: string;
    }
  /** Ask for a summary of the whole turns from the prompt `from` through the turn of `to` (ADR-0032). */
  | {
      readonly kind: "summarize";
      readonly from: EventId;
      readonly to: EventId;
      readonly conversation?: EventId;
    }
  /** Accept a proposed summary, as written or with the text given. */
  | { readonly kind: "accept_summary"; readonly proposal: EventId; readonly text?: string }
  /** Undo a summary in force. */
  | { readonly kind: "undo_summary"; readonly summary: EventId; readonly conversation?: EventId }
  /** Change the text of relief's summary in force, or undo it (ADR-0044). */
  | {
      readonly kind: "edit_relief";
      readonly relief: EventId;
      readonly text: string;
      readonly conversation?: EventId;
    }
  | { readonly kind: "undo_relief"; readonly relief: EventId; readonly conversation?: EventId }
  /** Pin an item, so no summary may stand for it, or let it go. */
  | { readonly kind: "pin" | "unpin"; readonly item: EventId; readonly conversation?: EventId }
  /** Ask every provider again which models it offers (ADR-0029): the page's Refresh. */
  | { readonly kind: "list_models" }
  /** Ask the account again what has been spent this month (ADR-0056): the Usage panel's Refresh. */
  | { readonly kind: "read_account" }
  /** Write one of the user's prompts, whole (ADR-0030, decision 14). */
  | { readonly kind: "save_prompt"; readonly name: string; readonly text: string }
  /** Delete one of the user's prompts; under one of the program's own names, the stock prompt is read again (ADR-0060). */
  | { readonly kind: "delete_prompt"; readonly name: string }
  /**
   * Change the settings file (ADR-0049): values to set, settings to take out,
   * and settings whose environment value is to be kept in the file, which the
   * harness copies, since the page never has a key's value.
   */
  | {
      readonly kind: "save_settings";
      readonly set: Readonly<Partial<Record<SettingName, string>>>;
      readonly clear: readonly SettingName[];
      readonly keep: readonly SettingName[];
    }
  /** Write one of the user's agents, whole, from its fields (ADR-0030, decision 14). */
  | {
      readonly kind: "save_agent";
      readonly name: string;
      readonly description: string;
      readonly prompt: string;
      readonly provider?: string;
      readonly model?: string;
      /** Each tool that asks, and allow or deny (ADR-0046); left out, the file's rules are kept. */
      readonly rules?: ProfileRules;
    }
  /** Delete one of the user's agents; its memory is kept. */
  | { readonly kind: "delete_agent"; readonly name: string }
  /** Write an agent's memory, whole: yours or a project's, both kept in the user's data folder. */
  | {
      readonly kind: "save_memory";
      readonly name: string;
      readonly from: "project" | "yours";
      readonly text: string;
    }
  /**
   * Answer a wait for permission, named by its `permission_asked` event:
   * run the call once, or do not, with words for the model if given.
   */
  | { readonly kind: "allow"; readonly ask: EventId }
  | { readonly kind: "deny"; readonly ask: EventId; readonly text?: string }
  /**
   * Allow the call that waits, and every call like it for the rest of the run
   * (ADR-0026, decision 2). For a command, `command` names the words the rule
   * allows, which must begin the command that waits; a file's rule takes none.
   */
  | { readonly kind: "always_allow"; readonly ask: EventId; readonly command?: string }
  /**
   * Answer the questions an `ask_user` call waits on, named by its
   * `question_asked` event (ADR-0038): one answer per question, in order,
   * each the labels picked and the user's own words, at least one of the two.
   */
  | {
      readonly kind: "answer";
      readonly question: EventId;
      readonly answers: readonly QuestionAnswer[];
    }
  /**
   * Close the session open in this run and open the saved one named, which
   * goes on where it stopped (ADR-0028). Refused while a reply is being
   * written or an ask waits.
   */
  | { readonly kind: "open_session"; readonly session: string }
  /**
   * Take a saved session off the strip, reopen a closed one, or delete a
   * closed one for good (the owner's choice, 2026-11-16). Closing the open
   * session opens a new one first.
   */
  | {
      readonly kind: "close_session" | "reopen_session" | "delete_session";
      readonly session: string;
    }
  /**
   * Show a session's file in the system's file manager, selected (ADR-0033):
   * on the strip or closed. A command names what to show, never a path.
   */
  | { readonly kind: "show_in_file_manager"; readonly session: string }
  /** Name a saved session, on the strip or closed, as `nameOf` gives the name; the empty name takes its name away (ADR-0057). */
  | { readonly kind: "rename_session"; readonly session: string; readonly name: string }
  /**
   * Open a link from a reply in the system's browser (ADR-0045, increment 2):
   * a web address only, which the agent opens as it shows a file (ADR-0033).
   */
  | { readonly kind: "open_link"; readonly address: string }
  /**
   * Open the folder the open session works in, in the system's file manager
   * (ADR-0033, decision 5): it names no path, and no session, since a new
   * session's name is not known to the page until it begins.
   */
  | { readonly kind: "open_folder" }
  /**
   * Close the session open in this run and start a new one, which has no file
   * until its first conversation is started (ADR-0028). Refused while a reply
   * is being written or an ask waits, and when the open session is new itself.
   */
  | { readonly kind: "new_session" }
  /**
   * Close the session open in this run and open a new chat (ADR-0054): a
   * session with no folder and no tools, which has no file until its first
   * conversation. Refused as `new_session` is, the open session being a new chat.
   */
  | { readonly kind: "new_chat" }
  /**
   * Choose the folder the open session works in (ADR-0034), while it is new:
   * its first conversation fixes it. An absolute path, from the window's
   * folder dialog.
   */
  | { readonly kind: "choose_folder"; readonly folder: string };

export type ParsedCommand =
  | { readonly ok: true; readonly command: Command }
  | { readonly ok: false; readonly problem: string };

/**
 * What became of a command: the events that recorded it, or why it was not
 * taken. A stop that names no conversation can be recorded by several.
 */
export type CommandOutcome =
  | { readonly accepted: EventId | readonly EventId[] }
  /** `detail` says more than the refusal's own words, where it can: which setting, and why. */
  | { readonly refused: Refusal; readonly detail?: string };

/**
 * Why a command was not taken.
 *
 * - `busy`: a prompt is already being answered in that conversation. There is no
 *   queue yet, and an item is edited only between turns.
 * - `idle`: there is no reply to stop.
 * - `stopping`: the reply was already asked to stop.
 * - `unknown_item`: the conversation's line holds no item with that id.
 * - `no_change`: the item is already removed, or is not removed and so cannot be
 *   restored; it already has that text, or has no edit to take back.
 * - `not_editable`: the item is reasoning, which is signed, or a call, which already ran.
 * - `unknown_conversation`: the log holds no conversation with that id.
 * - `arriving`: the reply that holds the item is still arriving, so a split after it would have no fixed beginning.
 * - `not_waiting`: no ask or question with that id is waiting for an answer: it was answered, its turn was stopped, or there is none.
 * - `wrong_count`, `unknown_option`, `repeated_option`, `one_only`, `no_answer`: the answers do not fit their questions (see `AnswerProblem`); they stay open.
 * - `needs_words`, `not_its_words`, `not_simple`, `no_rule`: no rule can be made from that ask (see `NoRule`); it stays open.
 * - `unknown_session`: no saved session, of any folder, has that name.
 * - `already_open`: that session is the one open.
 * - `answering`: a reply is being written or an ask waits, so the open session cannot be closed now.
 * - `in_use`: another run of the program has that session open.
 * - `no_lock`: no lock can be taken on that session: its lock is not a regular file, or cannot be written; the detail says which.
 * - `unreadable_session`: that session's file cannot be read back: a line in its middle is not an event.
 * - `already_new`: the open session has not begun: it holds no conversation, so a new one would be the same.
 * - `unknown_model`: the model named is neither the one set up for its provider nor one the provider's newest list holds.
 * - `unknown_effort`: the model's newest list does not give that effort level, or gives none (ADR-0037).
 * - `provider_not_set_up`: the conversation is answered by a provider this run has not set up; a split that names one goes on.
 * - `no_provider`: the run has no provider set up at all, so nothing that asks a model can go on (ADR-0049).
 * - `unknown_prompt`: neither prompts folder holds a prompt of that name that can be read, or, to delete, the user's holds none.
 * - `unwritable_prompt`: the user's prompts folder cannot be written.
 * - `unusable_settings`: the settings would not fit, or the file as it is cannot be read; the detail says how.
 * - `provider_in_use`: the save would take away a provider while an agent is answering; the detail names it.
 * - `unwritable_settings`: there is no settings file to write, as no config folder can be named, or it cannot be written.
 * - `unknown_agent`: neither agents folder holds an agent of that name.
 * - `unusable_agent`: that agent's definition does not fit; `GET /agents` lists why.
 * - `pinned`: a pinned item stands in the turns a summary would stand for.
 * - `unwritable_agent`: the user's agents folder, or the memories' folder, cannot be written, or there is none.
 * - `already_begun`: the open session has begun, so its folder is fixed (ADR-0034).
 * - `unusable_folder`: the path is not an absolute path to a folder the harness can read, or that folder's rules file does not fit.
 * - `folder_gone`: the open session's folder could not be opened, so it is there to be read and nothing new runs in it.
 * - `no_conversation_named`: a prompt from a client names no conversation; one is started first, in the panel (ADR-0034, decision 4).
 * - `in_chat`: the open session is a chat, which has no folder to choose or open and starts from no profile (ADR-0054).
 * - `closed`: that conversation is closed for good, so it takes no prompt, split or name.
 * - `unwritable_name`: the file that keeps a session's name cannot be written; the detail says why.
 * - `no_account_key`: no Admin key is set, so there is no account to read (ADR-0056).
 */
export type Refusal =
  | "busy"
  | "idle"
  | "stopping"
  | "unknown_item"
  | "no_change"
  | "unknown_conversation"
  | "arriving"
  | "unknown_provider"
  | "not_editable"
  | "not_waiting"
  | "unknown_session"
  | "already_open"
  | "answering"
  | "in_use"
  | "no_lock"
  | "unreadable_session"
  | "already_new"
  | "unknown_model"
  | "unknown_effort"
  | "provider_not_set_up"
  | "no_provider"
  | "unknown_prompt"
  | "unwritable_prompt"
  | "unusable_settings"
  | "unwritable_settings"
  | "provider_in_use"
  | "unknown_agent"
  | "unusable_agent"
  | "unwritable_agent"
  | "pinned"
  | "already_begun"
  | "unusable_folder"
  | "folder_gone"
  | "no_conversation_named"
  | "in_chat"
  | "closed"
  | "unwritable_name"
  | "no_account_key"
  | NoRule
  | AnswerProblem;

/** Takes a command; one that reads the disk first, as choosing a folder does, answers when it has. */
export type CommandHandler = (command: Command) => CommandOutcome | Promise<CommandOutcome>;

/** Checks a value decoded from JSON against the shape of a command. */
export function parseCommand(value: unknown): ParsedCommand {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, problem: "A command must be a JSON object" };
  }
  const {
    kind,
    text,
    item,
    after,
    conversation,
    provider,
    model,
    prompt,
    agent,
    cache,
    effort,
    lifetime,
    ask,
    command,
    session,
  } = value as {
    readonly cache?: unknown;
    readonly effort?: unknown;
    readonly lifetime?: unknown;
    readonly prompt?: unknown;
    readonly agent?: unknown;
    readonly model?: unknown;
    readonly ask?: unknown;
    readonly session?: unknown;
    readonly command?: unknown;
    readonly kind?: unknown;
    readonly text?: unknown;
    readonly item?: unknown;
    readonly after?: unknown;
    readonly conversation?: unknown;
    readonly provider?: unknown;
  };
  if (conversation !== undefined && !isEventId(conversation)) {
    return {
      ok: false,
      problem: 'A command\'s "conversation", when given, must be the id of a conversation',
    };
  }
  const where = conversation === undefined ? {} : { conversation };
  if (kind === "cancel") return { ok: true, command: { kind, ...where } };
  if (
    kind === "new_session" ||
    kind === "new_chat" ||
    kind === "list_models" ||
    kind === "read_account" ||
    kind === "open_folder"
  ) {
    return { ok: true, command: { kind } };
  }
  if (kind === "choose_folder") {
    const { folder } = value as { folder?: unknown };
    if (typeof folder !== "string" || folder === "" || folder.length > 4096) {
      return {
        ok: false,
        problem: 'A choose_folder command needs a "folder": the folder\'s whole path',
      };
    }
    return { ok: true, command: { kind, folder } };
  }
  if (kind === "summarize" || kind === "accept_summary" || kind === "undo_summary") {
    const { from, to, proposal, summary } = value as {
      readonly from?: unknown;
      readonly to?: unknown;
      readonly proposal?: unknown;
      readonly summary?: unknown;
    };
    if (kind === "summarize") {
      if (!isEventId(from) || !isEventId(to)) {
        return {
          ok: false,
          problem:
            'A summarize command needs "from" and "to": the prompts of the first and last turn',
        };
      }
      return { ok: true, command: { kind, from, to, ...where } };
    }
    if (kind === "accept_summary") {
      if (!isEventId(proposal) || (text !== undefined && typeof text !== "string")) {
        return {
          ok: false,
          problem: 'An accept_summary command needs a "proposal", and a "text" only as text',
        };
      }
      return {
        ok: true,
        command: { kind, proposal, ...(typeof text === "string" ? { text } : {}) },
      };
    }
    if (!isEventId(summary)) {
      return {
        ok: false,
        problem: 'An undo_summary command needs a "summary": the id of a summary in force',
      };
    }
    return { ok: true, command: { kind, summary, ...where } };
  }
  if (kind === "edit_relief" || kind === "undo_relief") {
    const { relief } = value as { readonly relief?: unknown };
    if (!isEventId(relief)) {
      return {
        ok: false,
        problem: `An ${kind} command needs a "relief": the id of the relief in force`,
      };
    }
    if (kind === "undo_relief") return { ok: true, command: { kind, relief, ...where } };
    if (typeof text !== "string" || text.trim() === "") {
      return { ok: false, problem: 'An edit_relief command needs a "text" that is not empty' };
    }
    return { ok: true, command: { kind, relief, text, ...where } };
  }
  if (kind === "pin" || kind === "unpin") {
    if (!isEventId(item)) return { ok: false, problem: `A ${kind} command needs an "item"` };
    return { ok: true, command: { kind, item, ...where } };
  }
  if (kind === "set_rationing") {
    const { on } = value as { readonly on?: unknown };
    const named = [provider, model].every(
      (field) => field === undefined || (typeof field === "string" && field !== ""),
    );
    if (typeof on !== "boolean" || !named) {
      return {
        ok: false,
        problem:
          'A set_rationing command needs "on", true or false, and a "provider" and "model" only as names',
      };
    }
    return {
      ok: true,
      command: {
        kind,
        on,
        ...where,
        ...(typeof provider === "string" ? { provider } : {}),
        ...(typeof model === "string" ? { model } : {}),
      },
    };
  }
  if (kind === "close_agent") {
    if (conversation === undefined) {
      return { ok: false, problem: 'A close_agent command needs a "conversation"' };
    }
    return { ok: true, command: { kind, conversation } };
  }
  if (kind === "rename_agent") {
    const name = nameOf((value as { readonly name?: unknown }).name);
    if (conversation === undefined || name === undefined) {
      return {
        ok: false,
        problem: `A rename_agent command needs a "conversation" and a "name" of at most ${MAX_NAME} characters, empty to take its name away`,
      };
    }
    return { ok: true, command: { kind, conversation, name } };
  }
  if (kind === "set_effort") {
    if (!isEffort(effort)) {
      return {
        ok: false,
        problem:
          'A set_effort command needs an "effort": "low", "medium", "high", "xhigh" or "max"',
      };
    }
    return { ok: true, command: { kind, effort, ...where } };
  }
  if (kind === "set_cache") {
    if (!isLifetime(lifetime)) {
      return { ok: false, problem: 'A set_cache command needs a "lifetime": "5m" or "1h"' };
    }
    return { ok: true, command: { kind, lifetime, ...where } };
  }
  if (kind === "save_prompt" || kind === "delete_prompt") {
    const { name } = value as { readonly name?: unknown };
    // A prompt's name is a file's name in the user's prompts folder, so nothing that could lead elsewhere is taken.
    if (typeof name !== "string" || !PROMPT_NAME.test(name)) {
      return { ok: false, problem: `A ${kind} command needs a "name": a prompt's name` };
    }
    if (kind === "delete_prompt") return { ok: true, command: { kind, name } };
    if (typeof text !== "string") {
      return { ok: false, problem: 'A save_prompt command needs a "text": the whole prompt' };
    }
    return { ok: true, command: { kind, name, text } };
  }
  if (kind === "save_agent" || kind === "delete_agent" || kind === "save_memory") {
    return agentCommand(kind, value);
  }
  if (kind === "save_settings") return settingsCommand(value);
  if (
    kind === "open_session" ||
    kind === "close_session" ||
    kind === "reopen_session" ||
    kind === "delete_session" ||
    kind === "show_in_file_manager" ||
    kind === "rename_session"
  ) {
    // A session's name is a file's name in the sessions folder, so nothing that could lead elsewhere is taken.
    if (typeof session !== "string" || !/^[0-9A-Za-z][0-9A-Za-z._-]{0,99}$/.test(session)) {
      return {
        ok: false,
        problem: `A ${kind} command needs a "session": the name of a saved session`,
      };
    }
    if (kind !== "rename_session") return { ok: true, command: { kind, session } };
    const name = nameOf((value as { readonly name?: unknown }).name);
    if (name === undefined) {
      return {
        ok: false,
        problem: `A rename_session command needs a "name" of at most ${MAX_NAME} characters, empty to take its name away`,
      };
    }
    return { ok: true, command: { kind, session, name } };
  }
  if (kind === "open_link") {
    const { address } = value as { readonly address?: unknown };
    const opened = typeof address === "string" ? webAddress(address) : undefined;
    if (opened === undefined) {
      return {
        ok: false,
        problem: `An open_link command needs an "address": an http or https address of at most ${MAX_ADDRESS} characters`,
      };
    }
    return { ok: true, command: { kind, address: opened } };
  }
  if (kind === "answer") return answerCommand(value);
  if (kind === "allow" || kind === "deny" || kind === "always_allow") {
    if (!isEventId(ask)) {
      return {
        ok: false,
        problem: `${kind === "always_allow" ? "An always_allow" : `An ${kind}`} command needs an "ask": the id of a permission_asked event`,
      };
    }
    if (kind === "allow") return { ok: true, command: { kind, ask } };
    if (kind === "always_allow") {
      if (command !== undefined && (typeof command !== "string" || command.trim() === "")) {
        return {
          ok: false,
          problem:
            'An always_allow command\'s "command", when given, must be the words a rule allows',
        };
      }
      const words = typeof command === "string" ? { command: command.trim() } : {};
      return { ok: true, command: { kind, ask, ...words } };
    }
    if (text !== undefined && typeof text !== "string") {
      return { ok: false, problem: 'A deny command\'s "text", when given, must be a string' };
    }
    // Words that say nothing are no words: the model is told only that it was denied.
    const said = typeof text === "string" && text.trim() !== "" ? { text: text.trim() } : {};
    return { ok: true, command: { kind, ask, ...said } };
  }
  if (kind === "edit" || kind === "revert") {
    if (!isEventId(item)) {
      return {
        ok: false,
        problem: `${kind === "edit" ? "An edit" : "A revert"} command needs an "item": the id of an item of the history`,
      };
    }
    if (kind === "revert") return { ok: true, command: { kind, item, ...where } };
    // A provider refuses a text with nothing in it, so an edit cannot leave one.
    if (typeof text !== "string" || text.trim() === "") {
      return { ok: false, problem: 'An edit command needs a non-empty "text" string' };
    }
    return { ok: true, command: { kind, item, text, ...where } };
  }
  if (kind === "remove" || kind === "restore") {
    return isEventId(item)
      ? { ok: true, command: { kind, item, ...where } }
      : {
          ok: false,
          problem: `A ${kind} command needs an "item": the id of an item of the history`,
        };
  }
  // A provider and a model, when given, are names; which exist is the turns' to say.
  const answerer = {
    ...(typeof provider === "string" ? { provider } : {}),
    ...(typeof model === "string" ? { model } : {}),
    ...(typeof prompt === "string" ? { prompt } : {}),
    ...(typeof agent === "string" ? { agent } : {}),
    ...(isLifetime(cache) ? { cache } : {}),
    ...(isEffort(effort) ? { effort } : {}),
  };
  if (kind === "start" || kind === "fork") {
    for (const [field, given] of [
      ["provider", provider],
      ["model", model],
    ] as const) {
      if (given !== undefined && (typeof given !== "string" || given === "")) {
        return {
          ok: false,
          problem: `A ${kind} command's "${field}", when given, must be its name`,
        };
      }
    }
    // A prompt's name is a file's name in a prompts folder, so nothing that could lead elsewhere is taken.
    if (prompt !== undefined && (typeof prompt !== "string" || !PROMPT_NAME.test(prompt))) {
      return {
        ok: false,
        problem: `A ${kind} command's "prompt", when given, must be a prompt's name`,
      };
    }
    if (agent !== undefined && (typeof agent !== "string" || !PROMPT_NAME.test(agent))) {
      return {
        ok: false,
        problem: `A ${kind} command's "agent", when given, must be an agent's name`,
      };
    }
    if (cache !== undefined && !isLifetime(cache)) {
      return {
        ok: false,
        problem: `A ${kind} command's "cache", when given, must be "5m" or "1h"`,
      };
    }
    if (effort !== undefined && !isEffort(effort)) {
      return {
        ok: false,
        problem: `A ${kind} command's "effort", when given, must be "low", "medium", "high", "xhigh" or "max"`,
      };
    }
    // A profile's prompt is its purpose, so none is taken beside it; a model beside it replaces its preferred one.
    if (agent !== undefined && prompt !== undefined) {
      return {
        ok: false,
        problem: `A ${kind} command's "agent" names its own prompt; give none beside it`,
      };
    }
  }
  if (kind === "start") return { ok: true, command: { kind, ...answerer } };
  if (kind === "fork") {
    if (!isEventId(after)) {
      return {
        ok: false,
        problem: 'A fork command needs an "after": the id of an item of the history',
      };
    }
    return { ok: true, command: { kind, after, ...where, ...answerer } };
  }
  if (kind !== "prompt") {
    return { ok: false, problem: `Unknown command kind: ${JSON.stringify(kind) ?? "none"}` };
  }
  if (typeof text !== "string" || text.trim() === "") {
    return { ok: false, problem: 'A prompt command needs a non-empty "text" string' };
  }
  return { ok: true, command: { kind, text, ...where } };
}

/** Checks the commands that write an agent or its memory: names that lead nowhere else, fields of text. */
/** An `answer` command, as a client sent it (ADR-0038). */
function answerCommand(value: object): ParsedCommand {
  const { question, answers } = value as {
    readonly question?: unknown;
    readonly answers?: unknown;
  };
  if (!isEventId(question)) {
    return {
      ok: false,
      problem: 'An answer command needs a "question": the id of a question_asked event',
    };
  }
  const read = Array.isArray(answers) ? answers.map(answerOf) : [];
  const fit = read.filter((each) => each !== undefined);
  if (fit.length === 0 || fit.length !== read.length) {
    return {
      ok: false,
      problem:
        'An answer command needs "answers", one per question: each with "chosen", the labels picked, and "text", the user\'s own words, as it has them',
    };
  }
  return { ok: true, command: { kind: "answer", question, answers: fit } };
}

/** One answer as a client sent it, its words trimmed; `undefined` when it is not one. */
function answerOf(value: unknown): QuestionAnswer | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const { chosen = [], text } = value as { readonly chosen?: unknown; readonly text?: unknown };
  if (!Array.isArray(chosen)) return undefined;
  const labels = chosen.filter((label): label is string => typeof label === "string");
  if (labels.length !== chosen.length) return undefined;
  if (text !== undefined && typeof text !== "string") return undefined;
  // Words that say nothing are no words, as with a denial.
  const said = typeof text === "string" && text.trim() !== "" ? { text: text.trim() } : {};
  return { chosen: labels, ...said };
}

function agentCommand(
  kind: "save_agent" | "delete_agent" | "save_memory",
  value: object,
): ParsedCommand {
  const { name, description, prompt, provider, model, rules, from, text } = value as {
    readonly name?: unknown;
    readonly description?: unknown;
    readonly prompt?: unknown;
    readonly provider?: unknown;
    readonly model?: unknown;
    readonly rules?: unknown;
    readonly from?: unknown;
    readonly text?: unknown;
  };
  if (typeof name !== "string" || !PROMPT_NAME.test(name)) {
    return { ok: false, problem: `A ${kind} command needs a "name": an agent's name` };
  }
  if (kind === "delete_agent") return { ok: true, command: { kind, name } };
  if (kind === "save_memory") {
    if ((from !== "project" && from !== "yours") || typeof text !== "string") {
      return {
        ok: false,
        problem:
          'A save_memory command needs "from", "project" or "yours", and a "text": the whole memory',
      };
    }
    return { ok: true, command: { kind, name, from, text } };
  }
  const named = [provider, model].every(
    (field) => field === undefined || typeof field === "string",
  );
  // Only the rules' shape: which tools a profile may name is the profile's check (ADR-0046).
  const ruled =
    rules === undefined ||
    (typeof rules === "object" &&
      rules !== null &&
      !Array.isArray(rules) &&
      Object.values(rules).every((effect) => effect === "allow" || effect === "deny"));
  if (typeof description !== "string" || typeof prompt !== "string" || !named || !ruled) {
    return {
      ok: false,
      problem:
        'A save_agent command needs a "description" and a "prompt", a "provider" and "model" only as text, and "rules" only as tools named "allow" or "deny"',
    };
  }
  return {
    ok: true,
    command: {
      kind,
      name,
      description,
      prompt,
      ...(typeof provider === "string" ? { provider } : {}),
      ...(typeof model === "string" ? { model } : {}),
      ...(rules === undefined ? {} : { rules: rules as ProfileRules }),
    },
  };
}

/** A cache lifetime, as a command names it (ADR-0031). */
function isLifetime(value: unknown): value is CacheLifetime {
  return value === "5m" || value === "1h";
}

/** The most characters a name the user gives may have, so a list of them stays readable. */
export const MAX_NAME = 80;

/**
 * A name as the user gave it, each run of white space made one space and its
 * ends trimmed; the empty name takes a name away. `undefined` when it is no
 * name: not text, longer than `MAX_NAME` characters, or holding a control
 * character, since a name is shown wherever its agent is.
 */
export function nameOf(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.replace(/\s+/g, " ").trim();
  if ([...name].length > MAX_NAME || /\p{Cc}/u.test(name)) return undefined;
  return name;
}

/** An event is named by its id, a whole number from 1. */
function isEventId(value: unknown): value is EventId {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/** Checks a save of the settings: known names only, each in one list, values as strings, and something to do. */
function settingsCommand(value: object): ParsedCommand {
  const {
    set = {},
    clear = [],
    keep = [],
  } = value as {
    readonly set?: unknown;
    readonly clear?: unknown;
    readonly keep?: unknown;
  };
  const known: ReadonlySet<string> = new Set(SETTING_NAMES);
  const isName = (name: unknown): name is SettingName =>
    typeof name === "string" && known.has(name);
  if (typeof set !== "object" || set === null || Array.isArray(set)) {
    return { ok: false, problem: 'A save_settings command\'s "set" must be an object of settings' };
  }
  const entries = Object.entries(set);
  if (!entries.every(([name, given]) => isName(name) && typeof given === "string")) {
    return {
      ok: false,
      problem: 'Each field of "set" must be a setting\'s name, its value a string',
    };
  }
  if (
    !Array.isArray(clear) ||
    !clear.every(isName) ||
    !Array.isArray(keep) ||
    !keep.every(isName)
  ) {
    return { ok: false, problem: '"clear" and "keep" must each be a list of settings\' names' };
  }
  const named = [...entries.map(([name]) => name), ...clear, ...keep];
  if (named.length === 0)
    return { ok: false, problem: "A save_settings command must change something" };
  if (new Set(named).size !== named.length) {
    return { ok: false, problem: "A setting may be named once in a save_settings command" };
  }
  return {
    ok: true,
    command: {
      kind: "save_settings",
      set: Object.fromEntries(entries) as Partial<Record<SettingName, string>>,
      clear,
      keep,
    },
  };
}
