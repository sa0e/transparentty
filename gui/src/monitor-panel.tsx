import { type CSSProperties, Fragment, useContext, useEffect, useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import { applyModelsEvent, listedModel, NO_MODEL_LISTS } from "../../src/core/models.ts";
import { applyRateLimitEvent, NO_RATE_LIMITS } from "../../src/core/rate-limits.ts";
import { type CostTotals, costsOf } from "../../src/core/totals.ts";
import { activityOf, applyActivityEvent, NO_ACTIVITY, statusOf } from "./activity.ts";
import { agentStatusOf, applySideCallsEvent, listedAgent, NO_SIDE_CALLS } from "./agent-status.ts";
import { type CallRow, callRowsOf } from "./call-feed.ts";
import { applyCallsEvent, NO_CALLS } from "./calls.ts";
import type { ContentsPart } from "./contents.ts";
import { Meter, useContextFolds } from "./context-bar.tsx";
import {
  applyNoProviderEvent,
  type ConversationRow,
  inConversation,
  listedRowsOf,
  shownConversation,
} from "./conversations.ts";
import { agentContextOf, type Fill, type Part, type Rate } from "./fill.ts";
import {
  type AccountAlert,
  accountAlertsOf,
  applyTurnEvent,
  NO_TURNS,
  type TurnCounts,
  turnCountsOf,
} from "./monitor.ts";
import { RecordingSwitch, useRecording } from "./panel-head.tsx";
import { PanelShownContext } from "./panel-shown.ts";
import { useSession } from "./session.ts";
import { ShowPanelContext } from "./show-panel.ts";
import {
  agentCostTitle,
  agentIdText,
  agentNameText,
  agentStatusText,
  agoText,
  alertTitle,
  CONTEXT_HEADING,
  clockText,
  contextShareText,
  endedText,
  FREE_TEXT,
  KEPT_TEXT,
  kindsToggleTitle,
  limitNoteText,
  lowLimitAlertText,
  MONITOR_LABEL,
  monitorOffText,
  NO_AGENTS_TEXT,
  NO_CALLS_YET_TEXT,
  NO_PROMPT_YET_TEXT,
  NO_PROVIDER_TEXT,
  numberText,
  OPEN_USAGE_TEXT,
  partLabelText,
  partLinkTitle,
  partShareText,
  partsToggleTitle,
  pausedAlertText,
  rateText,
  speedText,
  spendText,
  spendTitle,
  TOOL_CALLS_HEADING,
  TURN_FIELDS,
  turnHeading,
  turnInputText,
} from "./text.ts";
import { anyCalls } from "./usage.ts";
import { useFold } from "./use-fold.ts";

/** How many of an agent's tool calls its section lists, newest first. */
const NEWEST_CALLS = 4;

/** What one agent's section draws. */
type AgentView = {
  readonly row: ConversationRow;
  readonly model: string | undefined;
  readonly status: string;
  readonly working: boolean;
  readonly fill: Fill | undefined;
  readonly rate: Rate;
  readonly turn: TurnCounts | undefined;
  readonly calls: readonly CallRow[];
  /** Everything it has cost, its side work included: its row in Usage (ADR-0056). */
  readonly spent: CostTotals;
};

/**
 * The Monitor panel (ADR-0048): what every agent of the session is doing, a
 * section each, a subagent under the agent that started it. Each shows how
 * full its context is, as a bar that opens into its parts; its current turn,
 * or its last, with numbers that move while a reply arrives; and its newest
 * tool calls, with how long ago each was taken up. Its cost opens Usage, as
 * its bar opens Context; and while the account has something wrong, a line
 * above them all says so.
 */
export function MonitorPanel() {
  const { store, choosePart, chooseConversation, chosenConversation } = useSession();
  const showPanel = useContext(ShowPanelContext);
  const { recording, toggle } = useRecording<never>("monitor");
  // When recording was switched off here; absent when it was off from the start.
  const [stoppedAt, setStoppedAt] = useState<number>();
  const live = { live: recording.on };
  const folds = useContextFolds(store, recording.on);
  const { view, totals } = folds;
  const turns = useFold(store, applyTurnEvent, NO_TURNS, live);
  const activity = useFold(store, applyActivityEvent, NO_ACTIVITY, live);
  const calls = useFold(store, applyCallsEvent, NO_CALLS, live);
  const side = useFold(store, applySideCallsEvent, NO_SIDE_CALLS, live);
  const none = useFold(store, applyNoProviderEvent, false, live);
  const limits = useFold(store, applyRateLimitEvent, NO_RATE_LIMITS, live);
  const [open, setOpen] = useState<ReadonlySet<EventId>>(new Set());
  useTick(1000, recording.on);
  const flipRecording = (): void => {
    setStoppedAt(recording.on ? Date.now() : undefined);
    toggle(store.lastId(), []);
  };
  const head = (
    <header className="head">
      <span className="row">
        <RecordingSwitch on={recording.on} onToggle={flipRecording} />
        {!recording.on && <span className="note">{monitorOffText(stoppedAt)}</span>}
      </span>
    </header>
  );

  // Read on each draw, which a new event or the tick brings: the clocks need no event to move.
  // Off, they stand where they stood when recording stopped.
  const now = recording.on ? Date.now() : (stoppedAt ?? Date.now());
  const alerts = (
    <AccountAlerts alerts={accountAlertsOf(limits, now)} onOpen={() => showPanel("usage")} />
  );

  const { history } = view;
  const callRows = callRowsOf(history, calls);
  // A subagent that is done leaves the Monitor too, unless it is the one shown (ADR-0059).
  const shown = shownConversation(history, chosenConversation);
  const rows = listedRowsOf(history, (id) =>
    listedAgent(id, history, activity, callRows, side, shown),
  );
  if (rows.length === 0) {
    return (
      <section className="panel" aria-label={MONITOR_LABEL}>
        {head}
        {alerts}
        {recording.on && <p className="empty pad">{none ? NO_PROVIDER_TEXT : NO_AGENTS_TEXT}</p>}
      </section>
    );
  }
  const agentOf = (row: ConversationRow): AgentView => {
    const inIt = inConversation(history, row.id);
    const working = statusOf(activityOf(activity, inIt)) !== "idle";
    const { model, fill, rate, arriving } = agentContextOf(folds, row.id);
    const turn = turns.newest.get(row.id);
    return {
      row,
      model,
      status: agentStatusText(agentStatusOf(row.id, history, activity, callRows, side)),
      working,
      fill,
      rate,
      turn: turn === undefined ? undefined : turnCountsOf(turn, totals, arriving, working, now),
      calls: callRows.filter((call) => call.conversation === row.id).slice(0, NEWEST_CALLS),
      spent: costsOf(totals, row.id),
    };
  };
  const flip = (id: EventId): void => {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    setOpen(next);
  };

  return (
    <section className="panel" aria-label={MONITOR_LABEL}>
      {head}
      {alerts}
      <div className="monitor">
        {rows.map((row) => (
          <AgentSection
            key={row.id}
            agent={agentOf(row)}
            open={open.has(row.id)}
            onToggle={() => flip(row.id)}
            onChoose={(part) => {
              // The part of this agent's context, in the Context panel (ADR-0053).
              choosePart(part, row.id);
              showPanel("contents");
            }}
            onUsage={() => {
              // What this agent cost, in its row of the Usage panel (ADR-0056).
              chooseConversation(row.id);
              showPanel("usage");
            }}
            now={now}
          />
        ))}
      </div>
    </section>
  );
}

/**
 * Draws the panel again every `every` milliseconds while it is in view and
 * recording, so its clocks move; out of view or off, it stands still.
 */
function useTick(every: number, recording: boolean): void {
  const [, setTicks] = useState(0);
  const running = useContext(PanelShownContext) && recording;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTicks((ticks) => ticks + 1), every);
    return () => clearInterval(timer);
  }, [every, running]);
}

function AgentSection(props: {
  agent: AgentView;
  open: boolean;
  onToggle: () => void;
  onChoose: (part: ContentsPart) => void;
  onUsage: () => void;
  now: number;
}) {
  const { agent, open, onToggle, onChoose, onUsage, now } = props;
  const { row, fill, turn, spent } = agent;
  const name = agentNameText(row);
  return (
    <section
      className="agent"
      aria-label={name}
      // How deep it stands in the Session panel's tree: a subagent under its boss.
      style={{ "--depth": row.depth } as CSSProperties}
    >
      <div className="agenthead">
        {/* The name gives way last: the id and model first, then the status, which has a line of its own when narrow. */}
        <p className="who">
          <span className={agent.working ? "dot on" : "dot"} />
          <strong className="clip" title={name}>
            {name}
          </strong>
          <span className="agentid note clip">
            {agentIdText(row.id)}
            {agent.model === undefined ? "" : ` · ${agent.model}`}
          </span>
        </p>
        <p className="status note clip" title={agent.status}>
          {agent.status}
        </p>
        {anyCalls(spent) && (
          <button
            type="button"
            className="cost figure"
            title={agentCostTitle(spent)}
            onClick={onUsage}
          >
            {spendText(spent)}
          </button>
        )}
      </div>
      <p className="label">
        {fill === undefined ? (
          <span>{CONTEXT_HEADING}</span>
        ) : (
          <button
            type="button"
            className="partstoggle"
            aria-expanded={open}
            title={partsToggleTitle(open)}
            onClick={onToggle}
          >
            {open ? "▾ " : "▸ "}
            {CONTEXT_HEADING}
          </button>
        )}
        {fill !== undefined && <span className="figure">{contextShareText(fill)}</span>}
      </p>
      {fill !== undefined && fill.window !== undefined && (
        <Meter fill={fill} window={fill.window} onChoose={onChoose} />
      )}
      {fill !== undefined && open && <Parts fill={fill} rate={agent.rate} onChoose={onChoose} />}
      <p className="label">{turnHeading(agent.working)}</p>
      {turn === undefined ? (
        <p className="note">{NO_PROMPT_YET_TEXT}</p>
      ) : (
        <dl className="stats">
          <Stat name={TURN_FIELDS.input} value={turnInputText(turn.input, turn.uncounted)} />
          <Stat name={TURN_FIELDS.output} value={numberText(Math.round(turn.output))} />
          <Stat
            name={TURN_FIELDS.cost}
            value={spendText(turn.cost)}
            title={spendTitle(turn.cost)}
          />
          <Stat name={TURN_FIELDS.speed} value={speedText(turn.speed)} />
          <Stat name={TURN_FIELDS.rounds} value={numberText(turn.rounds)} />
          <Stat name={TURN_FIELDS.took} value={clockText(turn.took)} />
        </dl>
      )}
      <p className="label">{TOOL_CALLS_HEADING}</p>
      {agent.calls.length === 0 ? (
        <p className="note">{NO_CALLS_YET_TEXT}</p>
      ) : (
        <ul className="calls">
          {agent.calls.map((call) => (
            // The row's hover text is what the call was given, kept when a narrow panel hides it.
            <li key={call.item} className={call.end} title={call.input}>
              <span className="figure">
                {agoText(call.at === undefined ? undefined : now - call.at)}
              </span>
              <span className="figure clip">{call.name}</span>
              <span className="what clip note">{call.what}</span>
              <span className="end clip">{endedText(call)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Stat({ name, value, title }: { name: string; value: string; title?: string }) {
  return (
    <div title={title}>
      <dt>{name}</dt>
      <dd className="figure">{value}</dd>
    </div>
  );
}

/**
 * What is wrong with the account, a line each, drawn only while it is: a
 * pause at a spend limit, a model nearly out of a rate limit. Each opens
 * Usage, where the account is (ADR-0056).
 */
function AccountAlerts(props: { alerts: readonly AccountAlert[]; onOpen: () => void }) {
  const { alerts, onOpen } = props;
  const { store } = useSession();
  const lists = useFold(store, applyModelsEvent, NO_MODEL_LISTS);
  if (alerts.length === 0) return null;
  const line = (alert: AccountAlert): readonly [text: string, detail: string] => {
    if (alert.kind === "paused") return [pausedAlertText(alert.reached), alert.reached.message];
    const { provider, model } = alert.card.limits;
    const name = listedModel(lists, provider, model)?.name ?? model;
    return [lowLimitAlertText(name, alert.card), limitNoteText(alert.card)];
  };
  return (
    <div className="alerts">
      {alerts.map((alert) => {
        const [text, detail] = line(alert);
        return (
          <button
            key={text}
            type="button"
            className="alert"
            title={alertTitle(detail)}
            onClick={onOpen}
          >
            <span className="text">{text}</span>
            <span className="go">{OPEN_USAGE_TEXT}</span>
          </button>
        );
      })}
    </div>
  );
}

/** An agent's context part by part, the room around it, what is off the desk, and the rate used; each row opens Context. */
function Parts(props: { fill: Fill; rate: Rate; onChoose: (part: ContentsPart) => void }) {
  const { fill, rate, onChoose } = props;
  const [messages, setMessages] = useState(false);
  const { window, kept, free } = fill;
  const row = (part: Part<ContentsPart>, approx = true) => (
    <Row part={part} window={window} approx={approx} onChoose={() => onChoose(part.kind)} />
  );
  return (
    <div className="partsbox">
      <ul className="parts">
        {fill.parts.map((part) =>
          part.kind === "messages" ? (
            <Fragment key={part.kind}>
              <li>
                <Row
                  part={part}
                  window={window}
                  onChoose={() => onChoose(part.kind)}
                  toggle={{ open: messages, flip: () => setMessages(!messages) }}
                />
              </li>
              {messages &&
                fill.messages.map((pile) => (
                  <li key={pile.kind} className="inner">
                    {row(pile)}
                  </li>
                ))}
            </Fragment>
          ) : (
            <li key={part.kind}>{row(part)}</li>
          ),
        )}
        {kept !== undefined && free !== undefined && window !== undefined && (
          <>
            <li>{row(room("kept", kept), false)}</li>
            <li>{row(room("free", free), false)}</li>
          </>
        )}
        {fill.off.count > 0 && <li>{row(fill.off)}</li>}
      </ul>
      <p className="note">{rateText(rate)}</p>
    </div>
  );
}

/** The room around the parts as a row of its own: nothing is in it. */
function room(kind: "kept" | "free", tokens: number): Part<ContentsPart> {
  return { kind, count: 1, characters: 0, tokens };
}

/**
 * A part's row: its colour, its name, its tokens and its share, as a link to
 * its text in the Context panel. The messages' row has a toggle of its own
 * in place of its colour, which shows its kinds.
 */
function Row(props: {
  part: Part<string>;
  window: number | undefined;
  onChoose: () => void;
  approx?: boolean;
  toggle?: { readonly open: boolean; readonly flip: () => void };
}) {
  const { part, window, onChoose, approx = true, toggle } = props;
  const isRoom = part.kind === "kept" || part.kind === "free";
  return (
    <div className={`part kind-${part.kind}`}>
      {toggle === undefined ? (
        <span className="swatch" />
      ) : (
        <button
          type="button"
          className="kinds"
          aria-expanded={toggle.open}
          title={kindsToggleTitle(toggle.open)}
          onClick={toggle.flip}
        >
          {toggle.open ? "▾" : "▸"}
        </button>
      )}
      <button
        type="button"
        className="go"
        title={isRoom ? meterRoomTitle(part.kind) : partLinkTitle(part)}
        onClick={onChoose}
      >
        <span className="name">{isRoom ? roomLabel(part.kind) : partLabelText(part)}</span>
        <span>
          {approx ? "~" : ""}
          {numberText(part.tokens)}
        </span>
        <span>{partShareText(part.tokens, window)}</span>
        <span className="arrow" aria-hidden="true">
          →
        </span>
      </button>
    </div>
  );
}

function roomLabel(kind: string): string {
  return kind === "kept" ? KEPT_TEXT : FREE_TEXT;
}

function meterRoomTitle(kind: string): string {
  return `${roomLabel(kind)}: open in Context.`;
}
