import { useId, useState } from "react";
import type { Answerer } from "../../src/core/agent-event.ts";
import type { Command } from "../../src/core/command.ts";
import { DEFAULT_PROMPT, type ListedAgent, PROMPT_NAME } from "../../src/core/system-prompt.ts";
import {
  type AgentDraft,
  agentGroupsOf,
  canStartAs,
  draftOf,
  saveAgentCommand,
  useAgents,
} from "./agents.ts";
import { sendCommand } from "./connection.ts";
import { Field, Fields } from "./field.tsx";
import { ModelPicker } from "./model-picker.tsx";
import { PromptPicker } from "./prompt-picker.tsx";
import { useSession } from "./session.ts";
import {
  AGENTS_NOTE,
  agentStartText,
  agentStateText,
  BAD_AGENT_NAME_TEXT,
  DEFAULT_PROMPT_TEXT,
  DESCRIPTION_FIELD,
  deleteAgentConfirmText,
  folderOf,
  HIDDEN_AGENT_NOTE,
  MEMORY_HEADING,
  MEMORY_NOTE,
  MODEL_FIELD,
  NEW_AGENT_PLACEHOLDER,
  NEW_PROFILE_TEXT,
  NO_PROFILES_NOTE,
  NO_PROFILES_TEXT,
  NOT_SAVED_NOTE,
  PROFILE_HEADING,
  PROMPT_LABEL,
  profileModelText,
  projectAgentNote,
  promptFromText,
} from "./text.ts";

/**
 * Every agent (ADR-0030): the project's, shown and edited as files, and the
 * user's, written here from a form; each agent's memory, shown and written
 * here; and a conversation started as one. Each write is a command the log
 * records whole.
 */
export function AgentsPanel() {
  const { token, chooseConversation } = useSession();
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

  async function startAs(agent: string): Promise<void> {
    const events = await send({ kind: "start", agent });
    if (events?.[0] !== undefined) chooseConversation(events[0]);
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
  const answerer: Answerer | undefined =
    fields.provider !== undefined && fields.model !== undefined
      ? { provider: fields.provider, model: fields.model }
      : undefined;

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
                    label={MODEL_FIELD}
                    value={answerer}
                    onChange={({ provider, model }) => edit({ provider, model })}
                  />
                </>
              ) : (
                <>
                  <Field name={PROMPT_LABEL}>
                    <span>{fields.prompt}</span>
                  </Field>
                  <Field name={MODEL_FIELD}>
                    <span>{profileModelText(answerer)}</span>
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
            {shown !== undefined && canStartAs(shown) && (
              <div className="row end">
                <button type="button" onClick={() => void startAs(shown.name)}>
                  {agentStartText(shown.name)}
                </button>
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
