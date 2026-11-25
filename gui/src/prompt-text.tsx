import type { Ref } from "react";
import { sendsPrompt, takesSuggestion } from "./prompt-keys.ts";

/**
 * The text of a prompt box: a box of one line that grows with what is typed,
 * up to about eight lines, then scrolls. Enter sends it by submitting the
 * form it sits in, as the Send button does; Shift+Enter starts a new line.
 * A next prompt the model suggested (ADR-0055) is its placeholder, and Tab
 * in the empty box puts it in, to be edited or sent. Its `label` names it for
 * a screen reader: "Prompt", unless it holds something else, such as an answer.
 */
export function PromptText({
  value,
  label = "Prompt",
  placeholder,
  suggestion,
  onChange,
  ref,
}: {
  value: string;
  label?: string;
  placeholder: string;
  suggestion?: string | undefined;
  onChange: (text: string) => void;
  ref?: Ref<HTMLTextAreaElement>;
}) {
  return (
    <textarea
      ref={ref}
      className="prompttext"
      aria-label={label}
      rows={1}
      placeholder={suggestion ?? placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        const { key, shiftKey, nativeEvent } = event;
        const pressed = { key, shiftKey, isComposing: nativeEvent.isComposing };
        if (suggestion !== undefined && takesSuggestion(pressed, value, suggestion)) {
          event.preventDefault();
          onChange(suggestion);
          return;
        }
        if (!sendsPrompt(pressed)) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }}
    />
  );
}
