import type { AgentEvent, ConversationOrigin, EventId } from "../core/agent-event.ts";

/**
 * Notes about the local protocol server: that it is listening, what it
 * refused, and what a client asked for.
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

/**
 * Says that a client started a conversation that takes over the beginning of
 * another, and what of that beginning stays thrown away in it.
 */
/** A conversation a client started from nothing, and who answers it. */
export function formatStarted(started: {
  readonly id: EventId;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
}): string {
  const { id, provider, model } = started;
  const by =
    provider === undefined
      ? ""
      : `, answered by ${provider}${model === undefined ? "" : ` · ${model}`}`;
  return `[a client started conversation ${id} from nothing${by}]\n`;
}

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

/**
 * Says that a client took an item out of what is sent to the model, or put it
 * back. `conversation` is given when it was done in another than the first.
 */
export function formatContextEdit(
  edit: Extract<AgentEvent, { kind: "context_item_removed" | "context_item_restored" }>,
  conversation?: EventId,
): string {
  const where = conversation === undefined ? "" : ` in conversation ${conversation}`;
  return edit.kind === "context_item_removed"
    ? `[a client removed item ${edit.item} from what is sent to the model${where}]\n`
    : `[a client restored item ${edit.item} to what is sent to the model${where}]\n`;
}

/** Text from an untrusted sender with every control character spelled out, so it cannot steer the terminal. */
function visible(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes.
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, (character) => {
    return `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
}
