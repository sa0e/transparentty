/**
 * Reads a Messages API request back into an outline: which settings it
 * carried, and which items the model was given to read.
 *
 * It works from the body that was sent, not from what the harness meant to
 * send. Only shapes it knows exactly become `text`, `thinking`, `tool`,
 * `tool_call` or `tool_result` items. A message or block with a field it does
 * not know is kept whole as `other`, so that nothing in a request goes unseen
 * because this code is behind the API.
 */

import type { ContextItem, RequestOutline } from "../../core/context.ts";
import type { WireRequest } from "../../core/wire-observer.ts";
import { isRecord } from "../json.ts";

export function outlineMessagesRequest(request: WireRequest): RequestOutline {
  let body: unknown;
  try {
    body = JSON.parse(request.body);
  } catch {
    return unread("The request body is not JSON.");
  }
  if (!isRecord(body)) return unread("The request body is not a JSON object.");

  // Everything that is not for the model to read is a setting, whatever its name.
  const { tools, system, messages, ...settings } = body;
  return {
    settings: Object.entries(settings).map(([name, value]) => ({
      name,
      value: JSON.stringify(value),
    })),
    // In the order the API reads them: the tools, the system prompt, then the messages.
    items: [
      ...(tools === undefined ? [] : toolItems(tools)),
      ...(system === undefined ? [] : contentItems("system", system)),
      ...(Array.isArray(messages) ? messages.flatMap(messageItems) : []),
      ...(messages === undefined || Array.isArray(messages)
        ? []
        : [other("", "messages", messages)]),
    ],
  };
}

/** Each tool offered, as it was sent. One that is not the shape the API takes is kept whole. */
function toolItems(tools: unknown): ContextItem[] {
  if (!Array.isArray(tools)) return [other("", "tools", tools)];
  return tools.map((tool) => {
    const { name } = isRecord(tool) ? tool : {};
    return typeof name === "string"
      ? { role: "", kind: "tool", name, text: JSON.stringify(tool) }
      : other("", "tool", tool);
  });
}

function unread(reason: string): RequestOutline {
  return { settings: [], items: [], unread: reason };
}

function messageItems(message: unknown): ContextItem[] {
  if (!isRecord(message)) return [other("", undefined, message)];
  const { role, content } = message;
  if (typeof role !== "string") return [other("", undefined, message)];
  if (fieldsOf(message) !== "content,role") return [other(role, undefined, message)];
  return contentItems(role, content);
}

/** Content is one text, or a list of blocks. */
function contentItems(role: string, content: unknown): ContextItem[] {
  if (typeof content === "string") return [{ role, kind: "text", text: content }];
  if (!Array.isArray(content)) return [other(role, undefined, content)];
  return content.map((block) => blockItem(role, block));
}

function blockItem(role: string, block: unknown): ContextItem {
  if (!isRecord(block)) return other(role, undefined, block);
  const { type, text, thinking, signature } = block;
  const fields = fieldsOf(block);
  if (type === "text" && fields === "text,type" && typeof text === "string") {
    return { role, kind: "text", text };
  }
  if (type === "thinking" && fields === "signature,thinking,type" && typeof thinking === "string") {
    const signed = typeof signature === "string" && signature !== "";
    return { role, kind: "thinking", text: thinking, ...(signed ? { signed: true } : {}) };
  }
  // A call goes back with what came with it, `caller` today, which is read past.
  const { id, name, input, content, tool_use_id: answers, is_error: isError } = block;
  const call = /^(caller,)?id,input,name,type$/.test(fields);
  if (type === "tool_use" && call && typeof id === "string" && typeof name === "string") {
    return { role, kind: "tool_call", name, callId: id, text: JSON.stringify(input) };
  }
  const result = /^content,(is_error,)?tool_use_id,type$/.test(fields);
  if (
    type === "tool_result" &&
    result &&
    typeof answers === "string" &&
    typeof content === "string"
  ) {
    const failed = isError === true ? { failed: true as const } : {};
    return { role, kind: "tool_result", callId: answers, text: content, ...failed };
  }
  return other(role, typeof type === "string" ? type : undefined, block);
}

/** The names of an object's fields, sorted, to compare with the fields a known shape has. */
function fieldsOf(value: Record<string, unknown>): string {
  return Object.keys(value).sort().join();
}

/** Something this code does not model, kept as it was sent. `role` is empty when the request named none. */
function other(role: string, providerKind: string | undefined, sent: unknown): ContextItem {
  return {
    role,
    kind: "other",
    ...(providerKind === undefined ? {} : { providerKind }),
    text: JSON.stringify(sent),
  };
}
