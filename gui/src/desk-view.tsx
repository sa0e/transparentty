import { type ReactNode, useState } from "react";
import type {
  Answerer,
  EventId,
  ProviderOffer,
  SystemPart,
  UsageReport,
} from "../../src/core/agent-event.ts";
import type { CacheLifetime } from "../../src/core/cache.ts";
import { type Effort, effortFor } from "../../src/core/effort.ts";
import {
  effortOf,
  firstConversation,
  lifetimeOf,
  lineOf,
  rationingOf,
} from "../../src/core/history.ts";
import { applySummaryEvent, NO_SUMMARIES, pinsIn } from "../../src/core/summary.ts";
import { activityOf, applyActivityEvent, NO_ACTIVITY, statusOf } from "./activity.ts";
import { sendCommand } from "./connection.ts";
import { inConversation, shownConversation } from "./conversations.ts";
import {
  answererOf,
  applyDeskEvent,
  type Chain,
  type ChainNode,
  type Change,
  canEdit,
  canSplitAfter,
  chainOf,
  costOf,
  type DeskItem,
  deskOf,
  EMPTY_DESK_VIEW,
  type Fate,
  fatesOf,
  nearestOf,
  type OfferedTool,
  ownPromptOf,
  tileShape,
  turnOf,
} from "./desk.ts";
import { EffortPicker } from "./effort-picker.tsx";
import { LifetimePicker } from "./lifetime-picker.tsx";
import { levelsOf } from "./model-choice.ts";
import { ModelPicker, useModelGroups } from "./model-picker.tsx";
import { PromptPicker } from "./prompt-picker.tsx";
import { useSession } from "./session.ts";
import { SummariesView } from "./summaries-view.tsx";
import {
  blockText,
  cacheChangeText,
  cacheText,
  chainHeading,
  costText,
  deskLine,
  EMPTY_PART_TEXT,
  editedText,
  editSizeText,
  fateText,
  markersText,
  moreText,
  nodeText,
  offeredText,
  offText,
  ownLifetimeText,
  ownPromptText,
  PIN_TEXT,
  pileText,
  RATIONED_BY_LABEL,
  RATIONING_LABEL,
  RATIONING_OFF_TEXT,
  RATIONING_ON_TEXT,
  STOCK_PART_NOTE,
  sizeText,
  tileText,
  toldText,
  UNPIN_TEXT,
  whoText,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * The desk: what the next request will hold, sorted into piles by kind, each
 * item a tile sized by how much text it holds. Below it, what will not be
 * sent, and why, and for the item that is chosen, the chain it belongs to,
 * with the buttons that throw it away or put it back.
 *
 * A change that would cost more than the items it names is not made at once.
 * It is held here, shown on the desk, and made only when the user confirms.
 * What is held is how the desk is looked at, like the item that is chosen: it
 * is not an event, because nothing has happened yet. So is an edit being
 * typed, and edits wait while the conversation is answering (ADR-0024).
 *
 * `lastUsage` is the provider's count for the newest request that was
 * answered, which is the nearest thing to a size in tokens there is.
 */
export function DeskView({ lastUsage }: { lastUsage: UsageReport | undefined }) {
  const { store, token, chosenConversation, chooseConversation } = useSession();
  const view = useFold(store, applyDeskEvent, EMPTY_DESK_VIEW);
  const activity = useFold(store, applyActivityEvent, NO_ACTIVITY);
  const conversation = shownConversation(view.history, chosenConversation);
  const desk = deskOf(view, conversation);
  // How long the provider keeps this conversation's start, which a change here holds from its next request (ADR-0031).
  const lifetime = lifetimeOf(view.history, conversation ?? firstConversation(view.history));
  // The items no summary may stand for (ADR-0032).
  const summaryState = useFold(store, applySummaryEvent, NO_SUMMARIES);
  const shownConversationId = conversation ?? firstConversation(view.history);
  const pins =
    shownConversationId === undefined
      ? new Set<EventId>()
      : pinsIn(summaryState, shownConversationId);
  // Whether this conversation's tool results are rationed, and by whom (ADR-0032).
  const rationing = rationingOf(view.history, conversation ?? firstConversation(view.history));
  // The effort it works at: the one chosen, as far as its model takes it, else high (ADR-0037).
  const groups = useModelGroups();
  const offer = answererOf(view, conversation);
  const levels = levelsOf(
    groups,
    offer === undefined ? undefined : { provider: offer.name, model: offer.model },
  );
  const level =
    "levels" in levels
      ? effortFor(effortOf(view.history, shownConversationId), levels.levels)
      : undefined;
  // The agent takes an edit only between turns, so the desk offers one only then.
  const answering =
    statusOf(activityOf(activity, inConversation(view.history, conversation))) !== "idle";
  const [open, setOpen] = useState<EventId>();
  const [held, setHeld] = useState<Change>();
  const [problem, setProblem] = useState<string>();
  /** The item whose text is open for editing. */
  const [editing, setEditing] = useState<EventId>();
  // Another conversation starts afresh: a change held, an edit open or a refusal in the one left behind would mean
  // nothing in it. The chosen item stays, so a split goes on showing the item it was made after.
  const [seenFor, setSeenFor] = useState(shownConversationId);
  if (seenFor !== shownConversationId) {
    setSeenFor(shownConversationId);
    setHeld(undefined);
    setEditing(undefined);
    setProblem(undefined);
  }

  if (desk === undefined || desk.items + desk.off.length === 0) {
    return <p className="empty pad">Nothing is on the desk yet. Send a prompt to start.</p>;
  }
  const chain = open === undefined ? undefined : chainOf(view, desk, open, conversation);
  // Worked out again on every draw, so what is shown follows the log while a change is held.
  const cost = held === undefined ? undefined : costOf(view, held, conversation);
  const fates = held === undefined || cost === undefined ? undefined : fatesOf(held, cost);
  // Choosing another item closes an editor that was open.
  const pick = (id: EventId | undefined): void => {
    setOpen(id);
    setEditing(undefined);
  };
  const choose = (id: EventId): void => pick(id === open ? undefined : id);

  /**
   * Starts a conversation that takes over this one up to the item, answered by
   * the provider chosen, and shows it. The page moves to it once its event
   * has arrived.
   */
  async function split(
    after: EventId,
    answerer: Answerer | undefined,
    prompt: string | undefined,
    cache: CacheLifetime | undefined,
    effort: Effort | undefined,
  ): Promise<void> {
    setHeld(undefined);
    const where = conversation === undefined ? {} : { conversation };
    const by = answerer ?? {};
    const told = prompt === undefined ? {} : { prompt };
    const kept = cache === undefined ? {} : { cache };
    const result = await sendCommand(token, {
      kind: "fork",
      after,
      ...where,
      ...by,
      ...told,
      ...kept,
      ...(effort === undefined ? {} : { effort }),
    });
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setProblem(undefined);
    chooseConversation(result.events[0]);
  }

  /** Sends a change to the agent, one command per item. The desk changes when the events arrive. */
  async function make(change: Change): Promise<void> {
    setHeld(undefined);
    const where = conversation === undefined ? {} : { conversation };
    for (const item of change.items) {
      const result = await sendCommand(
        token,
        change.kind === "edit"
          ? { kind: change.kind, item, text: change.text, ...where }
          : { kind: change.kind, item, ...where },
      );
      if (!result.ok) {
        setProblem(result.problem);
        return;
      }
    }
    setProblem(undefined);
    if (change.kind === "edit") setEditing(undefined);
  }

  /** Pins an item, or lets it go (ADR-0032). */
  async function pinIt(item: EventId, on: boolean): Promise<void> {
    const where = conversation === undefined ? {} : { conversation };
    const result = await sendCommand(token, { kind: on ? "pin" : "unpin", item, ...where });
    setProblem(result.ok ? undefined : result.problem);
  }

  /** Switches this conversation's rationing on or off, by the model chosen or its own (ADR-0032). */
  async function ration(on: boolean, by?: Answerer): Promise<void> {
    const where = conversation === undefined ? {} : { conversation };
    const result = await sendCommand(token, { kind: "set_rationing", on, ...where, ...by });
    setProblem(result.ok ? undefined : result.problem);
  }

  /** Asks the provider to keep this conversation's start for another lifetime, from its next request. */
  async function keep(chosen: CacheLifetime | undefined): Promise<void> {
    if (chosen === undefined || chosen === lifetime) return;
    const where = conversation === undefined ? {} : { conversation };
    const result = await sendCommand(token, { kind: "set_cache", lifetime: chosen, ...where });
    setProblem(result.ok ? undefined : result.problem);
  }

  /** Asks for another effort from this conversation's next request (ADR-0037). */
  async function work(chosen: Effort): Promise<void> {
    if (chosen === level) return;
    const where = conversation === undefined ? {} : { conversation };
    const result = await sendCommand(token, { kind: "set_effort", effort: chosen, ...where });
    setProblem(result.ok ? undefined : result.problem);
  }

  /** Makes a change at once when it costs nothing else, and holds it for a yes when it does. */
  function ask(change: Change): void {
    if (costOf(view, change, conversation).lost.length === 0) void make(change);
    else setHeld(change);
  }

  return (
    <>
      {problem !== undefined && <p className="problem pad">{problem}</p>}
      {held !== undefined && cost !== undefined && (
        <div className="warn">
          <p>
            {costText(held, cost)}
            {cost.cache === undefined ? "" : cacheChangeText(cost.cache)}
          </p>
          <span className="row">
            <button type="button" onClick={() => void make(held)}>
              {CONFIRM[held.kind]}
            </button>
            <button type="button" onClick={() => setHeld(undefined)}>
              Cancel
            </button>
          </span>
        </div>
      )}
      <div className="desk">
        {/* Sent first, before the tools and the conversation. */}
        {desk.told.length > 0 && <ToldPile parts={desk.told} />}
        {desk.piles.map((pile) => {
          const { title, total } = pileText(pile);
          return (
            <section className="pile" key={pile.kind} aria-label={title}>
              <p className="pilehead">
                <span>{title}</span>
                <span>{total}</span>
              </p>
              <div className="tiles">
                {pile.items.map((item) => (
                  <Tile
                    key={item.id}
                    item={item}
                    open={item.id === open}
                    fate={fates?.get(item.id)}
                    onOpen={() => choose(item.id)}
                  />
                ))}
              </div>
            </section>
          );
        })}
        {desk.offered.length > 0 && <OfferedPile tools={desk.offered} />}
      </div>
      <p className="note pad">{deskLine(desk, lastUsage)}</p>
      {desk.cache !== undefined && <p className="note pad">{cacheText(desk.cache)}</p>}
      <SummariesView
        // A run of turns chosen, a draft or an edit belongs to the conversation shown, and starts afresh in another.
        key={shownConversationId}
        line={lineOf(view.history, conversation ?? firstConversation(view.history))}
        conversation={conversation ?? firstConversation(view.history)}
        answering={answering}
      />
      {desk.markers !== undefined && (
        <p className="note pad">{markersText(desk.markers.after, desk.markers.lifetime)}</p>
      )}
      <div className="pad starts">
        <LifetimePicker value={lifetime} onChange={(chosen) => void keep(chosen)} />
        <EffortPicker levels={levels} value={level} onChange={(chosen) => void work(chosen)} />
        <label className="row rationing">
          {RATIONING_LABEL}
          <select
            value={rationing?.on === true ? "on" : "off"}
            onChange={(event) => void ration(event.target.value === "on")}
          >
            <option value="off">{RATIONING_OFF_TEXT}</option>
            <option value="on">{RATIONING_ON_TEXT}</option>
          </select>
        </label>
        {rationing?.on === true && (
          <ModelPicker
            label={RATIONED_BY_LABEL}
            value={{ provider: rationing.provider, model: rationing.model }}
            onChange={(by) => void ration(true, by)}
          />
        )}
      </div>
      {desk.off.length > 0 && (
        <ul className="off">
          <li className="caption">Off the desk</li>
          {desk.off.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={classOf("chip", fates?.get(item.id))}
                aria-pressed={item.id === open}
                onClick={() => choose(item.id)}
              >
                {item.id} · {whoText(item)}
                {editedText(item)} · {offText(item.reason)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {chain !== undefined && (
        <ChainView
          chain={chain}
          fates={fates}
          onChoose={pick}
          editor={
            editing === chain.item.id ? (
              <Editor
                key={chain.item.id}
                start={chain.item.version?.text ?? blockText(chain.item.block)}
                answering={answering}
                onSave={(text) => ask({ kind: "edit", items: [chain.item.id], text })}
                onCancel={() => setEditing(undefined)}
              />
            ) : undefined
          }
        >
          <Actions
            // A choice of provider belongs to the conversation shown, and starts afresh in another.
            key={conversation}
            chain={chain}
            turn={turnOf(view, chain.item.id, conversation)}
            ask={ask}
            answering={answering}
            onEdit={() => setEditing(chain.item.id)}
            answerer={answererOf(view, conversation)}
            ownPrompt={ownPromptOf(view, conversation)}
            ownLifetime={lifetime}
            ownEffort={effortOf(view.history, shownConversationId)}
            split={(answerer, prompt, cache, effort) =>
              void split(chain.item.id, answerer, prompt, cache, effort)
            }
            pinned={pins.has(chain.item.id)}
            pin={(on) => void pinIt(chain.item.id, on)}
          />
        </ChainView>
      )}
    </>
  );
}

/** What the button in the bar that asks first says, for each kind of change. */
const CONFIRM: Record<Change["kind"], string> = {
  remove: "Throw away",
  restore: "Put back",
  edit: "Save edit",
  revert: "Put back the original",
};

/**
 * The chosen item's text, open for a new one. An edit that changes nothing
 * just closes, and one that would leave no text is not sent. Saving waits
 * while the conversation is answering; what was typed stays.
 */
function Editor(props: {
  start: string;
  answering: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const { start, answering } = props;
  const [text, setText] = useState(start);
  const [empty, setEmpty] = useState(false);
  const save = (): void => {
    if (text.trim() === "") setEmpty(true);
    else if (text === start) props.onCancel();
    else props.onSave(text);
  };
  return (
    <div className="editor">
      <textarea
        aria-label="The item's new text"
        value={text}
        rows={Math.min(12, Math.max(3, text.split("\n").length + 1))}
        onChange={(event) => {
          setText(event.target.value);
          setEmpty(false);
        }}
      />
      <span className="row">
        {!answering && (
          <button type="button" onClick={save}>
            Save edit
          </button>
        )}
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
        <span className="more">{editSizeText(text.length, start.length)}</span>
      </span>
      {empty && <p className="more">An edit cannot leave the text empty.</p>}
      {answering && <p className="more">Saving waits until the reply has ended.</p>}
    </div>
  );
}

/** A class name, with the fate of an item added when a change that is held gives it one. */
function classOf(base: string, fate: Fate | undefined): string {
  return fate === undefined ? base : `${base} ${fate}`;
}

/**
 * The conversation's system prompt, part by part (ADR-0030): the prompt it
 * started with and the project's `AGENTS.md`. It was fixed when the
 * conversation started, so it cannot be thrown away here; each part is shown
 * by its name, its size and the start of its text, its file on hover.
 */
function ToldPile({ parts }: { parts: readonly SystemPart[] }) {
  const { title, total } = toldText(parts);
  return (
    <section className="pile" aria-label={title}>
      <p className="pilehead">
        <span>{title}</span>
        <span>{total}</span>
      </p>
      <div className="tiles">
        {parts.map((part) => {
          const { basis, lines, fills } = tileShape(part.text.length);
          return (
            <div
              className="tile offered"
              key={`${part.kind} ${part.name}`}
              title={part.file ?? STOCK_PART_NOTE}
              style={{ flexBasis: `${basis}px`, flexGrow: fills ? 1 : 0 }}
            >
              <p className="tilehead">
                <span>{part.name}</span>
                <span>{sizeText(part.text.length)}</span>
              </p>
              <p className="tilebody" style={{ WebkitLineClamp: lines }}>
                {part.text.trim() === "" ? <em>{EMPTY_PART_TEXT}</em> : part.text}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * The tools the next request offers. They are not items of the history, so
 * they cannot be chosen or thrown away; each is shown by its name, its size
 * and the start of its description.
 */
function OfferedPile({ tools }: { tools: readonly OfferedTool[] }) {
  const { title, total } = offeredText(tools);
  return (
    <section className="pile" aria-label={title}>
      <p className="pilehead">
        <span>{title}</span>
        <span>{total}</span>
      </p>
      <div className="tiles">
        {tools.map((tool) => {
          const { basis, lines, fills } = tileShape(tool.characters);
          return (
            // The shape is a length and a count, not a colour, so it is set here and not in the stylesheet.
            <div
              className="tile offered"
              key={tool.name}
              style={{ flexBasis: `${basis}px`, flexGrow: fills ? 1 : 0 }}
            >
              <p className="tilehead">
                <span>{tool.name}</span>
                <span>{sizeText(tool.characters)}</span>
              </p>
              <p className="tilebody" style={{ WebkitLineClamp: lines }}>
                {tool.description}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** One item on the desk. Its size on screen follows the size of its text. */
function Tile(props: {
  item: DeskItem;
  open: boolean;
  fate: Fate | undefined;
  onOpen: () => void;
}) {
  const { item, open, fate } = props;
  const { basis, lines, fills } = tileShape(item.characters);
  const edited = item.version === undefined ? "" : " edited";
  return (
    // The shape is a length and a count, not a colour, so it is set here and not in the stylesheet.
    <div
      className={classOf(`tile ${item.role}${open ? " open" : ""}${edited}`, fate)}
      style={{ flexBasis: `${basis}px`, flexGrow: fills ? 1 : 0 }}
    >
      <p className="tilehead">
        <span>
          {item.id}
          {editedText(item)}
        </span>
        <span>{sizeText(item.characters)}</span>
      </p>
      <button
        type="button"
        className="tilebody"
        aria-pressed={open}
        style={{ WebkitLineClamp: lines }}
        onClick={props.onOpen}
      >
        {/* What the next request sends: the edited version when there is one. */}
        {(item.version?.text ?? tileText(item.block)).trim()}
      </button>
      {fate !== undefined && <p className="fate">{fateText(fate)}</p>}
    </div>
  );
}

/**
 * What can be done to the chosen item: edit its text or put its original
 * back, throw it away when it is on the desk, put it back when the user threw
 * it away, and throw away the whole turn it belongs to. An item a rule left
 * off has no button of its own. While the conversation is answering, a note
 * stands where the edit buttons were.
 */
function Actions(props: {
  chain: Chain;
  turn: readonly EventId[];
  ask: (change: Change) => void;
  answering: boolean;
  onEdit: () => void;
  /** Who answers the conversation shown: what a split is answered by unless another is chosen. */
  answerer: ProviderOffer | undefined;
  /** The prompt the conversation shown started with: what a split keeps unless another is chosen. */
  ownPrompt: string | undefined;
  /** How long the conversation shown keeps its start: what a split keeps unless another is chosen. */
  ownLifetime: CacheLifetime;
  /** The effort the conversation shown was given: what a split keeps, as far as its model takes it (ADR-0037). */
  ownEffort: Effort | undefined;
  /** Whether the item is pinned, so no summary may stand for it (ADR-0032), and how to pin it or let it go. */
  pinned: boolean;
  pin: (on: boolean) => void;
  split: (
    answerer: Answerer | undefined,
    prompt: string | undefined,
    cache: CacheLifetime | undefined,
    effort: Effort | undefined,
  ) => void;
}) {
  const { chain, turn, ask, answering, onEdit, answerer, ownPrompt, ownLifetime, split } = props;
  const { pinned, pin, ownEffort } = props;
  const [prompt, setPrompt] = useState<string>();
  const [cache, setCache] = useState<CacheLifetime>();
  const [effort, setEffort] = useState<Effort>();
  const groups = useModelGroups();
  const { id, off, version } = chain.item;
  // What the conversation shown is answered by, until another model is chosen.
  const [by, setBy] = useState<Answerer | undefined>(
    answerer === undefined ? undefined : { provider: answerer.name, model: answerer.model },
  );
  // A split keeps its origin's effort unless one is chosen, as far as the model it is answered by takes it.
  const levels = levelsOf(groups, by);
  const level = "levels" in levels ? effortFor(effort ?? ownEffort, levels.levels) : undefined;
  return (
    <>
      {canEdit(chain.item) && !answering && (
        <button type="button" onClick={onEdit}>
          Edit
        </button>
      )}
      {version !== undefined && !answering && (
        <button type="button" onClick={() => ask({ kind: "revert", items: [id] })}>
          Put back the original
        </button>
      )}
      {off === undefined && (
        <button type="button" onClick={() => ask({ kind: "remove", items: [id] })}>
          Throw away
        </button>
      )}
      {off === "removed" && (
        <button type="button" onClick={() => ask({ kind: "restore", items: [id] })}>
          Put back
        </button>
      )}
      {/* With one item left in the turn, the button above already says it. */}
      {turn.length > 1 && (
        <button type="button" onClick={() => ask({ kind: "remove", items: turn })}>
          Throw away this turn
        </button>
      )}
      <button type="button" onClick={() => pin(!pinned)}>
        {pinned ? UNPIN_TEXT : PIN_TEXT}
      </button>
      {canSplitAfter(chain.item) && (
        <button
          type="button"
          onClick={() => split(by, prompt, cache, effort === undefined ? undefined : level)}
        >
          Split after this
        </button>
      )}
      {canSplitAfter(chain.item) && (
        <PromptPicker value={prompt} onChange={setPrompt} unnamed={ownPromptText(ownPrompt)} />
      )}
      {canSplitAfter(chain.item) && <ModelPicker label="answered by" value={by} onChange={setBy} />}
      {canSplitAfter(chain.item) && (
        <LifetimePicker value={cache} onChange={setCache} unnamed={ownLifetimeText(ownLifetime)} />
      )}
      {canSplitAfter(chain.item) && (
        <EffortPicker levels={levels} value={level} onChange={setEffort} />
      )}
      {(canEdit(chain.item) || version !== undefined) && answering && (
        <span className="more">edits wait until the reply has ended</span>
      )}
    </>
  );
}

/** How many items a chain shows on each side of the chosen one. */
const NEAREST = 6;

/**
 * Where the chosen item sits: what was on the desk when it was written, the
 * item, and what was written with it on the desk. Every node chooses its own
 * item, so the chain can be walked. `children` are the buttons that act on
 * the item, and its text is below: the text sent, open in `editor` while it
 * is being edited, and the original under it when an edit stands.
 */
function ChainView(props: {
  chain: Chain;
  fates: ReadonlyMap<EventId, Fate> | undefined;
  onChoose: (id: EventId) => void;
  editor: ReactNode | undefined;
  children: ReactNode;
}) {
  const { chain, fates, onChoose } = props;
  const { before, earlier, after, later } = nearestOf(chain, NEAREST);
  const classFor = (held: ChainNode, base: string): string =>
    classOf(held.off === undefined ? base : `${base} gone`, fates?.get(held.id));
  const node = (held: ChainNode) => (
    <button
      type="button"
      key={held.id}
      className={classFor(held, "node")}
      onClick={() => onChoose(held.id)}
    >
      {nodeText(held)}
    </button>
  );

  return (
    <div className="detail">
      <h2>{chainHeading(chain.item)}</h2>
      <dl className="chain">
        <dt>written with</dt>
        <dd>
          {earlier > 0 && <span className="more">{moreText(earlier, "earlier")}</span>}
          {before.map(node)}
          {chain.before.length === 0 && (
            <span className="more">nothing: it opened the conversation</span>
          )}
        </dd>
        <dt>this item</dt>
        <dd>
          <span className={classFor(chain.item, "node chosen")}>{nodeText(chain.item)}</span>
          {props.children}
        </dd>
        <dt>written with it</dt>
        <dd>
          {after.map(node)}
          {later > 0 && <span className="more">{moreText(later, "later")}</span>}
          {chain.after.length === 0 && <span className="more">nothing yet</span>}
        </dd>
      </dl>
      {/* Text is always given to React as text, never as markup, so nothing in an item can run. */}
      {props.editor ?? (
        <pre className="wire">{chain.item.version?.text ?? blockText(chain.item.block)}</pre>
      )}
      {chain.item.version !== undefined && (
        <>
          <p className="more">The original, before the edit:</p>
          <pre className="wire original">{blockText(chain.item.block)}</pre>
        </>
      )}
    </div>
  );
}
