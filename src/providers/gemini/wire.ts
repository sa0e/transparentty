/**
 * The Interactions API's request body, as Google's Gemini API takes it
 * (ADR-0052). The shapes are those the probe of 2026-11-21 sent and had
 * answered (`docs/research/2026-11-21-gemini-probe.md`), except
 * `system_instruction`, a thought's `summary` and a user's input of several
 * texts, which it never sent.
 */

import type { Effort } from "../../core/effort.ts";
import type { ModelBlock, ModelMessage, ModelRequest } from "../../core/provider.ts";
import { isRecord, type JsonObject } from "../json.ts";
import { inputObjectOf, UnsendableRequestError } from "../unsendable.ts";

/** A piece of text, as a step's content, a thought's summary and a result hold it. */
export type TextContent = { readonly type: "text"; readonly text: string };

/**
 * One step of the conversation. The model's own go back as they came: a
 * thought with its signature, a call with its id and its input as an object.
 */
export type InteractionStep =
  | { readonly type: "user_input"; readonly content: readonly TextContent[] }
  | {
      readonly type: "thought";
      readonly signature: string;
      readonly summary?: readonly TextContent[];
    }
  | { readonly type: "model_output"; readonly content: readonly TextContent[] }
  | {
      readonly type: "function_call";
      readonly id: string;
      readonly name: string;
      readonly arguments: JsonObject;
    }
  | {
      readonly type: "function_result";
      readonly name: string;
      readonly call_id: string;
      readonly result: { readonly content: readonly TextContent[] };
    };

/** A tool as the API takes it. */
export type InteractionTool = {
  readonly type: "function";
  readonly name: string;
  readonly description: string;
  readonly parameters: { readonly [keyword: string]: unknown };
};

/** The request body. The client adds `stream: true`. */
export type InteractionsRequest = {
  readonly model: string;
  /** Nothing is kept on Google's side (ADR-0052, decision 2): the type allows no other value. */
  readonly store: false;
  readonly system_instruction?: string;
  readonly tools?: readonly InteractionTool[];
  readonly generation_config: {
    readonly max_output_tokens: number;
    /** Asks for summaries of the model's thoughts. None came in the probe. */
    readonly thinking_summaries?: "auto";
    /** A level the model takes, which the adapter's table says (decision 7); one it does not take is refused. */
    readonly thinking_level?: Effort;
  };
  /** The whole conversation, each time: no earlier interaction is named. */
  readonly input: readonly InteractionStep[];
};

/**
 * Turns a request in the harness's terms into an Interactions body. A user's
 * texts become one `user_input`; each block of a reply becomes a step of its
 * own; each result a `function_result` that names its call and the call's
 * tool. The format has no mark for a result that failed, so a failure is said
 * only in its text. No cache markers: Gemini caches by itself.
 *
 * @throws {UnsendableRequestError} if a thought carries no Gemini signature,
 * a call's input is not a JSON object, or a result's call is not in the request.
 */
export function toInteractionsRequest(request: ModelRequest): InteractionsRequest {
  const { tools = [], system, effort } = request;
  // A result names its call's tool, which the harness's result does not hold.
  const toolOf = new Map(
    request.messages.flatMap(({ blocks }) =>
      blocks.flatMap((block): [string, string][] =>
        block.type === "tool_call" ? [[block.callId, block.name]] : [],
      ),
    ),
  );
  return {
    model: request.model,
    store: false,
    // One instruction for the whole system prompt, its parts a blank line apart (ADR-0030).
    ...(system === undefined ? {} : { system_instruction: system.join("\n\n") }),
    ...(tools.length === 0
      ? {}
      : {
          tools: tools.map(({ name, description, inputSchema }) => ({
            type: "function" as const,
            name,
            description,
            parameters: inputSchema,
          })),
        }),
    generation_config: {
      max_output_tokens: request.maxTokens,
      // A model whose list says it does not think is asked for no summaries (ADR-0029).
      ...(request.noReasoning === true ? {} : { thinking_summaries: "auto" as const }),
      ...(effort === undefined ? {} : { thinking_level: effort }),
    },
    input: request.messages.flatMap((message, at) => stepsOf(message, at, toolOf)),
  };
}

/** A user's or a tool's message as its steps: the results first, then any text as the user's input. */
function stepsOf(
  message: ModelMessage,
  at: number,
  toolOf: ReadonlyMap<string, string>,
): InteractionStep[] {
  if (message.role === "assistant") return message.blocks.map((block) => modelStep(block, at));
  const results = message.blocks.flatMap((block): InteractionStep[] => {
    if (block.type !== "tool_result") return [];
    const name = toolOf.get(block.callId);
    if (name === undefined) {
      throw new UnsendableRequestError(
        `Message ${at + 1} holds the result of a call the request does not hold, so its tool cannot be named.`,
      );
    }
    const content = [{ type: "text" as const, text: block.text }];
    return [{ type: "function_result", name, call_id: block.callId, result: { content } }];
  });
  const content = message.blocks.flatMap((block) =>
    block.type === "text" ? [{ type: "text" as const, text: block.text }] : [],
  );
  // A text after the results, as relief's ask (ADR-0044), goes out as the user's input after them.
  return content.length === 0 ? results : [...results, { type: "user_input", content }];
}

/** A block of a reply as the step it came as. A thinking block's provider data is `{signature}`. */
function modelStep(block: ModelBlock, at: number): InteractionStep {
  switch (block.type) {
    case "text":
      return { type: "model_output", content: [{ type: "text", text: block.text }] };
    case "thinking": {
      const { signature } = isRecord(block.providerMetadata) ? block.providerMetadata : {};
      if (typeof signature !== "string" || signature === "") {
        throw new UnsendableRequestError(
          `Message ${at + 1} holds a thought without a Gemini signature, which Google wants back with it.`,
        );
      }
      const summary =
        block.text === "" ? {} : { summary: [{ type: "text" as const, text: block.text }] };
      return { type: "thought", signature, ...summary };
    }
    case "tool_call": {
      const { callId: id, name, input } = block;
      return { type: "function_call", id, name, arguments: inputObjectOf(input, at) };
    }
    case "tool_result":
      throw new UnsendableRequestError(
        `Message ${at + 1} is the model's, yet holds a tool's result, which no step of the model's can carry.`,
      );
  }
}

/**
 * What an error body says, as far as it says it: Interactions' envelope,
 * `{error: {message, code}}`, its `code` a word such as `invalid_request`.
 * Google's older envelope, which the list of models answers in, has a number
 * for `code` and the word in `status`, `INVALID_ARGUMENT` say; then the word
 * is taken. Every field is optional, because the body may not be JSON at all.
 */
export function readErrorEnvelope(body: unknown): ErrorEnvelope {
  const { error } = isRecord(body) ? body : {};
  const { message, code, status } = isRecord(error) ? error : {};
  return {
    message: typeof message === "string" ? message : undefined,
    code: typeof code === "string" ? code : typeof status === "string" ? status : undefined,
  };
}

export type ErrorEnvelope = {
  readonly message: string | undefined;
  readonly code: string | undefined;
};
