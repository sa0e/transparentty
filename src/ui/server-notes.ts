import type { AgentEvent } from "../core/agent-event.ts";

/**
 * Notes about the local protocol server: that it is listening, what it
 * refused, and what a client asked for.
 */

type Refusal = Extract<AgentEvent, { readonly kind: "server_request_refused" }>;

const REASONS: Record<Refusal["reason"], string> = {
  host: "its Host header names another server",
  origin: "requests from web pages are not allowed",
  token: "wrong or missing token",
};

export function formatServerStarted(host: string, port: number): string {
  return `[listening on http://${host}:${port}]\n`;
}

/**
 * The secret a client needs. It is shown once, here, and is in no event.
 * Anyone who can read this terminal can drive the agent while it runs.
 */
export function formatToken(token: string): string {
  return `[token: ${token}]\n`;
}

/** One line for a refused request. Its path and origin were chosen by whoever sent it. */
export function formatRefusal(refusal: Refusal): string {
  const from = refusal.origin === undefined ? "" : ` from ${visible(refusal.origin)}`;
  const more = refusal.last === true ? " (further refusals are not shown)" : "";
  return `[refused ${refusal.method} ${visible(refusal.path)}${from}: ${REASONS[refusal.reason]}${more}]\n`;
}

export function formatClientPrompt(text: string): string {
  return `[prompt from a client] ${text}\n`;
}

/** Text from an untrusted sender with every control character spelled out, so it cannot steer the terminal. */
function visible(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes.
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, (character) => {
    return `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
}
