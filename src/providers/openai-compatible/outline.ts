/**
 * Reads a Chat Completions request back into an outline: which settings it
 * carried, and which items the model was given to read.
 *
 * It works from the body that was sent. A message whose fields it knows
 * exactly becomes a `text` item, and a `thinking` item for its
 * `reasoning_content`; anything else is kept whole as `other`, so that nothing
 * in a request goes unseen because this code is behind the endpoint.
 */

import type { ContextItem, RequestOutline } from "../../core/context.ts";
import type { WireRequest } from "../../core/wire-observer.ts";
import { isRecord } from "../json.ts";

export function outlineChatRequest(request: WireRequest): RequestOutline {
  let body: unknown;
  try {
    body = JSON.parse(request.body);
  } catch {
    return unread("The request body is not JSON.");
  }
  if (!isRecord(body)) return unread("The request body is not a JSON object.");
  // Everything that is not for the model to read is a setting, whatever its name.
  const { messages, ...settings } = body;
  return {
    settings: Object.entries(settings).map(([name, value]) => ({
      name,
      value: JSON.stringify(value),
    })),
    items: Array.isArray(messages)
      ? messages.flatMap(messageItems)
      : messages === undefined
        ? []
        : [other("", messages)],
  };
}

function unread(reason: string): RequestOutline {
  return { settings: [], items: [], unread: reason };
}

/** The fields a message may have and still be read: its role, its text, and its reasoning. */
const KNOWN = new Set(["role", "content", "reasoning_content"]);

function messageItems(message: unknown): ContextItem[] {
  if (!isRecord(message)) return [other("", message)];
  const { role, content, reasoning_content: reasoning } = message;
  if (typeof role !== "string" || typeof content !== "string") return [other("", message)];
  if (Object.keys(message).some((field) => !KNOWN.has(field))) return [other(role, message)];
  if (reasoning !== undefined && typeof reasoning !== "string") return [other(role, message)];
  return [
    ...(reasoning === undefined ? [] : [{ role, kind: "thinking" as const, text: reasoning }]),
    { role, kind: "text", text: content },
  ];
}

/** Something this code does not model, kept as it was sent. */
function other(role: string, value: unknown): ContextItem {
  return { role, kind: "other", text: JSON.stringify(value) };
}
