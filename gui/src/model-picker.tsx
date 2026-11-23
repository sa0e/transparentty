import { type ReactNode, useId, useState } from "react";
import type { Answerer } from "../../src/core/agent-event.ts";
import { applyModelsEvent, NO_MODEL_LISTS } from "../../src/core/models.ts";
import { sendCommand } from "./connection.ts";
import { applyProvidersEvent, NO_PROVIDERS } from "./conversations.ts";
import { Field } from "./field.tsx";
import { choiceOf, firstChoice, groupsOf, keyOf, type ModelGroup } from "./model-choice.ts";
import { useSession } from "./session.ts";
import { listsText, modelOptionText, REFRESH_MODELS_LABEL, unlistedText } from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * Chooses who answers a conversation: one model of one provider, grouped by
 * provider, from what each listed in this session's log (ADR-0029). Each
 * provider's default model is always offered, first in its group; with no
 * `value`, the first provider's default is chosen (ADR-0050). Refresh (↻) asks
 * every provider again; the answers arrive as events. Under the list, one
 * line says what each provider listed, and opens to say why one gave none.
 * With `none`, the first choice is no model, which `undefined` chooses; a
 * `note` is said under the list, such as what a profile prefers.
 */
export function ModelPicker({
  label,
  value,
  onChange,
  none,
  note,
}: {
  label: string;
  value: Answerer | undefined;
  onChange: (chosen: Answerer) => void;
  none?: { readonly text: string; readonly choose: () => void };
  note?: ReactNode;
}) {
  const { store, token } = useSession();
  const providers = useFold(store, applyProvidersEvent, NO_PROVIDERS);
  const groups = useModelGroups();
  const [problem, setProblem] = useState<string>();
  const chosen = value ?? (none === undefined ? firstChoice(providers) : undefined);
  const id = useId();

  async function refresh(): Promise<void> {
    const result = await sendCommand(token, { kind: "list_models" });
    setProblem(result.ok ? undefined : result.problem);
  }

  if (chosen === undefined && none === undefined) return null;
  return (
    <Field name={label} id={id}>
      <div className="choose">
        <select
          id={id}
          value={chosen === undefined ? "" : keyOf(chosen)}
          onChange={({ target }) =>
            target.value === "" ? none?.choose() : onChange(choiceOf(target.value))
          }
        >
          {none !== undefined && <option value="">{none.text}</option>}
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
        <button
          type="button"
          className="refresh"
          aria-label={REFRESH_MODELS_LABEL}
          title={REFRESH_MODELS_LABEL}
          onClick={() => void refresh()}
        >
          ↻
        </button>
      </div>
      {note}
      <ListsLine groups={groups} />
      {problem !== undefined && <p className="problem">{problem}</p>}
    </Field>
  );
}

/** Each provider's models, as this session's log lists them now. */
export function useModelGroups(): readonly ModelGroup[] {
  const { store } = useSession();
  const providers = useFold(store, applyProvidersEvent, NO_PROVIDERS);
  return groupsOf(providers, useFold(store, applyModelsEvent, NO_MODEL_LISTS));
}

/** What each provider listed, on one line; folded over the reasons when one gave no list. */
function ListsLine({ groups }: { groups: readonly ModelGroup[] }) {
  const unlisted = groups.flatMap(({ provider, problem }) =>
    problem === undefined ? [] : [{ provider, problem }],
  );
  if (unlisted.length === 0) return <p className="note lists">{listsText(groups)}</p>;
  return (
    <details className="lists">
      <summary className="note listsline">{listsText(groups)}</summary>
      {unlisted.map(({ provider, problem }) => (
        <p key={provider} className="note">
          {unlistedText(provider, problem)}
        </p>
      ))}
    </details>
  );
}
