/**
 * Token accounting for one model response, in provider-neutral terms.
 *
 * Providers report usage differently; each adapter maps its own fields onto
 * this shape. A count the provider did not report is `undefined`, never 0:
 * "not reported" and "zero" are different facts and must not be confused.
 */
export type Usage = {
  /** Input tokens processed at the normal rate, excluding anything read from or written to the cache. */
  inputTokens: number | undefined;
  /** All tokens the model generated, including any spent on thinking. */
  outputTokens: number | undefined;
  /** The part of `outputTokens` spent on reasoning the user may never see. */
  thinkingTokens: number | undefined;
  /** Input tokens served from the prompt cache. */
  cacheReadTokens: number | undefined;
  /** Input tokens written to the prompt cache by this request. */
  cacheWriteTokens: number | undefined;
  /** Of `cacheWriteTokens`, those kept for an hour (ADR-0031); absent where the provider does not say. */
  cacheWrite1hTokens?: number;
};

/**
 * The counts one stream event reports. A streamed reply states its usage in
 * pieces (Anthropic sends the input count first and the final output count
 * last), so no single event has to be complete.
 *
 * Each count is a running total for the whole reply, never an increment, and
 * a count the event does not report is absent or `undefined`.
 */
export type UsageUpdate = { readonly [Count in keyof Usage]?: number | undefined };

/**
 * Overlays a later update on an earlier one: a count the later update reports
 * replaces the earlier value, and one it does not report keeps it. A reported
 * zero is a value like any other.
 */
export function mergeUsage(earlier: UsageUpdate, later: UsageUpdate): UsageUpdate {
  return {
    inputTokens: later.inputTokens ?? earlier.inputTokens,
    outputTokens: later.outputTokens ?? earlier.outputTokens,
    thinkingTokens: later.thinkingTokens ?? earlier.thinkingTokens,
    cacheReadTokens: later.cacheReadTokens ?? earlier.cacheReadTokens,
    cacheWriteTokens: later.cacheWriteTokens ?? earlier.cacheWriteTokens,
    ...hourOf(later.cacheWrite1hTokens ?? earlier.cacheWrite1hTokens),
  };
}

/** The writes kept an hour, as a field only when they are known. */
export function hourOf(tokens: number | undefined): { cacheWrite1hTokens?: number } {
  return tokens === undefined ? {} : { cacheWrite1hTokens: tokens };
}
