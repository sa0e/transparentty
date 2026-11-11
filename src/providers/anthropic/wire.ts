/**
 * The Anthropic Messages API as it appears on the wire: the request body, and
 * the pieces of a response that streamed events are made of.
 *
 * Request types mirror the JSON we send, snake_case included. Response types
 * are the validated view of the JSON we receive. Both are deliberately separate
 * from the harness's own message model, which arrives in Milestone 3; the
 * adapter's job is to translate between the two.
 */

import type { UsageUpdate } from "../../core/usage.ts";
import { isRecord, type JsonObject } from "../json.ts";

// ── Request ────────────────────────────────────────────────────────────────

export type WireRequestMessage = { role: "user" | "assistant"; content: string };

/**
 * Asks the model to decide how much to think, and to return a readable summary
 * of that thinking. Without `display: "summarized"` current models still think
 * (and bill for it) but send the thinking block back empty.
 */
const SUMMARIZED_THINKING = { type: "adaptive", display: "summarized" } as const;

export type MessagesRequest = {
  model: string;
  max_tokens: number;
  system?: string;
  thinking?: typeof SUMMARIZED_THINKING;
  messages: WireRequestMessage[];
  /** Asks for the reply as a server-sent event stream. The client sets it; callers leave it out. */
  stream?: boolean;
};

export type RequestOptions = {
  model: string;
  maxTokens: number;
  system?: string;
  /**
   * `summarized` asks for a readable summary of the model's reasoning.
   * `omitted` (or leaving this out) sends no thinking field at all, which
   * leaves the provider's default in force and works on every model.
   */
  thinkingDisplay?: "summarized" | "omitted";
  prompt: string;
};

/** Builds the request body for a single-prompt, single-turn exchange. */
export function buildMessagesRequest(options: RequestOptions): MessagesRequest {
  return {
    model: options.model,
    max_tokens: options.maxTokens,
    ...(options.system === undefined ? {} : { system: options.system }),
    ...(options.thinkingDisplay === "summarized" ? { thinking: SUMMARIZED_THINKING } : {}),
    messages: [{ role: "user", content: options.prompt }],
  };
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
  } = usage;
  const { thinking_tokens: thinkingTokens } = isRecord(outputDetails) ? outputDetails : {};

  return {
    inputTokens: optionalNumber(inputTokens),
    outputTokens: optionalNumber(outputTokens),
    thinkingTokens: optionalNumber(thinkingTokens),
    cacheReadTokens: optionalNumber(cacheRead),
    cacheWriteTokens: optionalNumber(cacheWrite),
  };
}

export type ErrorEnvelope = {
  errorType: string | undefined;
  message: string | undefined;
  requestId: string | undefined;
};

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
