import type {
  AgentEvent,
  ConversationOrigin,
  EventId,
  RefusedPart,
  ShowTry,
} from "../core/agent-event.ts";
import { NEXT_START_SETTINGS, type SettingName } from "../core/settings.ts";
import { spelledOut } from "./text.ts";

/**
 * Notes about the run and its local protocol server: that it is listening,
 * where its session is saved, what it refused, and what a client asked for.
 */

type Refusal = Extract<AgentEvent, { readonly kind: "server_request_refused" }>;

const REASONS: Record<Refusal["reason"], string> = {
  host: "its Host header names another server",
  origin: "requests from other sites' pages are not allowed",
  token: "wrong or missing token",
};

export function formatServerStarted(host: string, port: number): string {
  return `[listening on http://${host}:${port}]\n`;
}

/** Names the session now saved, and its file; one opened again says from where it goes on (ADR-0028). */
export function formatSessionStarted(
  session: string,
  file: string,
  resumedAfter?: number,
  lostLine?: true,
): string {
  if (resumedAfter === undefined) return `[session ${session}, saved in ${file}]\n`;
  const lost = lostLine === true ? "; a half-written last line was left out" : "";
  return `[session ${session} opened, going on after event ${resumedAfter}${lost}; saved in ${file}]\n`;
}

/** Says the session ends here in this run, and which one is opened instead. */
export function formatSessionClosed(session: string, next: string): string {
  return `[session ${session} closed; opening ${next}]\n`;
}

/** Says what a conversation's system prompt is made of, part by part, and where each came from (ADR-0030). */
export function formatSystemPrompt(parts: readonly { name: string; file?: string }[]): string {
  // A part with no file is a prompt the program ships, read from the program (ADR-0060).
  const from = (file: string | undefined) => file ?? "the program's stock prompts";
  return `[system prompt: ${parts.map(({ name, file }) => `${name} from ${from(file)}`).join("; ")}]\n`;
}

/** Says which agent a conversation is answered as, from which file, and what it is for (ADR-0030). */
export function formatAgentSet(
  name: string,
  file: string,
  description: string,
  rules: Readonly<Record<string, string>> = {},
): string {
  // The profile's rules as written (ADR-0046); each call's line says what decided it.
  const named = Object.entries(rules).map(([tool, effect]) => `${tool} ${effect}`);
  const ruled = named.length === 0 ? "" : ` · rules: ${named.join(", ")}`;
  return `[agent ${name} from ${file}: ${description}${ruled}]\n`;
}

/** Says that one of the user's agents was saved from the page, and where (ADR-0030). */
export function formatAgentSaved(name: string, file: string): string {
  return `[saved your agent ${name} in ${file}; new conversations as it use it]\n`;
}

/** Says that one of the user's agents was deleted from the page; its memory stays. */
export function formatAgentDeleted(name: string, file: string): string {
  return `[deleted your agent ${name}, ${file}; its memory is kept]\n`;
}

/** Says that an agent's memory was written from the page. */
export function formatMemorySaved(name: string, file: string): string {
  return `[saved the memory of ${name} in ${file}; its next conversations read it]\n`;
}

/** Says how long a conversation's start is now to be kept in the provider's cache (ADR-0031). */
export function formatCacheLifetime(conversation: number | undefined, lifetime: string): string {
  const how = lifetime === "1h" ? "an hour" : "5 minutes";
  return `[conversation ${conversation ?? "?"}: the provider is asked to keep its start for ${how}, from its next request]\n`;
}

/** Says the effort a conversation works at from its next request (ADR-0037). */
export function formatEffortSet(conversation: number | undefined, effort: string): string {
  return `[conversation ${conversation ?? "?"}: the model is asked to work at ${effort} effort, from its next request]\n`;
}

/** Says the name the user gave a conversation, or that they took its name away. */
export function formatAgentRenamed(
  conversation: number | undefined,
  name: string | undefined,
): string {
  const what = name === undefined ? "its name taken away" : `named ${JSON.stringify(name)}`;
  return `[conversation ${conversation ?? "?"}: ${what}]\n`;
}

/** Says the name the user gave a session, kept in `file`, or that they took it away (ADR-0057). */
export function formatSessionRenamed(
  session: string,
  name: string | undefined,
  file: string,
): string {
  if (name === undefined) return `[session ${session}: its name taken away, from ${file}]\n`;
  return `[session ${session}: named ${JSON.stringify(name)}, in ${file}]\n`;
}

/** Says that a conversation was closed for good, by the user or with its boss. */
export function formatAgentClosed(conversation: number | undefined, withBoss: boolean): string {
  const how = withBoss ? "closed with its boss" : "closed for good";
  return `[conversation ${conversation ?? "?"}: ${how}; it takes no more prompts]\n`;
}

/** Says whether a conversation's tool results are now rationed, and by whom (ADR-0032). */
export function formatRationingSet(
  conversation: number | undefined,
  on: boolean,
  provider: string,
  model: string,
): string {
  return on
    ? `[conversation ${conversation ?? "?"}: each tool result is rationed by ${provider} · ${model} when its turn ends]\n`
    : `[conversation ${conversation ?? "?"}: tool results are no longer rationed]\n`;
}

/** Says that a tool result was rationed, from how many characters to how many, or that it was left whole. */
export function formatRationed(
  item: number,
  before: number | undefined,
  text: string,
  applied: boolean,
): string {
  return applied
    ? `[rationed item ${item}: ${before ?? "?"} characters to ${text.length}]\n`
    : `[item ${item} left whole: the rationing gave nothing shorter]\n`;
}

/** Says that the program wrote one of the user's prompts from its stock template, and what it is for; in logs from before ADR-0060. */
export function formatPromptFileWritten(file: string): string {
  // The other files the program writes when missing (ADR-0032, ADR-0043, ADR-0044, ADR-0059).
  const told = file.endsWith("/ration.md")
    ? "what each rationing of a tool result is told"
    : file.endsWith("/summary.md")
      ? "what each summary of old turns is told"
      : file.endsWith("/output-limit.md")
        ? "what a model is told when its reply reaches its output limit"
        : file.endsWith("/relief.md")
          ? "what a model is asked when its context nears its window"
          : file.endsWith("/relief-start.md")
            ? "what a model is asked when a turn starts past its context's ceiling"
            : file.endsWith("/session-title.md")
              ? "how a new session's first agent is asked for the session's title"
              : "what every new conversation is told";
  return `[wrote ${file} from the stock template; edit it to change ${told}]\n`;
}

/** Says that a project's prompt file was not read, and why: the fence on a project's files. */
export function formatPromptFileRefused(refused: RefusedPart): string {
  const why =
    refused.why === "outside"
      ? "is a link that leads outside the folder"
      : refused.why === "denied"
        ? "leads to a file on the deny list"
        : refused.why === "not_a_file"
          ? "is not a regular file"
          : `cannot be read (${refused.code ?? "an unknown error"})`;
  return refused.part === "agents_md"
    ? `[AGENTS.md not sent: ${refused.file} ${why}]\n`
    : `[the project's prompt ${refused.name} not used: ${refused.file} ${why}]\n`;
}

/** Says that one of the user's prompts was saved from the page, and where (ADR-0030). */
export function formatPromptSaved(name: string, file: string): string {
  return `[saved your prompt ${name} in ${file}; new conversations use it]\n`;
}

/** Says which settings were saved from the page, a key only by its name, and which wait for the next start (ADR-0049). */
export function formatSettingsSaved(
  file: string,
  changed: readonly { readonly name: SettingName }[],
): string {
  const names = (wait: boolean) =>
    changed
      .flatMap(({ name }) => (NEXT_START_SETTINGS.has(name) === wait ? [name] : []))
      .join(", ");
  const now = names(false);
  const later = names(true);
  const when = [
    ...(now === "" ? [] : [`${now} in effect now`]),
    ...(later === "" ? [] : [`${later} from the next start`]),
  ].join("; ");
  return `[saved in ${file}: ${when}]\n`;
}

/** Says that one of the user's prompts was deleted from the page. */
export function formatPromptDeleted(name: string, file: string): string {
  return `[deleted your prompt ${name}, ${file}]\n`;
}

/** Says how many models a provider listed (ADR-0029). */
export function formatModelsListed(provider: string, count: number): string {
  return `[${provider} lists ${count} model${count === 1 ? "" : "s"}]\n`;
}

/** Says that a provider gave no list of models, and why; its model set up can still be chosen. */
export function formatModelsUnlisted(provider: string, reason: string): string {
  return `[${provider} gave no list of models: ${reason}]\n`;
}

/** Says what a provider's account has spent this month, to the cent, as it said it, and how fresh that is (ADR-0056). */
export function formatAccountRead(
  provider: string,
  month: string,
  spent: number,
  refreshedAt: string | undefined,
): string {
  const fresh = refreshedAt === undefined ? "" : `, complete to ${refreshedAt}`;
  return `[${provider}'s account has spent $${spent.toFixed(2)} in ${month}${fresh}]\n`;
}

/** Says that a provider's account was not read, and why. */
export function formatAccountNotRead(provider: string, reason: string): string {
  return `[${provider}'s account was not read: ${reason}]\n`;
}

/** Says that the session is no longer saved, from which event on, and that the run goes on. */
export function formatSessionWriteFailed(code: string, after: number): string {
  return `[the session is no longer saved (${code}): nothing after event ${after} is on disk; this run goes on in memory]\n`;
}

/** Says that a new session will work in another folder (ADR-0034). */
export function formatSessionFolderSet(session: string, folder: string): string {
  return `[session ${session} works in ${visible(folder)}]\n`;
}

/** Says that a session's folder could not be opened, so the session is there to be read only. */
export function formatSessionFolderGone(session: string, folder: string, problem: string): string {
  return `[session ${session} works in ${visible(folder)}, which cannot be opened (${visible(problem)}): it can be read, and nothing new runs in it]\n`;
}

/** Says that the file manager was asked to show a session's file (ADR-0033). */
export function formatFileShowAsked(session: string, file: string): string {
  return `[asked the file manager to show session ${session}, ${visible(file)}]\n`;
}

/**
 * What came of it: the file shown and selected, only its folder opened, or
 * nothing, with what each program that did not work said. A program's words
 * are its own, so they cannot steer the terminal.
 */
export function formatFileShown(selected: boolean | undefined, tries: readonly ShowTry[]): string {
  const failed = selected === undefined ? tries : tries.slice(0, -1);
  const said = failed
    .map(({ program, exit, problem }) => `${program}: ${visible(problem ?? `exited with ${exit}`)}`)
    .join("; ");
  if (selected === true)
    return `[the file manager shows it, selected${said === "" ? "" : ` (${said})`}]\n`;
  if (selected === false)
    return `[only its folder could be opened, the file not selected: ${said}]\n`;
  return `[the file could not be shown: ${said}]\n`;
}

/** A link from a reply, which the user asked to open in the browser (ADR-0045). */
export function formatLinkOpenAsked(address: string): string {
  return `[asked the browser to open ${visible(address)}]\n`;
}

/** What came of opening a link: nothing to say when it was opened, unless a try failed first. */
export function formatLinkOpened(opened: boolean, tries: readonly ShowTry[]): string {
  const said = (opened ? tries.slice(0, -1) : tries)
    .map(({ program, exit, problem }) => `${program}: ${visible(problem ?? `exited with ${exit}`)}`)
    .join("; ");
  if (opened) return `[the browser has it${said === "" ? "" : ` (${said})`}]\n`;
  return `[the link could not be opened: ${said}]\n`;
}

/** The open session's folder, which the user asked to see in the file manager (ADR-0033, decision 5). */
export function formatFolderOpenAsked(folder: string): string {
  return `[asked the file manager to open ${visible(folder)}]\n`;
}

/** What came of opening the folder: what each program that did not work said. */
export function formatFolderOpened(opened: boolean, tries: readonly ShowTry[]): string {
  const said = (opened ? tries.slice(0, -1) : tries)
    .map(({ program, exit, problem }) => `${program}: ${visible(problem ?? `exited with ${exit}`)}`)
    .join("; ");
  if (opened) return `[the file manager has it${said === "" ? "" : ` (${said})`}]\n`;
  return `[the folder could not be opened: ${said}]\n`;
}

/**
 * How to open the graphical interface. A token made for this run is shown
 * once, here, and is in no event: anyone who can read this terminal can drive
 * the agent while it runs. It rides after the `#`, the part of an address a
 * browser never sends to a server. A token from configuration is not shown.
 */
export function formatOpenAddress(host: string, port: number, token: string | undefined): string {
  const address = `http://${host}:${port}/`;
  return token === undefined
    ? `[open ${address} and enter the token set in TRANSPARENTTY_SERVER_TOKEN]\n`
    : `[open ${address}#token=${token}]\n`;
}

/** One line for a refused request. Its path and origin were chosen by whoever sent it. */
export function formatRefusal(refusal: Refusal): string {
  const from = refusal.origin === undefined ? "" : ` from ${visible(refusal.origin)}`;
  const more = refusal.last === true ? " (further refusals are not shown)" : "";
  return `[refused ${refusal.method} ${visible(refusal.path)}${from}: ${REASONS[refusal.reason]}${more}]\n`;
}

/** A prompt a client sent. `conversation` is given when it was said in another than the first. */
export function formatClientPrompt(text: string, conversation?: EventId): string {
  const where = conversation === undefined ? "" : `, conversation ${conversation}`;
  return `[prompt from a client${where}] ${text}\n`;
}

/** A prompt a boss gave a subagent: its task, or a later message (ADR-0039). */
export function formatSubagentTask(text: string, subagent: EventId | undefined): string {
  return `[to subagent ${subagent ?? "?"} from its boss] ${text}\n`;
}

/** A `delegate` call that waits for one of its boss's places (ADR-0039, decision 8). */
export function formatSubagentWaiting(running: number): string {
  return `[a subagent waits to start: its boss has ${running} running]\n`;
}

/** A conversation a client started from nothing, or a subagent its boss started (ADR-0039), and who answers it. */
export function formatStarted(started: {
  readonly id: EventId;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly boss?: EventId | undefined;
}): string {
  const { id, provider, model, boss } = started;
  const by =
    provider === undefined
      ? ""
      : `, answered by ${provider}${model === undefined ? "" : ` · ${model}`}`;
  if (boss !== undefined) return `[conversation ${boss} started subagent ${id}${by}]\n`;
  return `[a client started conversation ${id} from nothing${by}]\n`;
}

/**
 * Says that a client started a conversation that takes over the beginning of
 * another, and what of that beginning stays thrown away in it.
 */
export function formatSplit(split: {
  readonly id: EventId;
  readonly from: ConversationOrigin;
  readonly removed?: readonly EventId[] | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
}): string {
  const { id, from, removed = [], provider, model } = split;
  const items = removed.length === 1 ? "item" : "items";
  const off = removed.length === 0 ? "" : `, without ${items} ${removed.join(", ")}`;
  const by =
    provider === undefined
      ? ""
      : `, answered by ${provider}${model === undefined ? "" : ` · ${model}`}`;
  return `[a client started conversation ${id} after item ${from.after} of conversation ${from.conversation}${off}${by}]\n`;
}

/** How much of an edited text is printed; the rest is counted, as a tool's result is. */
const EDIT_SHOWN = 500;

/**
 * Says that a client took an item out of what is sent to the model, put it
 * back, edited its text or put its original back. `conversation` is given
 * when it was done in another than the first; `was` is how many characters
 * the item was sent with before an edit.
 */
export function formatContextEdit(
  edit: Extract<
    AgentEvent,
    {
      kind:
        | "context_item_removed"
        | "context_item_restored"
        | "context_item_edited"
        | "context_item_reverted";
    }
  >,
  conversation?: EventId,
  was?: number,
): string {
  const where = conversation === undefined ? "" : ` in conversation ${conversation}`;
  switch (edit.kind) {
    case "context_item_removed":
      return `[a client removed item ${edit.item} from what is sent to the model${where}]\n`;
    case "context_item_restored":
      return `[a client restored item ${edit.item} to what is sent to the model${where}]\n`;
    case "context_item_reverted":
      return `[a client put back the original of item ${edit.item} in what is sent to the model${where}]\n`;
    case "context_item_edited": {
      // The text is the client's: quoted as JSON, so a line break or a control character cannot steer the terminal.
      const shown = edit.text.slice(0, EDIT_SHOWN);
      const more = edit.text.length - shown.length;
      const rest = more > 0 ? `… (${more} more characters)` : "";
      const sizes =
        was === undefined
          ? `now ${edit.text.length} characters`
          : `${was} characters, now ${edit.text.length}`;
      return `[a client edited item ${edit.item} in what is sent to the model${where}: ${JSON.stringify(shown)}${rest} (${sizes})]\n`;
    }
  }
}

/** Text from an untrusted sender with every control character spelled out, so it cannot steer the terminal. */
function visible(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes.
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, spelledOut);
}
