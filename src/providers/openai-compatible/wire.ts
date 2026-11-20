/**
 * The Chat Completions API's request body and error envelope, as an
 * OpenAI-compatible endpoint takes and sends them (ADR-0022). The shapes were
 * seen on the owner's local endpoint on 2026-11-12 and 2026-11-13
 * (`docs/research/2026-11-13-openai-compatible-second-probe.md`).
 */

import type { ListedModel, ModelMessage, ModelRequest } from "../../core/provider.ts";
import { isRecord } from "../json.ts";

/**
 * One message as the API takes it. `reasoning_content` is how this family
 * names reasoning; an assistant's calls are its `tool_calls`, and each result
 * is a message of its own, `role: "tool"`, that names its call.
 */
export type ChatMessage = {
  readonly role: "user" | "assistant" | "system" | "tool";
  readonly content: string;
  readonly reasoning_content?: string;
  readonly tool_calls?: readonly ChatToolCall[];
  readonly tool_call_id?: string;
};

/** A call as an assistant message carries it: the input as the text it arrived as. */
export type ChatToolCall = {
  readonly id: string;
  readonly type: "function";
  readonly function: { readonly name: string; readonly arguments: string };
};

/** A tool as the API takes it. */
export type ChatTool = {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: { readonly [keyword: string]: unknown };
  };
};

/** The request body. The client adds `stream: true`. */
export type ChatRequest = {
  readonly model: string;
  readonly max_tokens: number;
  /** Token counts come only when asked for; the provider of the probe sent none otherwise. */
  readonly stream_options: { readonly include_usage: true };
  readonly tools?: readonly ChatTool[];
  readonly messages: readonly ChatMessage[];
};

/**
 * Turns a request in the harness's terms into a Chat Completions body. A
 * message's text blocks become its `content`. Reasoning that reached this far
 * goes back as `reasoning_content`; under this provider's rule, `never`, the
 * selection has left it out already. A message of tool results becomes one
 * `tool` message per result. The format has no mark for a result that failed,
 * so a failure is said only in its text, which says what went wrong.
 */
export function toChatRequest(request: ModelRequest): ChatRequest {
  const { tools = [] } = request;
  return {
    model: request.model,
    max_tokens: request.maxTokens,
    stream_options: { include_usage: true },
    ...(tools.length === 0
      ? {}
      : {
          tools: tools.map(({ name, description, inputSchema }) => ({
            type: "function" as const,
            function: { name, description, parameters: inputSchema },
          })),
        }),
    messages: [
      ...(request.system === undefined
        ? []
        : // One message for the whole system prompt, its parts a blank line apart (ADR-0030).
          [{ role: "system" as const, content: request.system.join("\n\n") }]),
      ...request.messages.flatMap(toChatMessages),
    ],
  };
}

function toChatMessages(message: ModelMessage): ChatMessage[] {
  if (message.role === "tool") {
    const results = message.blocks.flatMap((block) =>
      block.type === "tool_result"
        ? [{ role: "tool" as const, tool_call_id: block.callId, content: block.text }]
        : [],
    );
    // A text after the results, as relief's ask (ADR-0044), goes out as the user's message after them.
    const after = message.blocks.flatMap((block) => (block.type === "text" ? [block.text] : []));
    return after.length === 0
      ? results
      : [...results, { role: "user" as const, content: after.join("\n\n") }];
  }
  const text = message.blocks.flatMap((block) => (block.type === "text" ? [block.text] : []));
  const reasoning = message.blocks.flatMap((block) =>
    block.type === "thinking" ? [block.text] : [],
  );
  const calls = message.blocks.flatMap((block): ChatToolCall[] =>
    block.type === "tool_call"
      ? [
          {
            id: block.callId,
            type: "function",
            // A call that sent no input text is sent as an empty object, which is how it was read.
            function: { name: block.name, arguments: block.input === "" ? "{}" : block.input },
          },
        ]
      : [],
  );
  return [
    {
      role: message.role,
      // A user's texts, such as a prompt and a summary, are set apart; a reply's are its own, as they came.
      content: text.join(message.role === "user" ? "\n\n" : ""),
      ...(reasoning.length === 0 ? {} : { reasoning_content: reasoning.join("") }),
      ...(calls.length === 0 ? {} : { tool_calls: calls }),
    },
  ];
}

/**
 * What an error body says, as far as it says it: `{error: {message, type,
 * code}}`. Every field is optional, because the body may not be JSON at all.
 */
export function readErrorEnvelope(body: unknown): ErrorEnvelope {
  const { error } = isRecord(body) ? body : {};
  const { message, type, code } = isRecord(error) ? error : {};
  return {
    message: typeof message === "string" ? message : undefined,
    errorType: typeof type === "string" ? type : undefined,
    code: typeof code === "string" ? code : undefined,
  };
}

export type ErrorEnvelope = {
  readonly message: string | undefined;
  readonly errorType: string | undefined;
  readonly code: string | undefined;
};

/**
 * Whether an error says the request's context is longer than the model's
 * window (ADR-0044): OpenAI's code `context_length_exceeded`, which the
 * owner's server also sent, in a stream that had begun, on 2026-11-19.
 */
export function refusedForWindow({ code }: ErrorEnvelope): boolean {
  return code === "context_length_exceeded";
}

/** An answer to `GET /models` that is not a list of models. */
export class MalformedListError extends Error {
  override readonly name = "MalformedListError";
}

/**
 * The answer to `GET /models` (ADR-0029): OpenAI's `{"data": [{"id": …}]}`.
 * A server that also names its models (`display_name`, which the owner's
 * does) has the name kept. Nothing says whether a model reasons. The window
 * a model is loaded with, `context_length`, is its `inputLimit`, and the
 * most it takes, `native_context_length`, its `nativeLimit` (ADR-0044): the
 * owner's server gives both for a loaded model, and neither for the others.
 * A count that is not a whole number above nought is left out.
 *
 * @throws {MalformedListError} if the answer is not a list of models with ids.
 */
export function readModelList(body: unknown): readonly ListedModel[] {
  const { data } = isRecord(body) ? body : {};
  if (!Array.isArray(data)) throw new MalformedListError('A list of models has no "data" array');
  return data.map((entry: unknown, index): ListedModel => {
    const {
      id,
      display_name: name,
      context_length: loaded,
      native_context_length: native,
    } = isRecord(entry) ? entry : {};
    if (typeof id !== "string") {
      throw new MalformedListError(`data[${index}] is a model without an "id"`);
    }
    const inputLimit = positiveCount(loaded);
    const nativeLimit = positiveCount(native);
    return {
      id,
      ...(typeof name !== "string" || name === id ? {} : { name }),
      ...(inputLimit === undefined ? {} : { inputLimit }),
      ...(nativeLimit === undefined ? {} : { nativeLimit }),
    };
  });
}

function positiveCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}
