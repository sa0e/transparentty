import { type CSSProperties, type MouseEvent, useState } from "react";
import type { Answerer, EventId } from "../../src/core/agent-event.ts";
import { type CacheLifetime, DEFAULT_LIFETIME } from "../../src/core/cache.ts";
import type { Command } from "../../src/core/command.ts";
import { type Effort, effortFor } from "../../src/core/effort.ts";
import { applyHistoryEvent, EMPTY_HISTORY } from "../../src/core/history.ts";
import {
  applyTotalsEvent,
  EMPTY_TOTALS_STATE,
  type TokenTotals,
  totalsOf,
} from "../../src/core/totals.ts";
import { applyActivityEvent, NO_ACTIVITY } from "./activity.ts";
import {
  type AgentStatus,
  agentStatusOf,
  applySideCallsEvent,
  listedAgent,
  NO_SIDE_CALLS,
} from "./agent-status.ts";
import { canStartAs, useAgents } from "./agents.ts";
import { callRowsOf } from "./call-feed.ts";
import { applyCallsEvent, NO_CALLS } from "./calls.ts";
import { sendCommand } from "./connection.ts";
import { type MenuItem, menuOrigin } from "./context-menu.ts";
import { ContextMenu, type OpenMenu } from "./context-menu.tsx";
import {
  applyNoProviderEvent,
  applyProvidersEvent,
  type ConversationRow,
  listedRowsOf,
  NO_PROVIDERS,
  openSubagentsOf,
  shownConversation,
} from "./conversations.ts";
import type { DesktopBridge } from "./desktop.ts";
import { EffortPicker } from "./effort-picker.tsx";
import type { EventStore } from "./event-store.ts";
import { Field, Fields, FoldingSection, Section } from "./field.tsx";
import { LifetimePicker } from "./lifetime-picker.tsx";
import { MenuButton } from "./menu-button.tsx";
import { keyOf, levelsOf, savedPick, savePick, startingChoice } from "./model-choice.ts";
import { ModelPicker, useModelGroups } from "./model-picker.tsx";
import { NameBox } from "./name-box.tsx";
import { ProfilePicker } from "./profile-picker.tsx";
import { PromptPicker } from "./prompt-picker.tsx";
import { useSession } from "./session.ts";
import {
  applyFolderOpenEvent,
  applySessionFolderEvent,
  NO_FOLDER,
  NO_FOLDERS_NOT_OPENED,
  type SessionFolder,
} from "./session-folder.ts";
import { applyOpenSessionEvent, NO_SESSION } from "./session-tabs.ts";
import {
  AGENT_MENU_LABEL,
  AGENT_NAME_LABEL,
  ALL_AGENTS_CLOSED_TEXT,
  agentFactsText,
  agentFactsTitle,
  agentIdText,
  agentNameText,
  agentStartText,
  agentStatusText,
  asAgentText,
  CHANGE_FOLDER_TEXT,
  CHAT_PROMPT_TEXT,
  CLOSE_AGENT_TEXT,
  CLOSE_SESSION_MENU_TEXT,
  CONVERSATIONS_HEADING,
  closeAgentConfirmText,
  DEFAULT_PROMPT_TEXT,
  EFFORT_FIELD,
  FOLDER_GONE_TEXT,
  FOLDER_HEADING,
  folderNotOpenedText,
  LIFETIME_FIELD,
  MODEL_FIELD,
  NEW_AGENT_HEADING,
  NO_FOLDER_TEXT,
  NO_PROVIDER_TEXT,
  openFolderTitle,
  PROMPT_LABEL,
  preferenceText,
  RENAME_AGENT_TEXT,
  SHOW_IN_FILE_MANAGER_TEXT,
  START_AGENT_TEXT,
  THIS_SESSION_MENU_TEXT,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * The Session panel (ADR-0034): the session's own. At the top the folder it
 * works in, which a click opens in the file manager, with Change… while the
 * session is new; then every conversation
 * of the log as a small tree, a split under the one it was split from, where
 * choosing one moves every other panel but Events to it; then a new agent,
 * the one place to start one, in a section that folds; then the session's
 * own actions, in a menu.
 */
export function ConversationsPanel() {
  const { store, token, desktop, chosenConversation, chooseConversation } = useSession();
  const where = useFold(store, applySessionFolderEvent, NO_FOLDER);
  const opened = useFold(store, applyOpenSessionEvent, NO_SESSION);
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY);
  const activity = useFold(store, applyActivityEvent, NO_ACTIVITY);
  const calls = useFold(store, applyCallsEvent, NO_CALLS);
  const side = useFold(store, applySideCallsEvent, NO_SIDE_CALLS);
  const providers = useFold(store, applyProvidersEvent, NO_PROVIDERS);
  const none = useFold(store, applyNoProviderEvent, false);
  // What each agent is doing, worked out from its calls as the Calls panel lists them.
  const callRows = callRowsOf(history, calls);
  const statusOf = (conversation: EventId): AgentStatus =>
    agentStatusOf(conversation, history, activity, callRows, side);
  // What each conversation was counted for, in tokens (ADR-0031).
  const totals = useFold(store, applyTotalsEvent, EMPTY_TOTALS_STATE);
  const shown = shownConversation(history, chosenConversation);
  // A subagent that is done leaves the list, unless it is the one shown (ADR-0059).
  const rows = listedRowsOf(history, (id) =>
    listedAgent(id, history, activity, callRows, side, shown),
  );
  const [menu, setMenu] = useState<OpenMenu>();
  const [problem, setProblem] = useState<string>();

  /** Opens an agent's menu where the right-click or the menu key came from; its first button gets the focus back. */
  function openMenu(event: MouseEvent<HTMLElement>, items: readonly MenuItem[]): void {
    event.preventDefault();
    const where = event.currentTarget;
    const at = menuOrigin({ x: event.clientX, y: event.clientY }, where.getBoundingClientRect());
    const opener = where.querySelector("button") ?? where;
    setMenu({ at, label: AGENT_MENU_LABEL, items, opener });
  }

  async function send(command: Command): Promise<void> {
    const result = await sendCommand(token, command);
    setProblem(result.ok ? undefined : result.problem);
  }

  return (
    <section className="panel" aria-label={where.chat ? "Chat" : "Session"}>
      <FolderView where={where} desktop={desktop} token={token} store={store} />
      <Section name={CONVERSATIONS_HEADING}>
        {rows.length === 0 ? (
          <p className="empty">
            {history.conversations.size === 0
              ? "No agent has started yet."
              : ALL_AGENTS_CLOSED_TEXT}
          </p>
        ) : (
          <ul className="conversations">
            {rows.map((row) => (
              <Row
                key={row.id}
                row={row}
                chosen={row.id === shown}
                choose={() => chooseConversation(row.id)}
                status={statusOf(row.id)}
                totals={totalsOf(totals, row.id)}
                subagents={openSubagentsOf(history, row.id)}
                onMenu={openMenu}
                send={send}
              />
            ))}
          </ul>
        )}
        {problem !== undefined && <p className="problem pad">{problem}</p>}
      </Section>
      {menu !== undefined && (
        <ContextMenu
          key={`${menu.at.x},${menu.at.y},${menu.items.length}`}
          menu={menu}
          onClose={() => setMenu((current) => (current === menu ? undefined : current))}
        />
      )}
      {providers.length > 0 && (
        <NewConversation chat={where.chat} first={history.conversations.size === 0} />
      )}
      {none && <p className="note pad">{NO_PROVIDER_TEXT}</p>}
      {opened.session !== undefined && <SessionActions session={opened.session} token={token} />}
    </section>
  );
}

/**
 * The folder the session works in, drawn as a link a click opens in the
 * system's file manager, which the agent does (ADR-0033, decision 5). While
 * the session is new, Change… opens the window's folder dialog and sends the
 * folder chosen, which the log records. A folder that could not be opened is
 * said to be so, and is no link. A chat has none, which is said (ADR-0054).
 */
function FolderView({
  where,
  desktop,
  token,
  store,
}: {
  where: SessionFolder;
  desktop: DesktopBridge | undefined;
  token: string;
  store: EventStore;
}) {
  const [problem, setProblem] = useState<string>();
  const [asked, setAsked] = useState<EventId>();
  const notOpened = useFold(store, applyFolderOpenEvent, NO_FOLDERS_NOT_OPENED);
  if (where.chat) {
    return (
      <div className="pad session-folder">
        <Fields>
          <Field name={FOLDER_HEADING}>
            <span className="note">{NO_FOLDER_TEXT}</span>
          </Field>
        </Fields>
      </div>
    );
  }
  if (where.folder === undefined) return null;
  const canChange = desktop !== undefined && !where.begun && !where.gone;
  const tries = asked === undefined ? undefined : notOpened.get(asked);

  async function change(): Promise<void> {
    const chosen = await desktop?.chooseFolder();
    if (chosen === undefined) return;
    const result = await sendCommand(token, { kind: "choose_folder", folder: chosen });
    setProblem(result.ok ? undefined : result.problem);
  }

  async function open(): Promise<void> {
    const result = await sendCommand(token, { kind: "open_folder" });
    setProblem(result.ok ? undefined : result.problem);
    setAsked(result.ok ? result.events[0] : undefined);
  }

  return (
    <div className="pad session-folder">
      <Fields>
        <Field name={FOLDER_HEADING}>
          <div className="row">
            {where.gone ? (
              <span className="path" title={where.folder}>
                {where.folder}
              </span>
            ) : (
              <button
                type="button"
                className="path folder-link"
                title={openFolderTitle(where.folder)}
                onClick={() => void open()}
              >
                {where.folder}
              </button>
            )}
            {canChange && (
              <button type="button" onClick={() => void change()}>
                {CHANGE_FOLDER_TEXT}
              </button>
            )}
          </div>
          {where.gone && <p className="problem">{FOLDER_GONE_TEXT}</p>}
          {tries !== undefined && <p className="problem">{folderNotOpenedText(tries)}</p>}
          {problem !== undefined && <p className="problem">{problem}</p>}
        </Field>
      </Fields>
    </div>
  );
}

/** What can be done with the session as a whole, once it has begun and has a file: a menu, like the bar's Panels. */
function SessionActions({ session, token }: { session: string; token: string }) {
  const [problem, setProblem] = useState<string>();

  async function send(command: Command): Promise<void> {
    const result = await sendCommand(token, command);
    setProblem(result.ok ? undefined : result.problem);
  }

  const items = [
    {
      label: SHOW_IN_FILE_MANAGER_TEXT,
      choose: () => void send({ kind: "show_in_file_manager", session }),
    },
    { label: CLOSE_SESSION_MENU_TEXT, choose: () => void send({ kind: "close_session", session }) },
  ];
  return (
    <div className="section">
      <div className="session-menu">
        <MenuButton label={THIS_SESSION_MENU_TEXT} items={items} edge="left" />
      </div>
      {problem !== undefined && <p className="problem">{problem}</p>}
    </div>
  );
}

/**
 * A new agent, from nothing or from a profile (ADR-0030, decision 6): a
 * profile's prompt is its own, and its preferred model is chosen first, or
 * the first provider's when the run does not offer it, which is said. It
 * is open while the session has no agent, folds to its name once the `first`
 * has started, and opens again on a click. A chat starts from no profile, so
 * it offers none, and its default prompt is `chat` (ADR-0054).
 */
function NewConversation({ chat, first }: { chat: boolean; first: boolean }) {
  const { token, chooseConversation, preferences } = useSession();
  const { agents } = useAgents();
  const groups = useModelGroups();
  const [chosenProfile, setProfile] = useState<string>();
  const [by, setBy] = useState<Answerer>();
  const [prompt, setPrompt] = useState<string>();
  const [cache, setCache] = useState<CacheLifetime>();
  const [effort, setEffort] = useState<Effort>();
  const [problem, setProblem] = useState<string>();
  // The model picked last, which a new agent starts on while it is still offered (ADR-0050).
  const [picked, setPicked] = useState(() => savedPick(preferences));
  // A profile that went, or stopped fitting, since it was chosen counts as none.
  const profile = chat
    ? undefined
    : agents.find((each) => each.name === chosenProfile && canStartAs(each));
  const starting = startingChoice(groups, profile?.agent ?? {}, picked);
  const answerer = by ?? starting.chosen;
  // Always a level for a model that takes one: the one chosen, as far as the model takes it, else high (ADR-0037).
  const levels = levelsOf(groups, answerer);
  const level = "levels" in levels ? effortFor(effort, levels.levels) : undefined;

  function chooseProfile(name: string | undefined): void {
    setProfile(name);
    setBy(undefined);
  }

  async function start(): Promise<void> {
    const result = await sendCommand(token, {
      kind: "start",
      ...answerer,
      ...(profile !== undefined ? { agent: profile.name } : prompt === undefined ? {} : { prompt }),
      ...(cache === undefined ? {} : { cache }),
      ...(level === undefined ? {} : { effort: level }),
    });
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    if (answerer !== undefined) setPicked(savePick(preferences, picked, answerer));
    setProblem(undefined);
    chooseConversation(result.events[0]);
  }

  const preferred = profile?.agent;
  const same =
    answerer !== undefined &&
    starting.chosen !== undefined &&
    keyOf(answerer) === keyOf(starting.chosen);
  const note =
    profile === undefined || preferred?.provider === undefined ? undefined : (
      <p className={starting.passedOver ? "note passedover" : "note"}>
        {preferenceText(
          profile.name,
          {
            provider: preferred.provider,
            ...(preferred.model === undefined ? {} : { model: preferred.model }),
          },
          starting.passedOver,
          same,
        )}
      </p>
    );

  return (
    <FoldingSection name={NEW_AGENT_HEADING} className="newagent" open={first}>
      <Fields>
        {!chat && (
          <ProfilePicker profiles={agents} value={profile?.name} onChange={chooseProfile} />
        )}
        {profile?.agent === undefined ? (
          <PromptPicker
            value={prompt}
            onChange={setPrompt}
            unnamed={chat ? CHAT_PROMPT_TEXT : DEFAULT_PROMPT_TEXT}
          />
        ) : (
          <Field name={PROMPT_LABEL}>
            <span>
              {profile.agent.prompt} <span className="note">· {asAgentText(profile.name)}</span>
            </span>
          </Field>
        )}
        <ModelPicker label={MODEL_FIELD} value={answerer} onChange={setBy} note={note} />
        <EffortPicker label={EFFORT_FIELD} levels={levels} value={level} onChange={setEffort} />
        <LifetimePicker
          label={LIFETIME_FIELD}
          value={cache ?? DEFAULT_LIFETIME}
          onChange={setCache}
        />
      </Fields>
      <div className="startrow">
        <button type="button" className="primary" onClick={() => void start()}>
          {profile === undefined ? START_AGENT_TEXT : agentStartText(profile.name)}
        </button>
      </div>
      {problem !== undefined && <p className="problem">{problem}</p>}
    </FoldingSection>
  );
}

/**
 * An agent's row, which a click chooses. Its right-click menu renames an
 * agent in place (not a subagent, which its boss names by its number) and
 * closes either, once the reader says so here, since nothing brings it back.
 */
function Row({
  row,
  chosen,
  choose,
  status,
  totals,
  subagents,
  onMenu,
  send,
}: {
  row: ConversationRow;
  chosen: boolean;
  choose: () => void;
  status: AgentStatus;
  totals: TokenTotals;
  /** How many of its subagents are open, which close with it. */
  subagents: number;
  onMenu: (event: MouseEvent<HTMLElement>, items: readonly MenuItem[]) => void;
  send: (command: Command) => Promise<void>;
}) {
  const [doing, setDoing] = useState<"rename" | "close">();
  const name = agentNameText(row);
  const line = agentStatusText(status);
  const facts = agentFactsText(row);
  // The depth is a number of steps, so it is set as a property the stylesheet multiplies.
  const depth = { "--depth": row.depth } as CSSProperties;
  const conversation = row.id;
  if (doing === "rename") {
    return (
      <li style={depth}>
        <NameBox
          current={row.title}
          shown={name}
          label={AGENT_NAME_LABEL}
          done={(renamed) => {
            setDoing(undefined);
            if (renamed !== undefined)
              void send({ kind: "rename_agent", conversation, name: renamed });
          }}
        />
      </li>
    );
  }
  if (doing === "close") {
    return (
      <li style={depth}>
        <span className="confirm">
          {closeAgentConfirmText(name, conversation, subagents)}
          <button type="button" onClick={() => void send({ kind: "close_agent", conversation })}>
            {CLOSE_AGENT_TEXT}
          </button>
          {/* biome-ignore lint/a11y/noAutofocus: the choice was asked for from the menu, and keeping the agent is the safe answer. */}
          <button type="button" autoFocus onClick={() => setDoing(undefined)}>
            Keep it
          </button>
        </span>
      </li>
    );
  }
  const close: MenuItem = { label: CLOSE_AGENT_TEXT, choose: () => setDoing("close") };
  const items: readonly MenuItem[] =
    row.boss === undefined
      ? [
          { label: RENAME_AGENT_TEXT, choose: () => setDoing("rename") },
          { ...close, divided: true },
        ]
      : [close];
  return (
    <li style={depth} onContextMenu={(event) => onMenu(event, items)}>
      <button type="button" aria-pressed={chosen} onClick={choose}>
        <span className="label">{name}</span>
        <span className="id">{agentIdText(row.id)}</span>
        <span className={`agentstatus ${toneOf(status)}`} title={line}>
          {line}
        </span>
        {facts !== "" && (
          <span className="agentfacts" title={agentFactsTitle(row, totals)}>
            {facts}
          </span>
        )}
      </button>
    </li>
  );
}

/** The colour of an agent's line: amber while it waits for you, green while it works, red after a failure. */
function toneOf(status: AgentStatus): "waiting" | "working" | "failed" | "idle" {
  if (status.kind === "waiting") return "waiting";
  if (status.kind !== "idle") return "working";
  return status.last?.outcome === "failed" ? "failed" : "idle";
}
