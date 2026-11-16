import { useState } from "react";
import type { Answerer } from "../../src/core/agent-event.ts";
import { applyModelsEvent, NO_MODEL_LISTS } from "../../src/core/models.ts";
import { sendCommand } from "./connection.ts";
import { applyProvidersEvent, NO_PROVIDERS } from "./conversations.ts";
import { choiceOf, groupsOf, keyOf, type ModelGroup, offeredOr } from "./model-choice.ts";
import { useSession } from "./session.ts";
import { listsText, modelOptionText, REFRESH_MODELS_TEXT, unlistedText } from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * What the picker offers, and the choice it shows for `value`: what a command
 * should send, so that it names the model on screen.
 */
export function useOffered(value: Answerer | undefined): {
  readonly groups: readonly ModelGroup[];
  readonly chosen: Answerer | undefined;
} {
  const { store } = useSession();
  const providers = useFold(store, applyProvidersEvent, NO_PROVIDERS);
  const groups = groupsOf(providers, useFold(store, applyModelsEvent, NO_MODEL_LISTS));
  return { groups, chosen: offeredOr(groups, value, providers) };
}

/**
 * Chooses who answers a conversation: one model of one provider, grouped by
 * provider, from what each listed in this session's log (ADR-0029). The model
 * set up in `.env` is always offered and chosen first. Refresh asks every
 * provider again; the answers arrive as events, and a provider that gave no
 * list says why.
 */
export function ModelPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Answerer | undefined;
  onChange: (chosen: Answerer) => void;
}) {
  const { token } = useSession();
  const { groups, chosen } = useOffered(value);
  const [problem, setProblem] = useState<string>();

  async function refresh(): Promise<void> {
    const result = await sendCommand(token, { kind: "list_models" });
    setProblem(result.ok ? undefined : result.problem);
  }

  if (chosen === undefined) return null;
  return (
    <div className="model-picker">
      <label className="row">
        {label}
        <select value={keyOf(chosen)} onChange={(event) => onChange(choiceOf(event.target.value))}>
          {groups.map(({ provider, options }) => (
            <optgroup key={provider} label={provider}>
              {options.map((option) => (
                <option key={option.model} value={keyOf(option)}>
                  {modelOptionText(option)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <button type="button" onClick={() => void refresh()}>
        {REFRESH_MODELS_TEXT}
      </button>
      <span className="note">{listsText(groups)}</span>
      {groups.flatMap(({ provider, problem: why }) =>
        why === undefined
          ? []
          : [
              <p key={provider} className="note">
                {unlistedText(provider, why)}
              </p>,
            ],
      )}
      {problem !== undefined && <p className="problem">{problem}</p>}
    </div>
  );
}
