import type { ErrorDescription, UsageReport } from "../core/agent-event.ts";

/**
 * Notes printed around a model's reply: the things that are part of the
 * response but not part of the answer, and would otherwise pass unseen.
 */

/** One line stating what a response cost, including the share spent on thinking. */
export function formatUsage(usage: UsageReport): string {
  const thinking = usage.thinkingTokens === undefined ? "" : ` (${usage.thinkingTokens} thinking)`;
  const parts = [`${usage.inputTokens} in`, `${usage.outputTokens} out${thinking}`];

  if (usage.cacheReadTokens !== undefined || usage.cacheWriteTokens !== undefined) {
    const read = usage.cacheReadTokens ?? "n/a";
    const written = usage.cacheWriteTokens ?? "n/a";
    parts.push(`cache: ${read} read, ${written} written`);
  }
  return `[tokens] ${parts.join(" · ")}\n`;
}

/** States why the model stopped, for a reason other than having finished its turn. */
export function formatStopReason(stopReason: string): string {
  return `[the model stopped with reason: ${stopReason}]\n`;
}

/** One line saying why no reply was obtained, with the underlying cause when there is one. */
export function formatFailure(error: ErrorDescription): string {
  const cause = error.cause === undefined ? "" : ` (${error.cause.name}: ${error.cause.message})`;
  return `${error.message}${cause}\n`;
}

/** Says that a protocol client asked for the reply to be stopped. */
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
