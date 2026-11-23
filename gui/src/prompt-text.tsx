import { sendsPrompt } from "./prompt-keys.ts";

/**
 * The text of a prompt box: a box of one line that grows with what is typed,
 * up to about eight lines, then scrolls. Enter sends it by submitting the
 * form it sits in, as the Send button does; Shift+Enter starts a new line.
 */
export function PromptText({
  value,
  placeholder,
  onChange,
}: {
  value: string;
  placeholder: string;
  onChange: (text: string) => void;
}) {
  return (
    <textarea
      className="prompttext"
      aria-label="Prompt"
      rows={1}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        const { key, shiftKey, nativeEvent } = event;
        if (!sendsPrompt({ key, shiftKey, isComposing: nativeEvent.isComposing })) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }}
    />
  );
}
