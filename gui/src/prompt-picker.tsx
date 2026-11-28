import { useId } from "react";
import { Field } from "./field.tsx";
import { offeredPromptsOf, offeredStockOf, promptGroupsOf, usePrompts } from "./prompts.ts";
import { PROMPT_LABEL, promptFromText, promptOptionText } from "./text.ts";

/**
 * Chooses the prompt a conversation starts with (ADR-0030, decision 4),
 * beside its model: the first choice is what happens when none is named,
 * `code` for a new conversation, `chat` in a chat, or a split's own; then
 * every prompt, the project's first, but the harness's own (ADR-0054,
 * decision 19), and last the stock ones no file replaces (ADR-0060). One of
 * yours that the project's hides cannot be chosen.
 * `undefined` names none.
 */
export function PromptPicker({
  value,
  onChange,
  unnamed,
}: {
  value: string | undefined;
  onChange: (prompt: string | undefined) => void;
  /** What the first choice, naming none, is called. */
  unnamed: string;
}) {
  const { prompts } = usePrompts();
  const id = useId();
  const stock = offeredStockOf(prompts);
  return (
    <Field name={PROMPT_LABEL} id={id}>
      <select
        id={id}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value === "" ? undefined : event.target.value)}
      >
        <option value="">{unnamed}</option>
        {promptGroupsOf(offeredPromptsOf(prompts)).map(({ from, prompts: inIt }) => (
          <optgroup key={from} label={promptFromText(from)}>
            {inIt.map((prompt) => (
              <option
                key={`${from} ${prompt.name}`}
                value={prompt.name}
                disabled={prompt.hidden === true}
              >
                {promptOptionText(prompt)}
              </option>
            ))}
          </optgroup>
        ))}
        {stock.length > 0 && (
          <optgroup label={promptFromText("stock")}>
            {stock.map((prompt) => (
              <option key={`stock ${prompt.name}`} value={prompt.name}>
                {promptOptionText({ name: prompt.name, text: prompt.text })}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </Field>
  );
}
