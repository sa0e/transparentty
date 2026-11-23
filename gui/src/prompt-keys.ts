/** What of a key press the prompt box reads: the key, Shift, and whether an input method is still composing. */
export type PromptKey = {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly isComposing: boolean;
};

/**
 * Whether a key press in the prompt box sends the prompt: Enter does, and
 * Shift+Enter starts a new line instead. Enter while an input method is
 * still composing a character only ends the composing, so it never sends.
 */
export function sendsPrompt({ key, shiftKey, isComposing }: PromptKey): boolean {
  return key === "Enter" && !shiftKey && !isComposing;
}
