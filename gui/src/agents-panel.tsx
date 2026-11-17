import { useId, useState } from "react";
import type { Command } from "../../src/core/command.ts";
import { DEFAULT_PROMPT, type ListedAgent, PROMPT_NAME } from "../../src/core/system-prompt.ts";
import {
  type AgentDraft,
  agentGroupsOf,
  draftOf,
  saveAgentCommand,
  useAgents,
  withPreference,
} from "./agents.ts";
import { sendCommand } from "./connection.ts";
import { Field, Fields } from "./field.tsx";
import { startingChoice } from "./model-choice.ts";
import { ModelPicker, useModelGroups } from "./model-picker.tsx";
import { PromptPicker } from "./prompt-picker.tsx";
import { useSession } from "./session.ts";
import {
  AGENTS_NOTE,
  agentStateText,
  BAD_AGENT_NAME_TEXT,
  DEFAULT_PROMPT_TEXT,
  DESCRIPTION_FIELD,
  deleteAgentConfirmText,
  folderOf,
  HIDDEN_AGENT_NOTE,
  MEMORY_HEADING,
  MEMORY_NOTE,
  NEW_AGENT_PLACEHOLDER,
  NEW_PROFILE_TEXT,
  NO_PREFERENCE_TEXT,
  NO_PROFILES_NOTE,
  NO_PROFILES_TEXT,
  NOT_SAVED_NOTE,
  PREFERRED_MODEL_FIELD,
  PROFILE_HEADING,
  PROMPT_LABEL,
  preferenceText,
  profileModelText,
  projectAgentNote,
  promptFromText,
} from "./text.ts";

/**
 * Every agent (ADR-0030): the project's, shown and edited as files, and the
 * user's, written here from a form, each with a preferred model or none;
 * and each one's memory, shown and written here. Agents start from a profile
 * in the Session panel (ADR-0030, decision 6). Each write is a command the
 * log records whole.
 */
export function AgentsPanel() {
  const { token } = useSession();
  const groups = useModelGroups();
  const { agents, problem: unlisted } = useAgents();
  // The agent shown; a new one is shown before it is saved.
  const [chosen, setChosen] = useState<{ from: ListedAgent["from"]; name: string }>();
  const [draft, setDraft] = useState<AgentDraft>();
  const [memory, setMemory] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const describedId = useId();
  const [naming, setNaming] = useState("");
  const [problem, setProblem] = useState<string>();

  const listed = agents.find(({ from, name }) => from === chosen?.from && name === chosen?.name);
  const shown = listed ?? (chosen === undefined ? agents[0] : undefined);
  const name = shown?.name ?? chosen?.name;
  const from = shown?.from ?? chosen?.from;
  const yours = from === "yours";
  const fields = draft ?? draftOf(shown);

  function choose(agent: { from: ListedAgent["from"]; name: string } | undefined): void {
    setChosen(agent);
    setDraft(undefined);
    setMemory(undefined);
    setConfirming(false);
    setProblem(undefined);
  }

  async function send(command: Command): Promise<readonly number[] | undefined> {
    const result = await sendCommand(token, command);
    setProblem(result.ok ? undefined : result.problem);
    return result.ok ? result.events : undefined;
  }

  async function save(): Promise<void> {
    if (name === undefined) return;
    if ((await send(saveAgentCommand(name, fields))) !== undefined) setDraft(undefined);
  }

  async function remove(): Promise<void> {
    if (name === undefined) return;
    if ((await send({ kind: "delete_agent", name })) !== undefined) choose(undefined);
  }

  async function keepMemory(): Promise<void> {
    if (name === undefined || from === undefined || memory === undefined) return;
    if ((await send({ kind: "save_memory", name, from, text: memory })) !== undefined) {
      setMemory(undefined);
    }
  }

  function create(): void {
    const wanted = naming.trim();
    if (!PROMPT_NAME.test(wanted)) {
      setProblem(BAD_AGENT_NAME_TEXT);
      return;
    }
    setNaming("");
    choose({ from: "yours", name: wanted });
  }

  const edit = (change: Partial<AgentDraft>) => setDraft({ ...fields, ...change });
  // A preference this run does not offer is shown as none, and said under the list.
  const preferred = startingChoice(groups, fields);
  const { provider } = fields;
  const passedOver =
    provider === undefined || !preferred.passedOver ? undefined : (
      <p className="note passedover">
        {preferenceText(name ?? "", { ...fields, provider }, true, false)}
      </p>
    );

  return (
    <section className="panel" aria-label="Profiles">
      <div className="detail prompts agents">
        {unlisted !== undefined && <p className="problem">{unlisted}</p>}
        {/* A fixed height of about six profiles, scrolling past them, as in the Prompts panel. */}
        <div className="promptgroups">
          {agents.length === 0 && unlisted === undefined && (
            <div className="emptylist">
              <p>{NO_PROFILES_TEXT}</p>
              <p className="note">{NO_PROFILES_NOTE}</p>
            </div>
          )}
          {agentGroupsOf(agents).map(({ from: group, agents: inIt }) => (
            <div key={group}>
              <p
                className="note"
                title={inIt[0] === undefined ? undefined : folderOf(inIt[0].file)}
              >
                {promptFromText(group)}
              </p>
              <ul className="promptlist">
                {inIt.map((agent) => (
                  <li key={agent.file}>
                    <button
                      type="button"
                      aria-pressed={agent === shown}
                      className={agent.hidden === true ? "hidden" : ""}
                      onClick={() => choose(agent)}
                    >
                      <span>{agent.name}</span>
                      <span className="note">{agentStateText(agent)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="keeprow">
          <input
            aria-label="New profile's name"
            placeholder={NEW_AGENT_PLACEHOLDER}
            value={naming}
            onChange={(event) => setNaming(event.target.value)}
          />
          <button type="button" onClick={create} disabled={naming.trim() === ""}>
            {NEW_PROFILE_TEXT}
          </button>
        </div>
        {name !== undefined && from !== undefined && (
          <div className="promptshown">
            <p className="heading">
              {name}{" "}
              <span className="note">
                · {promptFromText(from)} · {shown?.file ?? NOT_SAVED_NOTE}
              </span>
            </p>
            {shown?.hidden === true && <p className="note">{HIDDEN_AGENT_NOTE}</p>}
            {shown?.problems?.map((each) => (
              <p className="problem" key={each}>
                {each}
              </p>
            ))}
            {!yours && shown !== undefined && (
              <p className="note">{projectAgentNote(shown.file)}</p>
            )}
            <p className="sectionname">{PROFILE_HEADING}</p>
            <Fields>
              <Field name={DESCRIPTION_FIELD} id={yours ? describedId : undefined}>
                {yours ? (
                  <textarea
                    id={describedId}
                    rows={2}
                    value={fields.description}
                    onChange={(event) => edit({ description: event.target.value })}
                  />
                ) : (
                  <span>{fields.description}</span>
                )}
              </Field>
              {yours ? (
                <>
                  <PromptPicker
                    value={fields.prompt === DEFAULT_PROMPT ? undefined : fields.prompt}
                    onChange={(prompt) => edit({ prompt: prompt ?? DEFAULT_PROMPT })}
                    unnamed={DEFAULT_PROMPT_TEXT}
                  />
                  <ModelPicker
                    label={PREFERRED_MODEL_FIELD}
                    value={provider === undefined || passedOver ? undefined : preferred.chosen}
                    onChange={(chosen) => setDraft(withPreference(fields, chosen))}
                    none={{
                      text: NO_PREFERENCE_TEXT,
                      choose: () => setDraft(withPreference(fields, undefined)),
                    }}
                    note={passedOver}
                  />
                </>
              ) : (
                <>
                  <Field name={PROMPT_LABEL}>
                    <span>{fields.prompt}</span>
                  </Field>
                  <Field name={PREFERRED_MODEL_FIELD}>
                    <span>{profileModelText(fields)}</span>
                  </Field>
                </>
              )}
            </Fields>
            {yours && (
              <div className="keeprow">
                <button type="button" onClick={() => void save()} disabled={draft === undefined}>
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setDraft(undefined)}
                  disabled={draft === undefined}
                >
                  Back to what is saved
                </button>
                {shown !== undefined &&
                  (!confirming ? (
                    <button type="button" onClick={() => setConfirming(true)}>
                      Delete
                    </button>
                  ) : (
                    <span className="confirm">
                      {deleteAgentConfirmText(name)}
                      <button type="button" onClick={() => void remove()}>
                        Delete
                      </button>
                      <button type="button" onClick={() => setConfirming(false)}>
                        Keep it
                      </button>
                    </span>
                  ))}
              </div>
            )}
            {shown?.memory !== undefined && (
              <>
                <p className="sectionname">
                  {MEMORY_HEADING} <span className="note">· {shown.memory.file}</span>
                </p>
                <p className="note">{MEMORY_NOTE}</p>
                <textarea
                  aria-label={`The memory of ${name}`}
                  spellCheck={false}
                  value={memory ?? shown.memory.text}
                  onChange={(event) => setMemory(event.target.value)}
                />
                <div className="keeprow">
                  <button
                    type="button"
                    onClick={() => void keepMemory()}
                    disabled={memory === undefined}
                  >
                    Save the memory
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemory(undefined)}
                    disabled={memory === undefined}
                  >
                    Back to what is saved
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {problem !== undefined && <p className="problem">{problem}</p>}
        <p className="note">{AGENTS_NOTE}</p>
      </div>
    </section>
  );
}
