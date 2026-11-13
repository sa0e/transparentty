/**
 * The Chat Completions API's request body and error envelope, as an
 * OpenAI-compatible endpoint takes and sends them (ADR-0022). The shapes were
 * seen on the owner's local endpoint on 2026-11-12 and 2026-11-13
 * (`docs/research/2026-11-13-openai-compatible-second-probe.md`).
 */

import type { ModelMessage, ModelRequest } from "../../core/provider.ts";
import { isRecord } from "../json.ts";

/** One message as the API takes it. `reasoning_content` is how this family names reasoning. */
export type ChatMessage = {
  readonly role: "user" | "assistant" | "system";
  readonly content: string;
  readonly reasoning_content?: string;
};

/** The request body. The client adds `stream: true`. */
export type ChatRequest = {
  readonly model: string;
  readonly max_tokens: number;
  /** Token counts come only when asked for; the provider of the probe sent none otherwise. */
  readonly stream_options: { readonly include_usage: true };
  readonly messages: readonly ChatMessage[];
};

/**
 * Turns a request in the harness's terms into a Chat Completions body. A
 * message's text blocks become its `content`. Reasoning that reached this far
 * goes back as `reasoning_content`; under this provider's rule, `never`, the
 * selection has left it out already.
 */
export function toChatRequest(request: ModelRequest): ChatRequest {
  return {
    model: request.model,
    max_tokens: request.maxTokens,
    stream_options: { include_usage: true },
    messages: [
      ...(request.system === undefined
        ? []
        : [{ role: "system" as const, content: request.system }]),
      ...request.messages.map(toChatMessage),
    ],
  };
}

function toChatMessage(message: ModelMessage): ChatMessage {
  const text = message.blocks.flatMap((block) => (block.type === "text" ? [block.text] : []));
  const reasoning = message.blocks.flatMap((block) =>
    block.type === "thinking" ? [block.text] : [],
  );
  return {
    role: message.role,
    content: text.join(""),
    ...(reasoning.length === 0 ? {} : { reasoning_content: reasoning.join("") }),
  };
}

/**
 * What an error body says, as far as it says it: `{error: {message, type,
 * code}}`. Every field is optional, because the body may not be JSON at all.
 */
export function readErrorEnvelope(body: unknown): {
  readonly message: string | undefined;
  readonly errorType: string | undefined;
} {
  const { error } = isRecord(body) ? body : {};
  const { message, type } = isRecord(error) ? error : {};
  return {
    message: typeof message === "string" ? message : undefined,
    errorType: typeof type === "string" ? type : undefined,
  };
}
