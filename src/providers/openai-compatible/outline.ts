/**
 * Reads a Chat Completions request back into an outline: which settings it
 * carried, and which items the model was given to read.
 *
 * It works from the body that was sent. A message whose fields it knows
 * exactly becomes a `text` item, a `thinking` item for its
 * `reasoning_content` and a `tool_call` item for each of its `tool_calls`; a
 * `tool` message becomes a `tool_result`, and each tool offered a `tool`.
 * Anything else is kept whole as `other`, so that nothing in a request goes
 * unseen because this code is behind the endpoint.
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
  const { tools, messages, ...settings } = body;
  return {
    settings: Object.entries(settings).map(([name, value]) => ({
      name,
      value: JSON.stringify(value),
    })),
    items: [
      ...(tools === undefined ? [] : toolItems(tools)),
      ...(Array.isArray(messages)
        ? messages.flatMap(messageItems)
        : messages === undefined
          ? []
          : [other("", messages)]),
    ],
  };
}

/** Each tool offered, as it was sent. One that is not a function the endpoint takes is kept whole. */
function toolItems(tools: unknown): ContextItem[] {
  if (!Array.isArray(tools)) return [other("", tools)];
  return tools.map((tool) => {
    const { function: described } = isRecord(tool) ? tool : {};
    const { name } = isRecord(described) ? described : {};
    return typeof name === "string"
      ? { role: "", kind: "tool", name, text: JSON.stringify(tool) }
      : other("", tool);
  });
}

function unread(reason: string): RequestOutline {
  return { settings: [], items: [], unread: reason };
}

/** The fields a message may have and still be read: its role, its text, its reasoning, its calls, the call it answers. */
const KNOWN = new Set(["role", "content", "reasoning_content", "tool_calls", "tool_call_id"]);

function messageItems(message: unknown): ContextItem[] {
  if (!isRecord(message)) return [other("", message)];
  const {
    role,
    content,
    reasoning_content: reasoning,
    tool_calls: calls,
    tool_call_id: answers,
  } = message;
  if (typeof role !== "string" || typeof content !== "string") return [other("", message)];
  if (Object.keys(message).some((field) => !KNOWN.has(field))) return [other(role, message)];
  if (reasoning !== undefined && typeof reasoning !== "string") return [other(role, message)];
  // A result is a message of its own that names its call, and holds nothing else.
  if (answers !== undefined) {
    return role === "tool" &&
      typeof answers === "string" &&
      calls === undefined &&
      reasoning === undefined
      ? [{ role, kind: "tool_result", callId: answers, text: content }]
      : [other(role, message)];
  }
  const made = calls === undefined ? [] : callItems(role, calls);
  if (made === undefined) return [other(role, message)];
  return [
    ...(reasoning === undefined ? [] : [{ role, kind: "thinking" as const, text: reasoning }]),
    // A message that only calls tools has no text to read.
    ...(content === "" && made.length > 0 ? [] : [{ role, kind: "text" as const, text: content }]),
    ...made,
  ];
}

/**
 * Each call of a message, its input as the text sent; `undefined` when one is
 * not a function call with exactly the fields this reader knows, so that a
 * field it does not show keeps the whole message as it was sent.
 */
function callItems(role: string, calls: unknown): ContextItem[] | undefined {
  if (!Array.isArray(calls)) return undefined;
  const items: ContextItem[] = [];
  for (const call of calls) {
    if (!isRecord(call) || fieldsOf(call) !== "function,id,type") return undefined;
    const { id, type, function: called } = call;
    if (!isRecord(called) || fieldsOf(called) !== "arguments,name") return undefined;
    const { name, arguments: input } = called;
    if (type !== "function" || typeof id !== "string") return undefined;
    if (typeof name !== "string" || typeof input !== "string") return undefined;
    items.push({ role, kind: "tool_call", name, callId: id, text: input });
  }
  return items;
}

/** An object's field names, sorted and joined, to compare with the fields a shape has. */
function fieldsOf(value: { readonly [field: string]: unknown }): string {
  return Object.keys(value).sort().join();
}

/** Something this code does not model, kept as it was sent. */
function other(role: string, value: unknown): ContextItem {
  return { role, kind: "other", text: JSON.stringify(value) };
}
