import { type CSSProperties, Fragment, useContext, useEffect, useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import { applyModelsEvent, listedModel, NO_MODEL_LISTS } from "../../src/core/models.ts";
import { applyTotalsEvent, EMPTY_TOTALS_STATE } from "../../src/core/totals.ts";
import { activityOf, applyActivityEvent, NO_ACTIVITY, statusOf } from "./activity.ts";
import { agentStatusOf, applySideCallsEvent, NO_SIDE_CALLS } from "./agent-status.ts";
import { type CallRow, callRowsOf } from "./call-feed.ts";
import { applyCallsEvent, NO_CALLS } from "./calls.ts";
import { applyContextEvent, EMPTY_CONTEXTS } from "./context.ts";
import {
  applyNoProviderEvent,
  type ConversationRow,
  inConversation,
  rowsOf,
} from "./conversations.ts";
import { answererOf, applyDeskEvent, deskOf, EMPTY_DESK_VIEW } from "./desk.ts";
import {
  applyArrivalEvent,
  arrivingOf,
  type Fill,
  fillOf,
  NO_ARRIVALS,
  type Part,
  type Rate,
  rateOf,
} from "./fill.ts";
import { applyTurnEvent, NO_TURNS, type TurnCounts, turnCountsOf } from "./monitor.ts";
import { RecordingSwitch, useRecording } from "./panel-head.tsx";
import { PanelShownContext } from "./panel-shown.ts";
import { useSession } from "./session.ts";
import {
  agentIdText,
  agentNameText,
  agentStatusText,
  agoText,
  CONTEXT_HEADING,
  clockText,
  contextShareText,
  endedText,
  FREE_TEXT,
  KEPT_TEXT,
  MONITOR_LABEL,
  monitorOffText,
  NO_AGENTS_TEXT,
  NO_CALLS_YET_TEXT,
  NO_PROMPT_YET_TEXT,
  NO_PROVIDER_TEXT,
  numberText,
  partDetailText,
  partLabelText,
  partShareText,
  partsToggleTitle,
  rateText,
  speedText,
  TOOL_CALLS_HEADING,
  TURN_FIELDS,
  turnHeading,
  turnInputText,
} from "./text.ts";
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
};

/**
 * The Monitor panel (ADR-0048): what every agent of the session is doing, a
 * section each, a subagent under the agent that started it. Each shows how
 * full its context is, as a bar that opens into its parts; its current turn,
 * or its last, with numbers that move while a reply arrives; and its newest
 * tool calls, with how long ago each was taken up.
 */
export function MonitorPanel() {
  const { store } = useSession();
  const { recording, toggle } = useRecording<never>("monitor");
  // When recording was switched off here; absent when it was off from the start.
  const [stoppedAt, setStoppedAt] = useState<number>();
  const live = { live: recording.on };
  const view = useFold(store, applyDeskEvent, EMPTY_DESK_VIEW, live);
  const contexts = useFold(store, applyContextEvent, EMPTY_CONTEXTS, live);
  const totals = useFold(store, applyTotalsEvent, EMPTY_TOTALS_STATE, live);
  const lists = useFold(store, applyModelsEvent, NO_MODEL_LISTS, live);
  const arrivals = useFold(store, applyArrivalEvent, NO_ARRIVALS, live);
  const turns = useFold(store, applyTurnEvent, NO_TURNS, live);
  const activity = useFold(store, applyActivityEvent, NO_ACTIVITY, live);
  const calls = useFold(store, applyCallsEvent, NO_CALLS, live);
  const side = useFold(store, applySideCallsEvent, NO_SIDE_CALLS, live);
  const none = useFold(store, applyNoProviderEvent, false, live);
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

  const { history } = view;
  const rows = rowsOf(history);
  if (rows.length === 0) {
    return (
      <section className="panel" aria-label={MONITOR_LABEL}>
        {head}
        {recording.on && <p className="empty pad">{none ? NO_PROVIDER_TEXT : NO_AGENTS_TEXT}</p>}
      </section>
    );
  }
  // Read on each draw, which a new event or the tick brings: the clocks need no event to move.
  // Off, they stand where they stood when recording stopped.
  const now = recording.on ? Date.now() : (stoppedAt ?? Date.now());
  const callRows = callRowsOf(history, calls);
  const agentOf = (row: ConversationRow): AgentView => {
    const inIt = inConversation(history, row.id);
    const working = statusOf(activityOf(activity, inIt)) !== "idle";
    const offer = answererOf(view, row.id);
    const window =
      offer === undefined ? undefined : listedModel(lists, offer.name, offer.model)?.inputLimit;
    const desk = deskOf(view, row.id);
    const rate = rateOf(totals, contexts, inIt);
    const arriving = arrivingOf(arrivals, totals, inIt);
    const turn = turns.newest.get(row.id);
    return {
      row,
      model: offer?.model,
      status: agentStatusText(agentStatusOf(row.id, history, activity, callRows, side)),
      working,
      fill: desk === undefined ? undefined : fillOf(desk, rate, window, arriving),
      rate,
      turn: turn === undefined ? undefined : turnCountsOf(turn, totals, arriving, working, now),
      calls: callRows.filter((call) => call.conversation === row.id).slice(0, NEWEST_CALLS),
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
      <div className="monitor">
        {rows.map((row) => (
          <AgentSection
            key={row.id}
            agent={agentOf(row)}
            open={open.has(row.id)}
            onToggle={() => flip(row.id)}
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
  now: number;
}) {
  const { agent, open, onToggle, now } = props;
  const { row, fill, turn } = agent;
  const name = agentNameText(row);
  return (
    <section
      className="agent"
      aria-label={name}
      // How deep it stands in the Session panel's tree: a subagent under its boss.
      style={{ "--depth": row.depth } as CSSProperties}
    >
      <p className="agenthead">
        <span className="clip">
          <span className={agent.working ? "dot on" : "dot"} />
          <strong>{name}</strong>
          <span className="note">
            {` ${agentIdText(row.id)}`}
            {agent.model === undefined ? "" : ` · ${agent.model}`}
          </span>
        </span>
        <span className="note clip">{agent.status}</span>
      </p>
      <p className="label">
        <span>{CONTEXT_HEADING}</span>
        {fill !== undefined && <span className="figure">{contextShareText(fill)}</span>}
      </p>
      {fill !== undefined && fill.window !== undefined && (
        <button
          type="button"
          className="meterbutton"
          aria-expanded={open}
          title={partsToggleTitle(open)}
          onClick={onToggle}
        >
          <Meter fill={fill} window={fill.window} />
        </button>
      )}
      {fill !== undefined && open && <Parts fill={fill} rate={agent.rate} />}
      <p className="label">{turnHeading(agent.working)}</p>
      {turn === undefined ? (
        <p className="note">{NO_PROMPT_YET_TEXT}</p>
      ) : (
        <dl className="stats">
          <Stat name={TURN_FIELDS.input} value={turnInputText(turn.input, turn.uncounted)} />
          <Stat name={TURN_FIELDS.output} value={numberText(Math.round(turn.output))} />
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
            <li key={call.item} className={call.end}>
              <span className="figure">
                {agoText(call.at === undefined ? undefined : now - call.at)}
              </span>
              <span className="figure clip">{call.name}</span>
              <span className="clip note" title={call.input}>
                {call.what}
              </span>
              <span className="end clip">{endedText(call)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Stat({ name, value }: { name: string; value: string }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd className="figure">{value}</dd>
    </div>
  );
}

/** The window as one bar: each part as wide as its share, the free space, then relief's room. */
function Meter({ fill, window }: { fill: Fill; window: number }) {
  const segments = [
    ...fill.parts.map(({ kind, tokens }) => [`kind-${kind}`, tokens] as const),
    ["kind-free", fill.free ?? 0] as const,
    ["kind-kept", fill.kept ?? 0] as const,
  ];
  return (
    <span className="meter">
      {segments.map(([kind, tokens]) => (
        // The share is a number, so it is set as a property the stylesheet uses for the width.
        <span key={kind} className={kind} style={{ "--share": tokens / window } as CSSProperties} />
      ))}
    </span>
  );
}

/** An agent's context part by part, the room around it, what is off the desk, and the rate used. */
function Parts({ fill, rate }: { fill: Fill; rate: Rate }) {
  const [messages, setMessages] = useState(false);
  const { window, kept, free } = fill;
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
                  open={messages}
                  onToggle={() => setMessages(!messages)}
                />
              </li>
              {messages &&
                fill.messages.map((pile) => (
                  <li key={pile.kind} className="inner">
                    <Row part={pile} window={window} />
                  </li>
                ))}
            </Fragment>
          ) : (
            <li key={part.kind}>
              <Row part={part} window={window} />
            </li>
          ),
        )}
        {kept !== undefined && free !== undefined && window !== undefined && (
          <>
            <li>
              <Room className="kind-kept" label={KEPT_TEXT} tokens={kept} window={window} />
            </li>
            <li>
              <Room className="kind-free" label={FREE_TEXT} tokens={free} window={window} />
            </li>
          </>
        )}
        {fill.off.count > 0 && (
          <li>
            <Row part={fill.off} window={undefined} />
          </li>
        )}
      </ul>
      <p className="note">{rateText(rate)}</p>
    </div>
  );
}

/** A part's row: its colour, its name, its tokens and its share. The messages' row opens. */
function Row(props: {
  part: Part<string>;
  window: number | undefined;
  open?: boolean;
  onToggle?: () => void;
}) {
  const { part, window, open, onToggle } = props;
  const cells = (
    <>
      <span className="swatch" />
      <span className="name">
        {onToggle === undefined ? "" : open ? "▾ " : "▸ "}
        {partLabelText(part)}
      </span>
      <span>~{numberText(part.tokens)}</span>
      <span>{partShareText(part.tokens, window)}</span>
    </>
  );
  const className = `part kind-${part.kind}`;
  return onToggle === undefined ? (
    <div className={className} title={partDetailText(part)}>
      {cells}
    </div>
  ) : (
    <button
      type="button"
      className={className}
      title={partDetailText(part)}
      aria-expanded={open}
      onClick={onToggle}
    >
      {cells}
    </button>
  );
}

/** A row of room: what relief keeps free below the window, and what is left. */
function Room(props: { className: string; label: string; tokens: number; window: number }) {
  return (
    <div className={`part ${props.className}`}>
      <span className="swatch" />
      <span className="name">{props.label}</span>
      <span>{numberText(props.tokens)}</span>
      <span>{partShareText(props.tokens, props.window)}</span>
    </div>
  );
}
