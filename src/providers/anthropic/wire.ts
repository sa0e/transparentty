/**
 * The Anthropic Messages API as it appears on the wire: the request body, and
 * the pieces of a response that streamed events are made of.
 *
 * Request types mirror the JSON we send, snake_case included. Response types
 * are the validated view of the JSON we receive. Both are deliberately separate
 * from the harness's own message model (`core/provider.ts`, `core/reply.ts`);
 * the adapter's job is to translate between the two.
 */

import { EFFORTS, type Effort } from "../../core/effort.ts";
import type { ListedModel, ModelBlock, ModelMessage, ModelRequest } from "../../core/provider.ts";
import { hourOf, type UsageUpdate } from "../../core/usage.ts";
import { isRecord, type JsonObject } from "../json.ts";

/**
 * The API version this request body is written for. The SDK sends its own,
 * fixed in its code; its tests check the two agree, so an update that moves
 * the version is seen (ADR-0041). Scripts that send by hand send this one.
 */
export const ANTHROPIC_VERSION = "2026-10-21";

// ── Request ────────────────────────────────────────────────────────────────

/**
 * A block of a message being sent. A thinking block goes back exactly as it
 * arrived, signature included, and a call with the fields that came with it
 * (`caller`, today).
 */
export type WireRequestBlock = (
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string; signature: string }
  | { type: "tool_use"; id: string; name: string; input: JsonObject; [field: string]: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: true }
) & { cache_control?: CacheControl };

/** A cache marker (ADR-0031): the provider's 5 minutes, or an hour. */
export type CacheControl = { type: "ephemeral"; ttl?: "1h" };

/** A tool as the Messages API takes it. */
export type WireTool = { name: string; description: string; input_schema: JsonObject };

/** `content` is plain text for a message that is one text, and a list of blocks otherwise. */
export type WireRequestMessage = {
  role: "user" | "assistant";
  content: string | WireRequestBlock[];
};

/**
 * Asks the model to decide how much to think, and to return a readable summary
 * of that thinking. Without `display: "summarized"` current models still think
 * (and bill for it) but send the thinking block back empty.
 */
const SUMMARIZED_THINKING = { type: "adaptive", display: "summarized" } as const;

export type MessagesRequest = {
  model: string;
  max_tokens: number;
  /** One text block per part of the system prompt (ADR-0030); the last may carry a cache marker. */
  system?: Array<{ type: "text"; text: string; cache_control?: CacheControl }>;
  thinking?: typeof SUMMARIZED_THINKING;
  /** How hard the model works on the reply (ADR-0037). */
  output_config?: { effort: Effort };
  tools?: WireTool[];
  messages: WireRequestMessage[];
  /** Asks for the reply as a server-sent event stream. The client sets it; callers leave it out. */
  stream?: boolean;
};

/** A request holds something this adapter cannot put on the wire. Nothing was sent. */
export class UnsendableRequestError extends Error {
  override readonly name = "UnsendableRequestError";
}

/**
 * This adapter's own settings, which core passes through unread (ADR-0022).
 * `thinking: "summarized"` asks for a readable summary of the model's
 * reasoning; `"omitted"` sends no thinking field at all, which leaves the
 * provider's default in force and works on every model.
 */
export type AnthropicSettings = { readonly thinking: "summarized" | "omitted" };

/**
 * Turns a request in the harness's terms into the body of a Messages API
 * request, with this adapter's settings.
 *
 * A message of tool results is a user message of `tool_result` blocks, as the
 * API wants them, right after the calls they answer.
 *
 * @throws {UnsendableRequestError} if a thinking block does not carry a
 * signature of this provider, or a call's input is not a JSON object.
 */
export function toMessagesRequest(
  request: ModelRequest,
  settings: AnthropicSettings,
): MessagesRequest {
  const { tools = [] } = request;
  // The harness's two markers (ADR-0031): on the system prompt's last block, and on the last message's last block.
  const marker: CacheControl | undefined =
    request.cache === undefined
      ? undefined
      : request.cache === "1h"
        ? { type: "ephemeral", ttl: "1h" }
        : { type: "ephemeral" };
  const marked = <T extends object>(block: T, last: boolean): T =>
    marker !== undefined && last ? { ...block, cache_control: marker } : block;
  const messages = request.messages.map(toWireMessage);
  return {
    model: request.model,
    max_tokens: request.maxTokens,
    ...(request.system === undefined
      ? {}
      : {
          system: request.system.map((text, index, all) =>
            marked({ type: "text" as const, text }, index === all.length - 1),
          ),
        }),
    // A model whose list says it does not take adaptive thinking is asked for none (ADR-0029).
    ...(settings.thinking === "summarized" && request.noReasoning !== true
      ? { thinking: SUMMARIZED_THINKING }
      : {}),
    ...(request.effort === undefined ? {} : { output_config: { effort: request.effort } }),
    ...(tools.length === 0
      ? {}
      : {
          tools: tools.map(({ name, description, inputSchema }) => ({
            name,
            description,
            input_schema: { ...inputSchema },
          })),
        }),
    messages:
      marker === undefined
        ? messages
        : messages.map((message, index) =>
            index === messages.length - 1 ? markLast(message, marker) : message,
          ),
  };
}

/** A message with a marker on its last block; one sent as plain text becomes one text block to carry it. */
function markLast(message: WireRequestMessage, marker: CacheControl): WireRequestMessage {
  const blocks: WireRequestBlock[] =
    typeof message.content === "string"
      ? [{ type: "text", text: message.content }]
      : message.content;
  return {
    ...message,
    content: blocks.map((block, at) =>
      at === blocks.length - 1 ? { ...block, cache_control: marker } : block,
    ),
  };
}

function toWireMessage(message: ModelMessage, at: number): WireRequestMessage {
  const role = message.role === "tool" ? "user" : message.role;
  const [only, ...more] = message.blocks;
  // One text is sent as plain text, which is what a single prompt has always looked like.
  if (only?.type === "text" && more.length === 0) return { role, content: only.text };
  return { role, content: message.blocks.map((block) => toWireBlock(block, at)) };
}

function toWireBlock(block: ModelBlock, at: number): WireRequestBlock {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text };
    case "thinking": {
      const { signature } = isRecord(block.providerMetadata) ? block.providerMetadata : {};
      if (typeof signature !== "string" || signature === "") {
        throw new UnsendableRequestError(
          `Message ${at + 1} holds a thinking block without an Anthropic signature, which the API would refuse.`,
        );
      }
      return { type: "thinking", thinking: block.text, signature };
    }
    case "tool_call": {
      const { callId, name, providerMetadata } = block;
      const input = inputOf(block.input, at);
      const extra = isRecord(providerMetadata) ? providerMetadata : {};
      return { type: "tool_use", id: callId, name, input, ...extra };
    }
    case "tool_result": {
      const { callId, text, failed } = block;
      return {
        type: "tool_result",
        tool_use_id: callId,
        content: text,
        ...(failed ? { is_error: true } : {}),
      };
    }
  }
}

/** A call's input as the API takes it: an object. The text that arrived empty is an empty object. */
function inputOf(text: string, at: number): JsonObject {
  let value: unknown;
  try {
    value = text.trim() === "" ? {} : JSON.parse(text);
  } catch {
    value = undefined;
  }
  if (!isRecord(value)) {
    throw new UnsendableRequestError(
      `Message ${at + 1} holds a tool call whose input is not a JSON object, which the API would refuse.`,
    );
  }
  return value;
}

// ── Response ───────────────────────────────────────────────────────────────

/**
 * A content block of a reply, as a stream announces it. Block types this code does not model yet
 * are kept whole as `unrecognized` rather than dropped: the API adds block
 * types over time, and silently losing one would hide part of the response.
 */
export type WireResponseBlock =
  | { type: "text"; text: string }
  /**
   * The model's reasoning. `thinking` is a summary when one was requested and
   * an empty string when the provider withheld it. `signature` is an opaque
   * token that must accompany the block if it is ever sent back.
   */
  | { type: "thinking"; thinking: string; signature: string | undefined }
  /**
   * A call of a tool. `input` is empty when the block starts, and its JSON
   * arrives in pieces. `rest` holds every other field it carried, such as
   * `caller`, which must go back with the call unchanged.
   */
  | { type: "tool_use"; id: string; name: string; input: JsonObject; rest: JsonObject }
  | { type: "unrecognized"; wireType: string; raw: JsonObject };

/** Something the API sent was valid JSON but not the shape the Messages API documents. */
export class MalformedResponseError extends Error {
  override readonly name = "MalformedResponseError";
  readonly body: unknown;

  constructor(detail: string, body: unknown) {
    super(`Malformed Messages API response: ${detail}`);
    this.body = body;
  }
}

/** Validates one content block. `index` and `body` only serve the error message. */
export function parseBlock(block: unknown, index: number, body: unknown): WireResponseBlock {
  if (!isRecord(block)) {
    throw new MalformedResponseError(`content[${index}] is not an object`, body);
  }
  const { type, text, thinking, signature } = block;
  if (typeof type !== "string") {
    throw new MalformedResponseError(`content[${index}] has no string "type"`, body);
  }
  switch (type) {
    case "text":
      if (typeof text !== "string") {
        throw new MalformedResponseError(`content[${index}] is a text block without "text"`, body);
      }
      return { type: "text", text };
    case "thinking":
      if (typeof thinking !== "string") {
        throw new MalformedResponseError(
          `content[${index}] is a thinking block without "thinking"`,
          body,
        );
      }
      return { type: "thinking", thinking, signature: optionalString(signature) };
    case "tool_use": {
      const { type: _type, id, name, input = {}, ...rest } = block;
      if (typeof id !== "string" || typeof name !== "string" || !isRecord(input)) {
        throw new MalformedResponseError(
          `content[${index}] is a tool_use block without a string "id" and "name" and an object "input"`,
          body,
        );
      }
      return { type: "tool_use", id, name, input, rest };
    }
    default:
      return { type: "unrecognized", wireType: type, raw: block };
  }
}

/**
 * Translates whichever counts an Anthropic usage object carries. Every count
 * is optional here: a stream reports usage in pieces, and proxies and older
 * API versions leave fields out.
 */
export function parseUsageUpdate(usage: unknown, body: unknown): UsageUpdate {
  if (!isRecord(usage)) {
    throw new MalformedResponseError('"usage" is not an object', body);
  }
  const {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    output_tokens_details: outputDetails,
    cache_read_input_tokens: cacheRead,
    cache_creation_input_tokens: cacheWrite,
    cache_creation: byLifetime,
  } = usage;
  // The writes by lifetime come only at the stream's start (the probe of 2026-11-16).
  const { ephemeral_1h_input_tokens: hour } = isRecord(byLifetime) ? byLifetime : {};
  const { thinking_tokens: thinkingTokens } = isRecord(outputDetails) ? outputDetails : {};

  return {
    inputTokens: optionalNumber(inputTokens),
    outputTokens: optionalNumber(outputTokens),
    thinkingTokens: optionalNumber(thinkingTokens),
    cacheReadTokens: optionalNumber(cacheRead),
    cacheWriteTokens: optionalNumber(cacheWrite),
    ...hourOf(optionalNumber(hour)),
  };
}

export type ErrorEnvelope = {
  errorType: string | undefined;
  message: string | undefined;
  requestId: string | undefined;
};

/**
 * Whether an error says the request's context is longer than the model's
 * window (ADR-0044): an `invalid_request_error` whose message begins "prompt
 * is too long", as Anthropic answered A2's probe on 2026-11-19: "prompt is
 * too long: 212509 tokens > 200000 maximum".
 */
export function refusedForWindow({ errorType, message }: ErrorEnvelope): boolean {
  return errorType === "invalid_request_error" && /^prompt is too long/i.test(message ?? "");
}

/**
 * Reads the API's error envelope from already-decoded JSON. The documented
 * shape is `{"type":"error","error":{"type","message"},"request_id"}`, but a
 * proxy or gateway in between can answer with anything, so every field is optional.
 */
export function readErrorEnvelope(parsed: unknown): ErrorEnvelope {
  const { error, request_id: requestId } = isRecord(parsed) ? parsed : {};
  const { type, message } = isRecord(error) ? error : {};

  return {
    errorType: optionalString(type),
    message: optionalString(message),
    requestId: optionalString(requestId),
  };
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * One page of `GET /v1/models` (ADR-0029): its models as the harness lists
 * them, and the id to ask after for the next page, when there is one. A model
 * `reasons` when its capabilities say it takes adaptive thinking, the only
 * kind this adapter asks for. Its `max_input_tokens` is its `inputLimit`
 * (ADR-0036) and its `max_tokens` its `outputLimit` (ADR-0043), each kept
 * only when it is a whole number above nought, so that an odd one costs the
 * limit and not the list; its `efforts` are the levels
 * `capabilities.effort` says it supports (ADR-0037).
 *
 * @throws {MalformedResponseError} if the page is not a list of models with ids.
 */
export function readModelsPage(body: unknown): {
  readonly models: readonly ListedModel[];
  readonly next: string | undefined;
} {
  const { data, has_more: more, last_id: last } = isRecord(body) ? body : {};
  if (!Array.isArray(data)) {
    throw new MalformedResponseError('A list of models has no "data" array', body);
  }
  const models = data.map((entry: unknown, index): ListedModel => {
    const {
      id,
      display_name: name,
      capabilities,
      max_input_tokens: limit,
      max_tokens: most,
    } = isRecord(entry) ? entry : {};
    if (typeof id !== "string") {
      throw new MalformedResponseError(`data[${index}] is a model without an "id"`, body);
    }
    const adaptive = supported(capabilities, ["thinking", "types", "adaptive"]);
    const inputLimit = positiveCount(limit);
    const outputLimit = positiveCount(most);
    const efforts = EFFORTS.filter((level) => supported(capabilities, ["effort", level]) === true);
    return {
      id,
      ...(typeof name === "string" ? { name } : {}),
      ...(adaptive === undefined ? {} : { reasons: adaptive }),
      ...(inputLimit === undefined ? {} : { inputLimit }),
      ...(outputLimit === undefined ? {} : { outputLimit }),
      ...(efforts.length === 0 ? {} : { efforts }),
    };
  });
  return { models, next: more === true && typeof last === "string" ? last : undefined };
}

/** A count of something: a whole number above nought, or `undefined` for anything else. */
function positiveCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** The `supported` flag at the end of a path through a model's capabilities, when it is there. */
function supported(capabilities: unknown, path: readonly string[]): boolean | undefined {
  let at = capabilities;
  for (const key of path) at = isRecord(at) ? at[key] : undefined;
  const { supported: flag } = isRecord(at) ? at : {};
  return typeof flag === "boolean" ? flag : undefined;
}
