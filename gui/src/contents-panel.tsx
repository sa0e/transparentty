import { Fragment, type ReactNode, useContext, useState } from "react";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import {
  arrivingOf,
  type ContentsPart,
  filterOf,
  firstPartOf,
  foldedOf,
  type Group,
  groupsOf,
  groupsTextOf,
  kindCounts,
  MESSAGE_KINDS,
  type MessageEntry,
  newestRequestOf,
  offOf,
  partFigures,
  type ToolsText,
  timeOf,
  toolsTextOf,
} from "./contents.ts";
import { Meter, useContextFolds } from "./context-bar.tsx";
import { rowsOf, shownConversation } from "./conversations.ts";
import type { Desk } from "./desk.ts";
import { agentContextOf, type Fill, type Part } from "./fill.ts";
import { CopyButton } from "./markdown-view.tsx";
import { useSession } from "./session.ts";
import { ShowPanelContext } from "./show-panel.ts";
import {
  ARRIVING_NOTE_TEXT,
  ARRIVING_TAIL_CHARS,
  agentIdText,
  agentNameText,
  arrivingTailText,
  CONTENTS_FOOT_TEXT,
  CONTENTS_HEAD_NOTE,
  CONTENTS_LABEL,
  CONTENTS_NO_AGENT_TEXT,
  CONTENTS_NO_DESK_TEXT,
  COPY_ALL_TEXT,
  charactersText,
  EMPTY_ENTRY_TEXT,
  entryLabelText,
  entryMarkText,
  FOLD_TEXT,
  FREE_TEXT,
  groupHeadingText,
  KEPT_TEXT,
  kindChipText,
  NONE_SENT_TEXT,
  NOTHING_ARRIVED_TEXT,
  NOTHING_ARRIVING_TEXT,
  NOTHING_OF_KIND_TEXT,
  numberText,
  OFF_NOTE_TEXT,
  OPEN_INSPECTOR_TEXT,
  offText,
  partLabelText,
  partTitleText,
  rateLineText,
  readerFiguresText,
  refusedPartNote,
  roomText,
  STOCK_PART_NOTE,
  showAllText,
  TOOLS_MODEL_TEXT,
  tailOf,
  toolsFromText,
  WITHHELD_TEXT,
  windowLineText,
} from "./text.ts";

/**
 * The Context panel (ADR-0053): what the chosen agent's next request will
 * hold, part by part, each part's text whole. The bar and the list are the
 * Monitor's, so a click on a piece of its bar opens the text it stands for
 * here. Read-only: throwing away, editing and splitting stay in Context-old.
 */
export function ContentsPanel() {
  const { store, chosenConversation, chosenPart, choosePart } = useSession();
  const showPanel = useContext(ShowPanelContext);
  const folds = useContextFolds(store);
  const { history } = folds.view;
  const shown = shownConversation(history, chosenConversation);
  const row = rowsOf(history).find(({ id }) => id === shown);
  if (shown === undefined || row === undefined) {
    return (
      <section className="panel" aria-label={CONTENTS_LABEL}>
        <p className="empty pad">{CONTENTS_NO_AGENT_TEXT}</p>
      </section>
    );
  }
  const { model, desk, fill, rate } = agentContextOf(folds, shown);
  const head = (
    <header className="head">
      <span className="clip">
        <strong>{agentNameText(row)}</strong>
        <span className="note">
          {` ${agentIdText(row.id)}${model === undefined ? "" : ` · ${model}`} · ${CONTENTS_HEAD_NOTE}`}
        </span>
      </span>
    </header>
  );
  if (desk === undefined || fill === undefined) {
    return (
      <section className="panel" aria-label={CONTENTS_LABEL}>
        {head}
        <p className="empty pad">{CONTENTS_NO_DESK_TEXT}</p>
      </section>
    );
  }
  const part = chosenPart ?? firstPartOf(fill);
  // A part chosen here stays with the agent chosen, wherever it was chosen.
  const choose = (next: ContentsPart): void => choosePart(next);

  return (
    <section className="panel contents" aria-label={CONTENTS_LABEL}>
      {head}
      <div className="contentsbar">
        {fill.window !== undefined && <Meter fill={fill} window={fill.window} onChoose={choose} />}
        <p className="note figure">
          {windowLineText(fill)} · {rateLineText(rate)}
        </p>
      </div>
      <div className="contentsbody">
        <PartList fill={fill} chosen={part} onChoose={choose} />
        <div className="reader">
          {/* A new key gives the reader a fresh state, so nothing of another part stays open. */}
          <Reader
            key={part}
            part={part}
            desk={desk}
            fill={fill}
            tools={toolsTextOf(desk.offered, newestRequestOf(folds, shown))}
            events={store.events()}
            onChoose={choose}
          />
          <p className="note foot">
            {CONTENTS_FOOT_TEXT}{" "}
            <button type="button" className="linkbutton" onClick={() => showPanel("inspector")}>
              {OPEN_INSPECTOR_TEXT}
            </button>
          </p>
        </div>
      </div>
    </section>
  );
}

/** The parts as a list: the bar's rows, Messages with its kinds under it, then what is not sent and the room. */
function PartList(props: {
  fill: Fill;
  chosen: ContentsPart;
  onChoose: (part: ContentsPart) => void;
}) {
  const { fill, chosen, onChoose } = props;
  const item = (
    part: Part<ContentsPart>,
    inner = false,
    label = partLabelText(part),
    approx = true,
  ) => (
    <li key={part.kind} className={inner ? "inner" : undefined}>
      <button
        type="button"
        className={`navrow kind-${part.kind}`}
        aria-pressed={part.kind === chosen}
        onClick={() => onChoose(part.kind)}
      >
        <span className="swatch" />
        <span className="name">{label}</span>
        <span className="figure">
          {approx ? "~" : ""}
          {numberText(part.tokens)}
        </span>
      </button>
    </li>
  );
  const { kept, free } = fill;
  const room = (kind: "kept" | "free", tokens: number) => ({
    kind,
    count: 1,
    characters: 0,
    tokens,
  });
  return (
    <nav className="partlist" aria-label={CONTENTS_LABEL}>
      <ul>
        {fill.parts.map((part) =>
          part.kind === "messages" ? (
            <Fragment key={part.kind}>
              {item(part)}
              {fill.messages.map((kind) => item(kind, true))}
            </Fragment>
          ) : (
            item(part)
          ),
        )}
        {fill.off.count > 0 && item(fill.off)}
      </ul>
      {kept !== undefined && free !== undefined && (
        <ul className="rooms">
          {item(room("kept", kept), false, KEPT_TEXT, false)}
          {item(room("free", free), false, FREE_TEXT, false)}
        </ul>
      )}
    </nav>
  );
}

/** The chosen part's text: a view for each kind of part. */
function Reader(props: {
  part: ContentsPart;
  desk: Desk;
  fill: Fill;
  tools: ToolsText;
  events: readonly AgentEvent[];
  onChoose: (part: ContentsPart) => void;
}) {
  const { part, desk, fill, tools, events, onChoose } = props;
  const head = (actions?: ReactNode) => (
    <ReaderHead part={part} figures={partFigures(fill, part)} window={fill.window}>
      {actions}
    </ReaderHead>
  );
  switch (part) {
    case "prompt":
    case "agents_md":
    case "memory": {
      const parts = desk.told.filter(({ kind }) => kind === part);
      const refused = desk.refused.filter((refusal) => refusal.part === part);
      return (
        <>
          {head()}
          {parts.length === 0 && refused.length === 0 && <p className="note">{NONE_SENT_TEXT}</p>}
          {refused.map((refusal) => (
            // A conversation's start reads each file once, so a file names its refusal.
            <p key={refusal.file} className="note">
              {refusedPartNote(refusal)}
              <br />
              {refusal.file}
            </p>
          ))}
          {parts.map(({ kind, name, file, text }) => (
            // A part with no file is a prompt the program ships, read from the program (ADR-0060).
            <TextCard
              key={`${kind} ${name}`}
              title={name}
              path={file ?? STOCK_PART_NOTE}
              text={text}
              characters={text.length}
            />
          ))}
        </>
      );
    }
    case "tools":
      return <ToolsReader tools={tools} head={head} />;
    case "arriving": {
      const entries = arrivingOf(desk);
      return (
        <>
          {head()}
          <p className="note">
            {entries.length === 0 ? NOTHING_ARRIVING_TEXT : ARRIVING_NOTE_TEXT}
          </p>
          {entries.map((entry) => (
            <EntryCard key={entry.id} entry={entry} arriving />
          ))}
        </>
      );
    }
    case "off":
      return (
        <>
          {head()}
          <p className="note">{OFF_NOTE_TEXT}</p>
          {offOf(desk).map((entry) => (
            <EntryCard key={entry.id} entry={entry} reason={offText(entry.reason)} />
          ))}
        </>
      );
    case "kept":
    case "free": {
      const tokens = (part === "kept" ? fill.kept : fill.free) ?? 0;
      return (
        <>
          {head()}
          {fill.window !== undefined && <p>{roomText(part, tokens, fill.window)}</p>}
        </>
      );
    }
    default:
      return (
        <MessagesReader
          desk={desk}
          filter={filterOf(part) ?? "all"}
          events={events}
          head={head}
          onChoose={onChoose}
        />
      );
  }
}

/** A part's heading, in its colour, with its size and its own buttons. */
function ReaderHead(props: {
  part: ContentsPart;
  figures: Part<string> | undefined;
  window: number | undefined;
  children?: ReactNode;
}) {
  const { part, figures, window, children } = props;
  return (
    <div className={`readerhead kind-${part}`}>
      <h2>{partTitleText(part)}</h2>
      {figures !== undefined && part !== "kept" && part !== "free" && (
        <span className="note figure">{readerFiguresText(figures, window)}</span>
      )}
      {children !== undefined && <span className="row">{children}</span>}
    </div>
  );
}

/**
 * A text as the context holds it: its name, where it is from, its size, and
 * its lines, each numbered. A part of the system prompt, or a tool.
 */
function TextCard(props: { title: string; path?: string; text: string; characters: number }) {
  const { title, path, text, characters } = props;
  return (
    <article className="textcard">
      <header>
        <strong>{title}</strong>
        <span className="note clip">{path ?? ""}</span>
        <span className="note figure">{charactersText(characters)}</span>
        <CopyButton text={text} className="small" />
      </header>
      {/* Text is always given to React as text, never as markup, so nothing in it can run. */}
      <pre className="numbered">
        {text.split("\n").map((line, index) => (
          // A line has nothing but its place to tell it apart, and lines never move.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above.
          <span key={index} className="line">
            {line}
            {"\n"}
          </span>
        ))}
      </pre>
    </article>
  );
}

/** The tools as the provider is sent them, each a text of its own, with where they were read. */
function ToolsReader(props: { tools: ToolsText; head: (actions?: ReactNode) => ReactNode }) {
  const { tools, head } = props;
  const all = tools.tools.map(({ text }) => text).join("\n\n");
  return (
    <>
      {head(<CopyButton text={all} label={COPY_ALL_TEXT} className="small" />)}
      <p className="note">{toolsFromText(tools.from)}</p>
      <p className="note">{TOOLS_MODEL_TEXT}</p>
      {tools.tools.map(({ name, text, characters }) => (
        <TextCard key={name} title={name} text={text} characters={characters} />
      ))}
    </>
  );
}

/** The messages in the order sent, under their turns, narrowed by a chip to one kind or not. */
function MessagesReader(props: {
  desk: Desk;
  filter: NonNullable<ReturnType<typeof filterOf>>;
  events: readonly AgentEvent[];
  head: (actions?: ReactNode) => ReactNode;
  onChoose: (part: ContentsPart) => void;
}) {
  const { desk, filter, events, head, onChoose } = props;
  const counts = kindCounts(desk);
  const groups = groupsOf(desk, filter);
  const headingOf = (group: Group): string =>
    groupHeadingText(
      group.heading,
      group.heading.kind === "turn" ? timeOf(events, group.heading.prompt) : undefined,
    );
  return (
    <>
      {head(
        <CopyButton
          text={groupsTextOf(groups, headingOf)}
          label={COPY_ALL_TEXT}
          className="small"
        />,
      )}
      <div className="kindchips">
        <button
          type="button"
          className="kindchip"
          aria-pressed={filter === "all"}
          onClick={() => onChoose("messages")}
        >
          {kindChipText("all", desk.sent.length)}
        </button>
        {MESSAGE_KINDS.flatMap((kind) => {
          const count = counts.get(kind);
          return count === undefined
            ? []
            : [
                <button
                  type="button"
                  key={kind}
                  className={`kindchip kind-${kind}`}
                  aria-pressed={filter === kind}
                  onClick={() => onChoose(kind)}
                >
                  <span className="swatch" />
                  {kindChipText(kind, count)}
                </button>,
              ];
        })}
      </div>
      {groups.length === 0 && <p className="note">{NOTHING_OF_KIND_TEXT}</p>}
      {groups.map((group) => (
        <Fragment key={keyOf(group)}>
          <p className="turnline">{headingOf(group)}</p>
          {group.entries.map((entry) => (
            <EntryCard key={entry.id} entry={entry} />
          ))}
        </Fragment>
      ))}
    </>
  );
}

function keyOf(group: Group): string {
  const { heading } = group;
  if (heading.kind === "turn") return `turn ${heading.prompt}`;
  return `${heading.kind} ${group.entries[0]?.id ?? 0}`;
}

/**
 * One entry, with a rule in its kind's colour: what it is, its marks, its
 * size, and its text as sent. A long text is folded to its first lines; a
 * reply still arriving shows only its end, as the Inspector does.
 */
function EntryCard(props: { entry: MessageEntry; reason?: string; arriving?: boolean }) {
  const { entry, reason, arriving = false } = props;
  const [whole, setWhole] = useState(false);
  const folded = foldedOf(entry.text);
  const tail = arriving ? tailOf(entry.text, ARRIVING_TAIL_CHARS) : undefined;
  const text = tail?.text ?? (whole || !folded.cut ? entry.text : folded.text);
  return (
    <article className={`entry kind-${entry.kind}`}>
      <header>
        <span className="entrylabel">{entryLabelText(entry)}</span>
        <span className="note figure">#{entry.id}</span>
        {entry.marks.map((mark) => (
          <span key={mark.kind} className="tag">
            {entryMarkText(mark)}
          </span>
        ))}
        {reason !== undefined && <span className="tag">{reason}</span>}
        <span className="spacer" />
        <span className="note figure">{charactersText(entry.text.length)}</span>
        <CopyButton text={entry.text} className="small" />
      </header>
      {tail !== undefined && tail.omitted > 0 && (
        <p className="note entrynote">{arrivingTailText(tail.text.length, entry.text.length)}</p>
      )}
      {/* Text is always given to React as text, never as markup, so nothing in an item can run. */}
      {entry.text === "" ? (
        <p className="note entrynote">
          {arriving
            ? NOTHING_ARRIVED_TEXT
            : entry.shape === "reasoning"
              ? WITHHELD_TEXT
              : EMPTY_ENTRY_TEXT}
        </p>
      ) : (
        <pre className="entrytext">{text}</pre>
      )}
      {!arriving && folded.cut && (
        <button type="button" className="linkbutton" onClick={() => setWhole(!whole)}>
          {whole ? FOLD_TEXT : showAllText(folded.lines, entry.text.length)}
        </button>
      )}
    </article>
  );
}
