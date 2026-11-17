import { useId } from "react";
import type { CacheLifetime } from "../../src/core/cache.ts";
import { Field } from "./field.tsx";
import { LIFETIME_LABEL, lifetimeText } from "./text.ts";

/**
 * How long the provider is asked to keep a conversation's start in its cache
 * (ADR-0031, decision 2): 5 minutes or an hour. The first choice names none,
 * and says what that means where it stands: 5 minutes for a new conversation,
 * the origin's for a split, the conversation's own on the desk.
 */
export function LifetimePicker({
  value,
  onChange,
  unnamed,
  label = LIFETIME_LABEL,
}: {
  value: CacheLifetime | undefined;
  onChange: (lifetime: CacheLifetime | undefined) => void;
  /** What the first choice is called; leave it out where every choice must be named. */
  unnamed?: string;
  /** Its name: "kept in the cache" beside the desk's choices, shorter in a form. */
  label?: string;
}) {
  const id = useId();
  return (
    <Field name={label} id={id}>
      <select
        id={id}
        value={value ?? ""}
        onChange={(event) => {
          const chosen = event.target.value;
          onChange(chosen === "5m" || chosen === "1h" ? chosen : undefined);
        }}
      >
        {unnamed !== undefined && <option value="">{unnamed}</option>}
        <option value="5m">{lifetimeText("5m")}</option>
        <option value="1h">{lifetimeText("1h")}</option>
      </select>
    </Field>
  );
}
