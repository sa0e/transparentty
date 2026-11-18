import { useId } from "react";
import { type Effort, isEffort } from "../../src/core/effort.ts";
import { Field } from "./field.tsx";
import type { Levels } from "./model-choice.ts";
import { EFFORT_LABEL, noEffortText } from "./text.ts";

/**
 * The effort an agent works at (ADR-0037): only the levels its model's list
 * gives, one always chosen; where there are none, a line that says why.
 * `value` is the level in force, which the caller works out with `effortFor`.
 */
export function EffortPicker({
  levels,
  value,
  onChange,
  label = EFFORT_LABEL,
}: {
  levels: Levels;
  value: Effort | undefined;
  onChange: (effort: Effort) => void;
  /** Its name: "effort" beside the desk's choices, "Effort" in a form. */
  label?: string;
}) {
  const id = useId();
  if ("none" in levels) {
    return (
      <Field name={label}>
        <span className="note">{noEffortText(levels.none)}</span>
      </Field>
    );
  }
  return (
    <Field name={label} id={id}>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          const chosen = event.target.value;
          if (isEffort(chosen)) onChange(chosen);
        }}
      >
        {levels.levels.map((level) => (
          <option key={level} value={level}>
            {level}
          </option>
        ))}
      </select>
    </Field>
  );
}
