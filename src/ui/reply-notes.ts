import type { AgentEvent, ErrorDescription, EventId, UsageReport } from "../core/agent-event.ts";

/**
 * Notes printed around a model's reply: the things that are part of the
 * response but not part of the answer, and would otherwise pass unseen.
 */

/**
 * One line stating what a response cost, including the share spent on
 * thinking. A provider may count nothing; then the line says so, and a count
 * it left out is a question mark, never 0.
 */
export function formatUsage(usage: UsageReport): string {
  const { inputTokens, outputTokens } = usage;
  if (inputTokens === undefined && outputTokens === undefined) {
    return "[tokens] not counted by the provider\n";
  }
  const thinking = usage.thinkingTokens === undefined ? "" : ` (${usage.thinkingTokens} thinking)`;
  const parts = [`${inputTokens ?? "?"} in`, `${outputTokens ?? "?"} out${thinking}`];

  if (usage.cacheReadTokens !== undefined || usage.cacheWriteTokens !== undefined) {
    const read = usage.cacheReadTokens ?? "n/a";
    const written = usage.cacheWriteTokens ?? "n/a";
    parts.push(`cache: ${read} read, ${written} written`);
  }
  return `[tokens] ${parts.join(" · ")}\n`;
}

/** One line for a tool the model asks for, once its call has ended: the tool's name and its input as it arrived. */
export function formatToolCall(name: string, input: string): string {
  return input === "" ? `[asks for ${name}]\n` : `[asks for ${name} ${input}]\n`;
}

/** States why the model stopped, for a reason other than having finished its turn. */
export function formatStopReason(stopReason: string): string {
  return `[the model stopped with reason: ${stopReason}]\n`;
}

/**
 * One line saying why no reply was obtained, with the underlying cause when
 * there is one, and the wait the provider asked for when it asked for one.
 */
export function formatFailure(error: ErrorDescription): string {
  const asked =
    error.retryAfterMs === undefined
      ? ""
      : ` The provider asked to wait ${seconds(error.retryAfterMs)}.`;
  return `${reason(error)}${asked}\n`;
}

/** What went wrong, and what was behind it when that is known. */
function reason(error: ErrorDescription): string {
  const cause = error.cause === undefined ? "" : ` (${error.cause.name}: ${error.cause.message})`;
  return `${error.message}${cause}`;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Says that an attempt failed and why, and when the same request goes out again. */
export function formatRetry(retry: Extract<AgentEvent, { kind: "retry_scheduled" }>): string {
  const { attempt, maxAttempts, waitMs, waitFrom, error } = retry;
  const why = waitFrom === "provider" ? ", as the provider asked" : "";
  return (
    `[attempt ${attempt - 1} failed: ${reason(error)}]\n` +
    `[trying again in ${seconds(waitMs)}${why}: attempt ${attempt} of ${maxAttempts}]\n`
  );
}

/** Says that a protocol client asked for the reply to be stopped. */
/** Heads a reply, or what is printed about a call, in another conversation than the first. */
export function formatConversation(conversation: EventId): string {
  return `[conversation ${conversation}]\n`;
}

export function formatCancelRequest(): string {
  return "[a client asked to stop the reply]\n";
}

/** Says that the reply ends here because it was stopped, so what was printed is not all of it. */
export function formatCancelled(): string {
  return "[cancelled: the reply was stopped before it ended]\n";
}

/** Flags a content block the harness received but does not know how to show. */
export function formatUnrecognizedBlock(wireType: string): string {
  return `[unrecognized content block "${wireType}": run with --wire to see it]\n`;
}

/** Flags stream events of a type the harness does not know, and how many of them arrived. */
export function formatUnrecognizedEvents(providerType: string, count: number): string {
  const times = count === 1 ? "" : ` ×${count}`;
  return `[unrecognized stream event "${providerType}"${times}: run with --wire to see it]\n`;
}
