import { type CSSProperties, useState } from "react";
import type { Answerer, ProviderOffer } from "../../src/core/agent-event.ts";
import { type CacheLifetime, DEFAULT_LIFETIME } from "../../src/core/cache.ts";
import { applyHistoryEvent, EMPTY_HISTORY } from "../../src/core/history.ts";
import {
  applyTotalsEvent,
  EMPTY_TOTALS_STATE,
  type TokenTotals,
  totalsOf,
} from "../../src/core/totals.ts";
import { applyActivityEvent, NO_ACTIVITY } from "./activity.ts";
import { sendCommand } from "./connection.ts";
import {
  applyProvidersEvent,
  type ConversationRow,
  NO_PROVIDERS,
  rowsOf,
  shownConversation,
} from "./conversations.ts";
import { LifetimePicker } from "./lifetime-picker.tsx";
import { firstChoice } from "./model-choice.ts";
import { ModelPicker } from "./model-picker.tsx";
import { PromptPicker } from "./prompt-picker.tsx";
import { useSession } from "./session.ts";
import {
  answererText,
  asAgentText,
  conversationLabel,
  countOf,
  DEFAULT_PROMPT_TEXT,
  SESSION_TOTALS_TEXT,
  totalsText,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * Every conversation of the log as a small tree, a split under the one it was
 * split from. Choosing one moves every other panel but Events to it. Below
 * it, a conversation can be started from nothing, answered by any provider
 * the run can ask.
 */
export function ConversationsPanel() {
  const { store, chosenConversation, chooseConversation } = useSession();
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY);
  const activity = useFold(store, applyActivityEvent, NO_ACTIVITY);
  const providers = useFold(store, applyProvidersEvent, NO_PROVIDERS);
  const rows = rowsOf(history, activity.open);
  // What each conversation and the session were counted for, in tokens (ADR-0031).
  const totals = useFold(store, applyTotalsEvent, EMPTY_TOTALS_STATE);
  const shown = shownConversation(history, chosenConversation);

  return (
    <section className="panel" aria-label="Conversations">
      {rows.length === 0 ? (
        <p className="empty pad">No conversation has started yet.</p>
      ) : (
        <ul className="conversations">
          {rows.map((row) => (
            <Row
              key={row.id}
              row={row}
              chosen={row.id === shown}
              choose={() => chooseConversation(row.id)}
              totals={totalsOf(totals, row.id)}
            />
          ))}
        </ul>
      )}
      {rows.length > 0 && (
        <p className="note pad">
          {SESSION_TOTALS_TEXT} {totalsText(totalsOf(totals))}
        </p>
      )}
      {providers.length > 0 && <NewConversation providers={providers} />}
      <p className="note pad">The Events panel shows every conversation at once.</p>
    </section>
  );
}

/**
 * Starts a conversation from nothing, answered by the model chosen, and
 * shows it once its event has arrived.
 */
function NewConversation({ providers }: { providers: readonly ProviderOffer[] }) {
  const { token, chooseConversation } = useSession();
  const [by, setBy] = useState<Answerer>();
  const [prompt, setPrompt] = useState<string>();
  const [cache, setCache] = useState<CacheLifetime>();
  const [problem, setProblem] = useState<string>();

  async function start(): Promise<void> {
    const result = await sendCommand(token, {
      kind: "start",
      ...(by ?? firstChoice(providers)),
      ...(prompt === undefined ? {} : { prompt }),
      ...(cache === undefined ? {} : { cache }),
    });
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setProblem(undefined);
    chooseConversation(result.events[0]);
  }

  return (
    <div className="pad new-conversation">
      <button type="button" onClick={() => void start()}>
        New conversation
      </button>
      <PromptPicker value={prompt} onChange={setPrompt} unnamed={DEFAULT_PROMPT_TEXT} />
      <ModelPicker label="answered by" value={by} onChange={setBy} />
      <LifetimePicker value={cache ?? DEFAULT_LIFETIME} onChange={setCache} />
      {problem !== undefined && <p className="problem">{problem}</p>}
    </div>
  );
}

function Row({
  row,
  chosen,
  choose,
  totals,
}: {
  row: ConversationRow;
  chosen: boolean;
  choose: () => void;
  totals: TokenTotals;
}) {
  return (
    // The depth is a number of steps, so it is set as a property the stylesheet multiplies.
    <li style={{ "--depth": row.depth } as CSSProperties}>
      <button type="button" aria-pressed={chosen} onClick={choose}>
        <span className="label">{conversationLabel(row)}</span>
        <span className="note">{countOf(row.prompts, "prompt")}</span>
        {row.arriving && <span className="arriving" title="A reply is arriving" />}
        {row.answerer !== undefined && (
          <span className="answerer">
            {row.agent === undefined ? "" : `${asAgentText(row.agent)} · `}
            {answererText(row.answerer)}
          </span>
        )}
        {totals.requests > 0 && <span className="note totals">{totalsText(totals)}</span>}
      </button>
    </li>
  );
}
