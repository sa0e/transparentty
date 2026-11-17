import { useId } from "react";
import type { ListedAgent } from "../../src/core/system-prompt.ts";
import { agentGroupsOf, canStartAs } from "./agents.ts";
import { Field } from "./field.tsx";
import { agentStateText, NO_PROFILE_TEXT, PROFILE_FIELD, promptFromText } from "./text.ts";

/**
 * Chooses the profile a new agent starts from (ADR-0030, decision 6), or
 * none: the project's profiles, then yours, by name. One that does not fit,
 * or that the project's hides, is listed and cannot be chosen.
 */
export function ProfilePicker({
  profiles,
  value,
  onChange,
}: {
  profiles: readonly ListedAgent[];
  value: string | undefined;
  onChange: (profile: string | undefined) => void;
}) {
  const id = useId();
  return (
    <Field name={PROFILE_FIELD} id={id}>
      <select
        id={id}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value === "" ? undefined : event.target.value)}
      >
        <option value="">{NO_PROFILE_TEXT}</option>
        {agentGroupsOf(profiles).map(({ from, agents }) => (
          <optgroup key={from} label={promptFromText(from)}>
            {agents.map((profile) => {
              const state = agentStateText(profile);
              return (
                <option key={profile.file} value={profile.name} disabled={!canStartAs(profile)}>
                  {state === "" ? profile.name : `${profile.name} (${state})`}
                </option>
              );
            })}
          </optgroup>
        ))}
      </select>
    </Field>
  );
}
