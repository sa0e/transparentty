/**
 * Token accounting for one model response, in provider-neutral terms.
 *
 * Providers report usage differently; each adapter maps its own fields onto
 * this shape. A count the provider did not report is `undefined`, never 0:
 * "not reported" and "zero" are different facts and must not be confused.
 */
export type Usage = {
  /** Input tokens processed at the normal rate, excluding anything read from or written to the cache. */
  inputTokens: number;
  /** All tokens the model generated, including any spent on thinking. */
  outputTokens: number;
  /** The part of `outputTokens` spent on reasoning the user may never see. */
  thinkingTokens: number | undefined;
  /** Input tokens served from the prompt cache. */
  cacheReadTokens: number | undefined;
  /** Input tokens written to the prompt cache by this request. */
  cacheWriteTokens: number | undefined;
};
