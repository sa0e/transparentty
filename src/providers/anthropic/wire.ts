/**
 * The Anthropic Messages API as it appears on the wire (non-streaming).
 *
 * Request types mirror the JSON we send, snake_case included. Response types
 * are the validated view of the JSON we receive. Both are deliberately separate
 * from the harness's own message model, which arrives in Milestone 3; the
 * adapter's job is to translate between the two.
 */

type JsonObject = Record<string, unknown>;

// ── Request ────────────────────────────────────────────────────────────────

export type WireRequestMessage = { role: "user" | "assistant"; content: string };

export type MessagesRequest = {
  model: string;
  max_tokens: number;
  system?: string;
  messages: WireRequestMessage[];
};

export type RequestOptions = {
  model: string;
  maxTokens: number;
  system?: string;
  prompt: string;
};

/** Builds the request body for a single-prompt, single-turn exchange. */
export function buildMessagesRequest(options: RequestOptions): MessagesRequest {
  return {
    model: options.model,
    max_tokens: options.maxTokens,
    ...(options.system === undefined ? {} : { system: options.system }),
    messages: [{ role: "user", content: options.prompt }],
  };
}

// ── Response ───────────────────────────────────────────────────────────────

/**
 * A content block from the response. Block types this code does not model yet
 * are kept whole as `unrecognized` rather than dropped: the API adds block
 * types over time, and silently losing one would hide part of the response.
 */
export type WireResponseBlock =
  | { type: "text"; text: string }
  | { type: "unrecognized"; wireType: string; raw: JsonObject };

export type WireUsage = { input_tokens: number; output_tokens: number };

export type MessagesResponse = {
  id: string;
  model: string;
  content: WireResponseBlock[];
  /** Why the model stopped. An open set on the server side, so kept as a string here. */
  stop_reason: string | null;
  usage: WireUsage;
};

/** The response body was valid JSON but not the shape the Messages API documents. */
export class MalformedResponseError extends Error {
  override readonly name = "MalformedResponseError";
  readonly body: unknown;

  constructor(detail: string, body: unknown) {
    super(`Malformed Messages API response: ${detail}`);
    this.body = body;
  }
}

/**
 * Validates an already-JSON-decoded response body.
 *
 * The body is untrusted input, so nothing is assumed: every field the rest of
 * the program relies on is checked here, once, at the boundary.
 */
export function parseMessagesResponse(body: unknown): MessagesResponse {
  if (!isRecord(body)) {
    throw new MalformedResponseError("expected a JSON object", body);
  }
  const { type, id, model, content, stop_reason: stopReason, usage } = body;

  if (type !== "message") {
    throw new MalformedResponseError(`expected type "message", got ${JSON.stringify(type)}`, body);
  }
  if (typeof id !== "string") {
    throw new MalformedResponseError('"id" is not a string', body);
  }
  if (typeof model !== "string") {
    throw new MalformedResponseError('"model" is not a string', body);
  }
  if (!Array.isArray(content)) {
    throw new MalformedResponseError('"content" is not an array', body);
  }
  if (stopReason !== null && typeof stopReason !== "string") {
    throw new MalformedResponseError('"stop_reason" is neither a string nor null', body);
  }

  return {
    id,
    model,
    content: content.map((block, index) => parseBlock(block, index, body)),
    stop_reason: stopReason,
    usage: parseUsage(usage, body),
  };
}

/** Concatenates the text blocks of a response, ignoring every other block type. */
export function extractText(response: MessagesResponse): string {
  return response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
}

function parseBlock(block: unknown, index: number, body: unknown): WireResponseBlock {
  if (!isRecord(block)) {
    throw new MalformedResponseError(`content[${index}] is not an object`, body);
  }
  const { type, text } = block;
  if (typeof type !== "string") {
    throw new MalformedResponseError(`content[${index}] has no string "type"`, body);
  }
  if (type !== "text") {
    return { type: "unrecognized", wireType: type, raw: block };
  }
  if (typeof text !== "string") {
    throw new MalformedResponseError(`content[${index}] is a text block without "text"`, body);
  }
  return { type: "text", text };
}

function parseUsage(usage: unknown, body: unknown): WireUsage {
  if (!isRecord(usage)) {
    throw new MalformedResponseError('"usage" is not an object', body);
  }
  const { input_tokens: inputTokens, output_tokens: outputTokens } = usage;
  if (typeof inputTokens !== "number" || typeof outputTokens !== "number") {
    throw new MalformedResponseError('"usage" is missing numeric token counts', body);
  }
  return { input_tokens: inputTokens, output_tokens: outputTokens };
}

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
