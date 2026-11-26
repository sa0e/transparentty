import {
  createContext,
  Fragment,
  type Ref,
  useCallback,
  useContext,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ErrorDescription, EventId, UsageReport } from "../../src/core/agent-event.ts";
import { applyHistoryEvent, EMPTY_HISTORY, lineOf } from "../../src/core/history.ts";
import type { PlanItem, PlanState } from "../../src/core/plan.ts";
import type { AssistantBlock } from "../../src/core/reply.ts";
import type { Argument } from "../../src/core/rules.ts";
import { type ReplyTags, replyEndOf } from "../../src/core/session-title.ts";
import {
  type ActivityStatus,
  activityOf,
  applyActivityEvent,
  NO_ACTIVITY,
  statusOf,
} from "./activity.ts";
import { agentStatusOf, applySideCallsEvent, NO_SIDE_CALLS } from "./agent-status.ts";
import { AskBox } from "./ask-box.tsx";
import { waitingAskIn } from "./asks.ts";
import { type CallRow, callRowsOf } from "./call-feed.ts";
import {
  applyCallsEvent,
  type CallsView,
  type CallView,
  foldedLines,
  NO_CALLS,
  whatOf,
} from "./calls.ts";
import { ChatStart } from "./chat-start.tsx";
import {
  applyAgentEvent,
  blocksOf,
  EMPTY_CONVERSATION,
  type Outcome,
  type ReliefNote,
  type Round,
  roundsOf,
  suggestionOf,
  type ToolState,
  type Turn,
  toolStatesOf,
  turnsIn,
} from "./conversation.ts";
import {
  answererNotSetUp,
  applyNoProviderEvent,
  applyProvidersEvent,
  firstPromptsOf,
  inConversation,
  NO_PROVIDERS,
  namingOf,
  shownConversation,
} from "./conversations.ts";
import { DiffView } from "./diff-view.tsx";
import { useFollow } from "./follow.ts";
import { applyLinkEvent, NO_LINKS_NOT_OPENED } from "./links.ts";
import { LinksNotOpenedContext, ModelText } from "./model-text.tsx";
import { applySessionNameEvent, keepScroll, resumeOf } from "./places.ts";
import { finished, type PlanCall, plansOf, stripPlan } from "./plan.ts";
import { PromptBox } from "./prompt-box.tsx";
import { waitingQuestionsIn } from "./questions.ts";
import { AnswersList, QuestionsBox } from "./questions-box.tsx";
import { useSession } from "./session.ts";
import { applySessionFolderEvent, NO_FOLDER } from "./session-folder.ts";
import { ShowPanelContext } from "./show-panel.ts";
import { SubagentLine, SubagentsContext } from "./subagent-view.tsx";
import { NO_SUBAGENTS, subagentsOf } from "./subagents.ts";
import {
  ALL_CLOSED_HEADING,
  ANSWER_BELOW_TEXT,
  agentNameText,
  askedText,
  bossLabelText,
  CHAT_START_HEADING,
  CHAT_START_TEXT,
  changeText,
  decisionText,
  firstLine,
  harnessSentText,
  NO_CONVERSATION_TEXT,
  NO_PROVIDER_TEXT,
  NO_REASONING_TEXT,
  notSetUpText,
  OPEN_BOSS_TEXT,
  PLAN_MARKS,
  PLAN_SAME_TEXT,
  planChangeText,
  planCountText,
  planHeadText,
  questionsWhatText,
  reasoningLabel,
  reliefFactsText,
  reliefNoteText,
  resultText,
  retryText,
  SHOW_CONVERSATIONS_TEXT,
  START_ONE_TEXT,
  SUGGESTED_TEXT,
  subagentOfText,
  takenOverText,
  toolStateText,
  USE_SUGGESTION_TEXT,
  USE_SUGGESTION_TITLE,
  WAITING_TEXT,
  WINDOW_REACHED_TEXT,
  WINDOW_REFUSED_TEXT,
  WRITING_TEXT,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/** Puts a suggested next prompt in the prompt box, for a round's Use (ADR-0055). */
const TakeSuggestionContext = createContext<(text: string) => void>(() => {});

/**
 * The conversation the reader chose, drawn from the event log and nothing
 * else, and the box that adds to it.
 */
export function ConversationPanel() {
  const { store, token, chosenConversation, chosenCall, chooseConversation, places } = useSession();
  const showPanel = useContext(ShowPanelContext);
  const conversation = useFold(store, applyAgentEvent, EMPTY_CONVERSATION);
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY);
  const activity = useFold(store, applyActivityEvent, NO_ACTIVITY);
  const providers = useFold(store, applyProvidersEvent, NO_PROVIDERS);
  const none = useFold(store, applyNoProviderEvent, false);
  // A chat's first prompt starts its agent, from a box of its own here (ADR-0054).
  const { chat } = useFold(store, applySessionFolderEvent, NO_FOLDER);
  const shown = shownConversation(history, chosenConversation);
  const line = lineOf(history, shown);
  const turns = turnsIn(conversation, line, shown);
  // The newest suggestion, and how a round's Use puts one in the prompt box, whose text is its own (ADR-0055).
  const suggestion = suggestionOf(turns);
  const fill = useRef<(text: string) => void>(null);
  const takeSuggestion = useCallback((text: string) => fill.current?.(text), []);
  // The plan the agent keeps, for the strip above its prompt box and its cards (ADR-0043).
  const plans = plansOf(line);
  const plan = shown === undefined ? undefined : stripPlan(plans);
  // What became of each call, read from core's own history, where the runs and their results are.
  const tools = toolStatesOf(history);
  // And what the page knows of each call beside: the ask it waits on, its change, its output so far.
  const calls = useFold(store, applyCallsEvent, NO_CALLS);
  const from = shown === undefined ? undefined : history.conversations.get(shown);
  // Where what was said in this conversation begins: after the last turn it took over.
  const ownFrom = turns.findIndex(({ takenOver }) => !takenOver);
  const splitAt = from === undefined ? -1 : ownFrom === -1 ? turns.length : ownFrom;
  // Its own calls only, so a reply arriving in another conversation does not turn Send into Stop.
  const here = statusOf(activityOf(activity, inConversation(history, shown)));
  // A conversation whose provider this run has not set up takes no prompt; the page says so first.
  const gone = answererNotSetUp(history, providers, shown);
  // The subagents this agent started, for their delegate cards, each with what it is doing (ADR-0039).
  const side = useFold(store, applySideCallsEvent, NO_SIDE_CALLS);
  // The links nothing could open, for the reply each was clicked in (ADR-0045).
  const notOpened = useFold(store, applyLinkEvent, NO_LINKS_NOT_OPENED);
  let callRows: readonly CallRow[] | undefined;
  const subagents =
    shown === undefined
      ? NO_SUBAGENTS
      : subagentsOf(
          history,
          calls,
          shown,
          (id) => {
            callRows ??= callRowsOf(history, calls);
            return agentStatusOf(id, history, activity, callRows, side);
          },
          conversation.turnOfCall,
        );
  // A subagent names its boss at the top, and its boss's prompts are labelled so.
  const boss = shown === undefined ? undefined : history.bosses.get(shown);
  const bossName =
    boss === undefined
      ? undefined
      : agentNameText(namingOf(history, firstPromptsOf(history), boss));
  const fromBoss = new Set(
    history.messages.flatMap((message) =>
      message.role === "user" && message.source === "agent" ? [message.id] : [],
    ),
  );
  // The questions this agent's calls wait on, answered in the prompt box's place (ADR-0038).
  const waitingQuestions =
    shown === undefined ? undefined : waitingQuestionsIn(history, shown, calls);
  // And the ask a call waits on, answered there too, so its buttons are always on screen (ADR-0025).
  const waitingAsk = shown === undefined ? undefined : waitingAskIn(history, shown, calls);
  // Where this panel was when its session was last open here, read once (places.ts).
  const sessionName = useFold(store, applySessionNameEvent, undefined);
  const [kept] = useState(() =>
    sessionName === undefined ? undefined : places.get(sessionName)?.scroll,
  );
  // Keeps the newest text in view until the reader scrolls up to read something
  // earlier, or chooses a call in the Calls panel, whose card it then shows;
  // after the page started over, it goes back to where the reader was first.
  const { ref, onScroll } = useFollow<HTMLDivElement>(
    turns,
    chosenCall === undefined
      ? undefined
      : { choice: chosenCall, selector: `[data-item="${chosenCall.item}"]` },
    resumeOf(kept, shown, store.lastId()),
  );
  const scrolled = (): void => {
    onScroll();
    if (ref.current !== null && sessionName !== undefined && shown !== undefined) {
      keepScroll(places, sessionName, shown, ref.current, store.lastId());
    }
  };

  return (
    <section className="panel" aria-label="Agent">
      <div className="conversation" ref={ref} onScroll={scrolled}>
        {shown === undefined && (
          <div className="no-conversation">
            <p className="heading">
              {chat
                ? CHAT_START_HEADING
                : history.conversations.size > 0
                  ? ALL_CLOSED_HEADING
                  : NO_CONVERSATION_TEXT}
            </p>
            {none ? (
              <p>{NO_PROVIDER_TEXT}</p>
            ) : chat ? (
              <p>{CHAT_START_TEXT}</p>
            ) : (
              <>
                <p>{START_ONE_TEXT}</p>
                <button type="button" onClick={() => showPanel("conversations")}>
                  {SHOW_CONVERSATIONS_TEXT}
                </button>
              </>
            )}
          </div>
        )}
        {boss !== undefined && bossName !== undefined && (
          <p className="note split">
            {subagentOfText(boss, bossName)}{" "}
            <button type="button" className="subagentopen" onClick={() => chooseConversation(boss)}>
              {OPEN_BOSS_TEXT}
            </button>
          </p>
        )}
        {shown !== undefined && turns.length === 0 && from === undefined && gone === undefined && (
          <p className="empty">Send a prompt to start.</p>
        )}
        <SubagentsContext.Provider value={subagents}>
          <PlanCallsContext.Provider value={plans.calls}>
            <LinksNotOpenedContext value={notOpened}>
              <TakeSuggestionContext value={takeSuggestion}>
                {turns.map(({ turn, reply }, at) => (
                  <Fragment key={turn.id}>
                    {at === splitAt && from !== undefined && (
                      <p className="note split">{takenOverText(from)}</p>
                    )}
                    <TurnView
                      turn={turn}
                      reply={reply}
                      label={
                        boss !== undefined && fromBoss.has(turn.id) ? bossLabelText(boss) : "You"
                      }
                      tools={tools}
                      calls={calls}
                      chosen={chosenCall?.item}
                    />
                  </Fragment>
                ))}
              </TakeSuggestionContext>
            </LinksNotOpenedContext>
          </PlanCallsContext.Provider>
        </SubagentsContext.Provider>
        {splitAt === turns.length && from !== undefined && (
          <p className="note split">{takenOverText(from)}</p>
        )}
      </div>
      {plan !== undefined && (
        <PlanStrip key={shown} items={plan} folded={finished(plan) && here === "idle"} />
      )}
      {gone !== undefined && <p className="problem pad-x">{notSetUpText(gone)}</p>}
      {/* A session's agent is started in its panel; until there is one, there is nothing to send to, but a chat's first prompt starts one. */}
      {shown !== undefined && waitingQuestions !== undefined && (
        <QuestionsBox
          key={waitingQuestions.id}
          waiting={waitingQuestions}
          conversation={shown}
          activity={here}
        />
      )}
      {shown !== undefined && waitingAsk !== undefined && (
        <AskBox key={waitingAsk.id} waiting={waitingAsk} conversation={shown} activity={here} />
      )}
      <DraftedPromptBox
        shown={shown}
        waiting={waitingQuestions !== undefined || waitingAsk !== undefined}
        token={token}
        activity={here}
        chat={chat}
        suggestion={suggestion}
        fill={fill}
      />
      {shown === undefined && chat && !none && <ChatStart />}
    </section>
  );
}

/**
 * The prompt box of the conversation shown, and the text typed in it. The
 * text is kept here, apart from the conversation, so a key pressed redraws
 * the box alone and not every turn above it; a round's Use puts a suggestion
 * in through `fill` (ADR-0055). It is drawn always, and draws nothing while no
 * conversation is shown, or while a box that waits on the user stands in its
 * place (ADR-0038, with a note), so what was typed lasts as long as the panel does.
 */
function DraftedPromptBox(props: {
  shown: EventId | undefined;
  /** Whether a box that waits on the user stands in the prompt box's place, which keeps its draft meanwhile. */
  waiting: boolean;
  token: string;
  activity: ActivityStatus;
  chat: boolean;
  suggestion: string | undefined;
  fill: Ref<(text: string) => void>;
}) {
  const { shown, waiting, token, activity, chat, suggestion, fill } = props;
  const [draft, setDraft] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(
    fill,
    () => (text: string) => {
      setDraft(text);
      box.current?.focus();
    },
    [],
  );
  if (shown === undefined || waiting) return null;
  return (
    <PromptBox
      token={token}
      activity={activity}
      conversation={shown}
      chat={chat}
      text={draft}
      setText={setDraft}
      suggestion={suggestion}
      box={box}
    />
  );
}

/** A turn: its prompt, and its reply unless the line it is shown in left the reply out. */
function TurnView(props: {
  turn: Turn;
  reply: boolean;
  /** Who said its prompt: "You", or a subagent's boss (ADR-0039). */
  label: string;
  tools: ReadonlyMap<EventId, ToolState>;
  calls: CallsView;
  /** The call chosen in the Calls panel. */
  chosen: EventId | undefined;
}) {
  const { turn, reply, label, tools, calls, chosen } = props;
  const { outcome } = turn;
  if (!reply) {
    return (
      <article className="turn">
        <Part label={label}>
          <p className="text">{turn.prompt}</p>
        </Part>
        {turn.opening !== undefined && <ReliefNoteView relief={turn.opening} />}
      </article>
    );
  }
  const rounds = roundsOf(turn);
  return (
    <article className="turn">
      <Part label={label}>
        {turn.prompt === undefined ? (
          <p className="note">The log holds no prompt for this reply.</p>
        ) : (
          <p className="text">{turn.prompt}</p>
        )}
      </Part>
      {/* Relief made before the turn's first request opens it (ADR-0044). */}
      {turn.opening !== undefined && <ReliefNoteView relief={turn.opening} />}
      {turn.retries.map((retry) => (
        <p className="note" key={retry.attempt}>
          {retryText(retry)}
        </p>
      ))}
      {rounds.map((round, at) => (
        <RoundView
          // biome-ignore lint/suspicious/noArrayIndexKey: a turn's rounds only ever grow at the end, so their position identifies them.
          key={at}
          round={round}
          last={at === rounds.length - 1}
          tools={tools}
          calls={calls}
          chosen={chosen}
        />
      ))}
      {turn.unrecognizedEvents > 0 && (
        <p className="note">
          {turn.unrecognizedEvents} stream events were not recognized. The wire shows them.
        </p>
      )}
      {outcome.status === "arriving" && (
        <p className="note">{turn.waiting ? "Waiting to try again…" : "Arriving…"}</p>
      )}
      {outcome.status === "failed" && <p className="problem">{failureLine(outcome.error)}</p>}
      {outcome.status === "cancelled" && (
        <p className="note">Cancelled. The reply was stopped before it ended.</p>
      )}
    </article>
  );
}

/** One round's reply, each call with what became of it, and the round's counts once it has ended. */
function RoundView(props: {
  round: Round;
  last: boolean;
  tools: ReadonlyMap<EventId, ToolState>;
  calls: CallsView;
  chosen: EventId | undefined;
}) {
  const { round, last, tools, calls, chosen } = props;
  const take = useContext(TakeSuggestionContext);
  const blocks = blocksOf(round);
  const { suggested } = round;
  // A reply is drawn without the tags the log recorded for it, a next prompt and a title; the log keeps
  // the reply as written (ADR-0055, ADR-0059).
  const tags = { suggested: suggested !== undefined, title: round.titled === true };
  const cutAt =
    tags.suggested || tags.title ? blocks.findLastIndex((block) => block.type === "text") : -1;
  return (
    <>
      {blocks.map((block, index) => {
        const start = round.starts.get(index);
        return (
          <BlockView
            cut={index === cutAt ? tags : undefined}
            // biome-ignore lint/suspicious/noArrayIndexKey: a reply's blocks never change places, so their position identifies them.
            key={index}
            block={block}
            writing={last && round.outcome.status === "arriving" && index === blocks.length - 1}
            item={start}
            chosen={start !== undefined && start === chosen}
            tool={start === undefined ? undefined : tools.get(start)}
            call={start === undefined ? undefined : calls.byItem.get(start)}
            argument={block.type === "tool_call" ? calls.argumentOf.get(block.name) : undefined}
          />
        );
      })}
      {suggested !== undefined && (
        <p className="suggested">
          <span className="note">{SUGGESTED_TEXT}</span>
          <span className="text">{suggested}</span>
          <button type="button" title={USE_SUGGESTION_TITLE} onClick={() => take(suggested)}>
            {USE_SUGGESTION_TEXT}
          </button>
        </p>
      )}
      {round.outcome.status === "completed" && (
        <p className={round.outcome.stop === "window" ? "facts window" : "facts"}>
          {factsLine(round.outcome)}
        </p>
      )}
      {round.sent !== undefined && (
        <details className="harness">
          <summary>{harnessSentText(round.sent.prompt)}</summary>
          <p className="text">{round.sent.text.trimEnd()}</p>
        </details>
      )}
      {round.relief !== undefined && <ReliefNoteView relief={round.relief} />}
    </>
  );
}

/**
 * A piece of reasoning, open while it is written, drawn as Markdown at its
 * own small size (ADR-0045). It is held to fifteen lines and scrolls within
 * them, following the newest line while it is written unless the reader has
 * scrolled up.
 */
function ReasoningView({ text, writing }: { text: string; writing: boolean }) {
  const { ref, onScroll } = useFollow<HTMLDivElement>(text);
  return (
    <details className="reasoning" open={writing}>
      <summary>{reasoningLabel(text, writing)}</summary>
      <div className="thinking" ref={ref} onScroll={onScroll}>
        {text === "" ? <p>{NO_REASONING_TEXT}</p> : <ModelText text={text} />}
      </div>
    </details>
  );
}

/**
 * Relief after a round's results (ADR-0044), folded to its line in the colour
 * of a wait; opened, what was reckoned against what, and the summary in force.
 */
function ReliefNoteView({ relief }: { relief: ReliefNote }) {
  return (
    <details className="harness">
      <summary>{reliefNoteText(relief)}</summary>
      <p className="note">{reliefFactsText(relief)}</p>
      {relief.text !== undefined && <ModelText text={relief.text} />}
    </details>
  );
}

/** A completed round in one line: why it stopped, unless it simply finished, and what it cost. */
function factsLine(outcome: Extract<Outcome, { status: "completed" }>): string {
  const stopped =
    outcome.stop === "tool"
      ? "Asked for tools · "
      : outcome.stop === "end"
        ? ""
        : outcome.stop === "window"
          ? `${WINDOW_REACHED_TEXT} · `
          : `Stopped: ${outcome.stopReason} · `;
  return `${stopped}${usageLine(outcome.usage)}`;
}

/**
 * Text is always given to React as text, never as markup, so nothing in a
 * reply can run; a reply's text is drawn as Markdown by elements of ours
 * (ADR-0045). Reasoning is set smaller, and open only while it is being
 * written: once the model moves on it folds away, and the reader can open it
 * again. `open` is set only when `writing` changes, so a block the reader
 * opened stays open.
 */
function BlockView(props: {
  block: AssistantBlock;
  /** The tags cut from the end of this text, a next prompt and a title, as the log recorded them (ADR-0055, ADR-0059). */
  cut: ReplyTags | undefined;
  writing: boolean;
  /** The block's id, and whether it is the call chosen in the Calls panel. */
  item: EventId | undefined;
  chosen: boolean;
  tool: ToolState | undefined;
  call: CallView | undefined;
  /** What a call's tool is matched by, which says what the call is about. */
  argument: Argument | undefined;
}) {
  const { block, cut, writing, item, chosen, tool, call, argument } = props;
  switch (block.type) {
    case "text":
      return (
        <Part label="Model">
          <ModelText text={cut === undefined ? block.text : replyEndOf(block.text, cut).said} />
        </Part>
      );
    case "thinking":
      return <ReasoningView text={block.text} writing={writing} />;
    case "tool_call":
      return (
        <ToolCard
          item={item}
          chosen={chosen}
          name={block.name}
          input={block.input}
          argument={argument}
          writing={writing}
          tool={tool}
          call={call}
        />
      );
    case "unrecognized":
      return <p className="note">Unrecognized content block “{block.providerType}”.</p>;
  }
}

/**
 * A call and what became of it, together: they are sent together or not at
 * all. Its head is one line: the tool, what the call is about (its path or
 * its command, as the Calls panel names it), and its state. The input itself
 * is never drawn here, since a file's whole contents can be in it; the
 * Inspector and the Context panel show it. While the model writes the input,
 * and while the tool runs, a highlight moves through the state's words. No
 * state shows once the input is written and before the call runs, or when it
 * never ran and has no result. A call that waits for the user, on an ask or on
 * questions it put, says where it is answered: in a box in the prompt box's
 * place, which is always on screen (ADR-0025, ADR-0038). A call a rule decided names
 * the rule; a run shows its output as it arrives; a result longer than a few
 * lines is folded, and so is a change to a file. A call that put questions
 * shows each with its answer once they are answered. The call chosen in the
 * Calls panel is outlined; the card carries its id so the panel can find it.
 * Text is given to React as text, never as markup, so nothing a tool says
 * can run.
 */
function ToolCard(props: {
  item: EventId | undefined;
  chosen: boolean;
  name: string;
  input: string;
  argument: Argument | undefined;
  /** Whether the model is writing the call's input now. */
  writing: boolean;
  tool: ToolState | undefined;
  call: CallView | undefined;
}) {
  const { item, chosen, name, input, argument, writing, tool, call } = props;
  const ask = call?.ask;
  const questions = call?.question;
  // The subagent a delegate call started, when the agent shown is its boss (ADR-0039).
  const subagents = useContext(SubagentsContext);
  const subagent = call?.subagent === undefined ? undefined : subagents.get(call.subagent);
  // A plan's call shows what it changed in place of the line of counts the model read (ADR-0043).
  const planCalls = useContext(PlanCallsContext);
  const plan = item === undefined ? undefined : planCalls.get(item);
  const waiting = ask?.open === true || questions?.open === true;
  const asked =
    ask !== undefined && !waiting && call?.change === undefined ? ask.preview : undefined;
  const decided = decisionText(call?.decision, call?.made);
  const what =
    (plan === undefined ? undefined : planCountText(plan.items)) ??
    whatOf(argument, input, call?.target) ??
    (questions === undefined ? undefined : questionsWhatText(questions.questions)) ??
    (subagent === undefined
      ? undefined
      : firstLine(
          (call?.subagentPrompt === undefined
            ? undefined
            : subagent.prompts.get(call.subagentPrompt)) ??
            subagent.task ??
            "",
        ));
  const state = waiting
    ? WAITING_TEXT
    : tool !== undefined
      ? toolStateText(tool.state)
      : writing
        ? WRITING_TEXT
        : undefined;
  const busy = !waiting && (tool === undefined ? writing : tool.state === "running");
  return (
    <div
      className={`toolcard ${waiting ? "waiting" : (tool?.state ?? "asked")}${chosen ? " chosen" : ""}`}
      data-item={item}
    >
      <p className="toolhead">
        <span className="toolname">{name}</span>
        {what !== undefined && (
          <span className="toolwhat" title={what}>
            {what}
          </span>
        )}
        {state !== undefined && (
          <span className={busy ? "toolstate busy" : "toolstate"}>{state}</span>
        )}
      </p>
      {decided !== undefined && <p className="ruletag">{decided}</p>}
      {subagent !== undefined && (
        <SubagentLine
          subagent={subagent}
          prompt={call?.subagentPrompt}
          running={tool?.state === "running"}
        />
      )}
      {waiting && <p className="note">{ANSWER_BELOW_TEXT}</p>}
      {questions?.answers !== undefined && (
        <AnswersList questions={questions.questions} answers={questions.answers} />
      )}
      {tool?.state === "running" && call?.output !== undefined && <LiveOutput text={call.output} />}
      {plan !== undefined && <PlanChanges plan={plan} />}
      {tool !== undefined &&
        tool.state !== "running" &&
        questions?.answers === undefined &&
        plan === undefined && <ResultView text={tool.text} />}
      {call?.change !== undefined && (
        <details className="change">
          <summary className="changesummary">{changeText(call.change.diff)}</summary>
          <DiffView diff={call.change.diff} />
        </details>
      )}
      {asked !== undefined && tool?.state !== "running" && (
        <details className="change">
          <summary className="changesummary">{askedText(asked.summary)}</summary>
          {asked.change !== undefined && <DiffView diff={asked.change.diff} />}
        </details>
      )}
    </div>
  );
}

/** Each `update_plan` call that was done, by its id, for its card. */
const PlanCallsContext = createContext<ReadonlyMap<EventId, PlanCall>>(new Map());

/**
 * The newest plan, above the questions and the prompt box (ADR-0043): open
 * while work is left, folded to its line, which names the step in progress,
 * once every item is done or dropped and the agent is idle, and gone from the
 * user's next prompt until the model sends a plan again (`stripPlan`). `open`
 * is set only when that changes, so a fold the reader makes stays while the
 * plan is updated.
 */
function PlanStrip({ items, folded }: { items: readonly PlanItem[]; folded: boolean }) {
  const doing = items.filter(({ state }) => state === "in_progress").map(({ text }) => text);
  return (
    <details className="planstrip" open={!folded} aria-label="Plan">
      <summary className="planhead">
        {planHeadText(items)}
        {doing.length > 0 && <span className="planat"> · {doing.join(", ")}</span>}
      </summary>
      <PlanList rows={items} />
    </details>
  );
}

/** What a plan's call changed: the whole plan when it was the first, else each item it changed, with what it did. */
function PlanChanges({ plan }: { plan: PlanCall }) {
  if (plan.first) return <PlanList rows={plan.items} />;
  if (plan.changes.length === 0) return <p className="note">{PLAN_SAME_TEXT}</p>;
  return (
    <PlanList rows={plan.changes.map((change) => ({ ...change, word: planChangeText(change) }))} />
  );
}

/** A plan's items, each with its mark, and a word for what a call did to it when there is one. */
function PlanList(props: {
  rows: readonly { text: string; state: PlanState | "removed"; word?: string }[];
}) {
  return (
    <ul className="planlist">
      {props.rows.map(({ text, state, word }, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a plan's items may share a text, and a recorded call's items never move.
        <li key={at} className={state}>
          <span className="planmark">{PLAN_MARKS[state]}</span>
          <span className="plantext">{text}</span>
          {word !== undefined && <span className="planword">{word}</span>}
        </li>
      ))}
    </ul>
  );
}

/** A result of a few lines as it is; a longer one folded under its count of lines, closed. */
function ResultView({ text }: { text: string }) {
  const lines = foldedLines(text);
  if (lines === undefined) return <pre className="toolresult">{text}</pre>;
  return (
    <details className="change">
      <summary className="changesummary">{resultText(lines)}</summary>
      <pre className="toolresult">{text}</pre>
    </details>
  );
}

/** A run's output as it arrives, kept scrolled to its newest line. */
function LiveOutput({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null);
  // Before the box is painted, so it is never seen at its top first.
  useLayoutEffect(() => {
    const shown = ref.current;
    if (shown !== null && text !== "") shown.scrollTop = shown.scrollHeight;
  }, [text]);
  return (
    <pre className="liveoutput" ref={ref}>
      {text}
    </pre>
  );
}

function Part({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="part">
      <h2>{label}</h2>
      {children}
    </div>
  );
}

function usageLine(usage: UsageReport): string {
  const { inputTokens, outputTokens, thinkingTokens } = usage;
  if (inputTokens === undefined && outputTokens === undefined) return "not counted by the provider";
  const thinking = thinkingTokens === undefined ? "" : ` (${thinkingTokens} thinking)`;
  return `${inputTokens ?? "?"} in · ${outputTokens ?? "?"} out${thinking}`;
}

function failureLine(error: ErrorDescription): string {
  const window = error.window === true ? `${WINDOW_REFUSED_TEXT} · ` : "";
  const cause = error.cause === undefined ? "" : ` (${error.cause.name}: ${error.cause.message})`;
  return `${window}${error.message}${cause}`;
}
