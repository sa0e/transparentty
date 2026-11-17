import { useId, useState } from "react";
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
 * provider, from what each listed in this session's log (ADR-0029). The model
 * set up in `.env` is always offered and chosen first. Refresh (↻) asks
 * every provider again; the answers arrive as events. Under the list, one
 * line says what each provider listed, and opens to say why one gave none.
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
  const { store, token } = useSession();
  const providers = useFold(store, applyProvidersEvent, NO_PROVIDERS);
  const groups = groupsOf(providers, useFold(store, applyModelsEvent, NO_MODEL_LISTS));
  const [problem, setProblem] = useState<string>();
  const chosen = value ?? firstChoice(providers);
  const id = useId();

  async function refresh(): Promise<void> {
    const result = await sendCommand(token, { kind: "list_models" });
    setProblem(result.ok ? undefined : result.problem);
  }

  if (chosen === undefined) return null;
  return (
    <Field name={label} id={id}>
      <div className="choose">
        <select
          id={id}
          value={keyOf(chosen)}
          onChange={(event) => onChange(choiceOf(event.target.value))}
        >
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
      <ListsLine groups={groups} />
      {problem !== undefined && <p className="problem">{problem}</p>}
    </Field>
  );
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
