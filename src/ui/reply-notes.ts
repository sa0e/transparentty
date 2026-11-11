import type { Usage } from "../core/usage.ts";
import { indent } from "./text.ts";

/**
 * Notes printed around a model's reply: the things that are part of the
 * response but not part of the answer, and would otherwise pass unseen.
 */

/** One line stating what a response cost, including the share spent on thinking. */
export function formatUsage(usage: Usage): string {
  const thinking = usage.thinkingTokens === undefined ? "" : ` (${usage.thinkingTokens} thinking)`;
  const parts = [`${usage.inputTokens} in`, `${usage.outputTokens} out${thinking}`];

  if (usage.cacheReadTokens !== undefined || usage.cacheWriteTokens !== undefined) {
    const read = usage.cacheReadTokens ?? "n/a";
    const written = usage.cacheWriteTokens ?? "n/a";
    parts.push(`cache: ${read} read, ${written} written`);
  }
  return `[tokens] ${parts.join(" · ")}\n`;
}

/** The model's reasoning summary, or an explicit note that the provider sent none. */
export function formatThinking(summary: string): string {
  const text = summary.trim();
  if (text === "") {
    return "[thinking] not returned by the provider\n";
  }
  return `[thinking]\n${indent(text)}\n\n`;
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
