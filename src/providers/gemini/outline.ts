/**
 * Reads an Interactions request back into an outline: which settings it
 * carried, `store` among them, and which items the model was given to read.
 *
 * It works from the body that was sent. A step whose fields it knows exactly
 * becomes items: a text for each part of a user's input or a reply's output,
 * a `thinking` item for a thought, a `tool_call` for a call and a
 * `tool_result` for a result. Steps have no role, so each is given the
 * harness's word for who wrote it. Anything else is kept whole as `other`,
 * with Google's name for it, so nothing in a request goes unseen because this
 * code is behind the API.
 */

import type { ContextItem, RequestOutline } from "../../core/context.ts";
import type { WireRequest } from "../../core/wire-observer.ts";
import { isRecord, type JsonObject } from "../json.ts";

export function outlineInteractionsRequest(request: WireRequest): RequestOutline {
  let body: unknown;
  try {
    body = JSON.parse(request.body);
  } catch {
    return unread("The request body is not JSON.");
  }
  if (!isRecord(body)) return unread("The request body is not a JSON object.");
  // Everything that is not for the model to read is a setting, whatever its name: `store` too.
  const { tools, system_instruction: system, input, ...settings } = body;
  return {
    settings: Object.entries(settings).map(([name, value]) => ({
      name,
      value: JSON.stringify(value),
    })),
    // The tools, the system instruction, then the conversation, as the other outlines have them.
    items: [
      ...(tools === undefined ? [] : toolItems(tools)),
      ...(system === undefined
        ? []
        : [
            typeof system === "string"
              ? { role: "system", kind: "text" as const, text: system }
              : other("system", "system_instruction", system),
          ]),
      ...(Array.isArray(input)
        ? input.flatMap(stepItems)
        : input === undefined
          ? []
          : [other("", "input", input)]),
    ],
  };
}

/** Each tool offered, as it was sent. One that is not a function is kept whole. */
function toolItems(tools: unknown): ContextItem[] {
  if (!Array.isArray(tools)) return [other("", "tools", tools)];
  return tools.map((tool) => {
    const { type, name } = isRecord(tool) ? tool : {};
    return type === "function" && typeof name === "string"
      ? { role: "", kind: "tool", name, text: JSON.stringify(tool) }
      : other("", "tool", tool);
  });
}

function unread(reason: string): RequestOutline {
  return { settings: [], items: [], unread: reason };
}

/** Who wrote each kind of step, in the harness's words. */
const ROLES: Readonly<Record<string, string>> = {
  user_input: "user",
  thought: "assistant",
  model_output: "assistant",
  function_call: "assistant",
  function_result: "tool",
};

function stepItems(step: unknown): ContextItem[] {
  const { type } = isRecord(step) ? step : {};
  if (!isRecord(step) || typeof type !== "string") return [other("", undefined, step)];
  const role = ROLES[type] ?? "";
  return knownItems(role, type, step) ?? [other(role, type, step)];
}

/** A step of a shape the format has, as its items; `undefined` for any other. */
function knownItems(role: string, type: string, step: JsonObject): ContextItem[] | undefined {
  const fields = fieldsOf(step);
  const {
    content,
    signature,
    summary,
    id,
    name,
    arguments: input,
    call_id: answers,
    result,
  } = step;
  switch (type) {
    case "user_input":
    case "model_output": {
      const texts = fields === "content,type" ? textsOf(content) : undefined;
      return texts?.map((text): ContextItem => ({ role, kind: "text", text }));
    }
    case "thought": {
      const texts = summary === undefined ? [] : textsOf(summary);
      if (texts === undefined || !/^(signature,)?(summary,)?type$/.test(fields)) return undefined;
      const signed = typeof signature === "string" && signature !== "";
      return [
        { role, kind: "thinking", text: texts.join(""), ...(signed ? { signed: true } : {}) },
      ];
    }
    case "function_call":
      return fields === "arguments,id,name,type" &&
        typeof id === "string" &&
        typeof name === "string" &&
        isRecord(input)
        ? [{ role, kind: "tool_call", name, callId: id, text: JSON.stringify(input) }]
        : undefined;
    case "function_result": {
      const { content: returned } = isRecord(result) ? result : {};
      const whole = isRecord(result) && fieldsOf(result) === "content";
      const texts = whole ? textsOf(returned) : undefined;
      const named = typeof answers === "string" && typeof name === "string";
      return fields === "call_id,name,result,type" && named && texts
        ? [{ role, kind: "tool_result", callId: answers, text: texts.join("") }]
        : undefined;
    }
    default:
      return undefined;
  }
}

/** The texts of a list of one or more parts that are all text, as the format sends them; `undefined` otherwise. */
function textsOf(content: unknown): string[] | undefined {
  if (!Array.isArray(content) || content.length === 0) return undefined;
  const texts: string[] = [];
  for (const part of content) {
    const { type, text } = isRecord(part) ? part : {};
    if (!isRecord(part) || fieldsOf(part) !== "text,type" || type !== "text") return undefined;
    if (typeof text !== "string") return undefined;
    texts.push(text);
  }
  return texts;
}

/** The names of an object's fields, sorted, to compare with the fields a known shape has. */
function fieldsOf(value: Record<string, unknown>): string {
  return Object.keys(value).sort().join();
}

/** Something this code does not model, kept as it was sent. `role` is empty when none can be told. */
function other(role: string, providerKind: string | undefined, sent: unknown): ContextItem {
  return {
    role,
    kind: "other",
    ...(providerKind === undefined ? {} : { providerKind }),
    text: JSON.stringify(sent),
  };
}
