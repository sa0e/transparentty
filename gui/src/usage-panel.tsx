import { type CSSProperties, useState } from "react";
import { applyAccountEvent, NO_ACCOUNT } from "../../src/core/account.ts";
import type { EventId } from "../../src/core/agent-event.ts";
import { applyHistoryEvent, EMPTY_HISTORY } from "../../src/core/history.ts";
import {
  applyModelsEvent,
  listedModel,
  type ModelLists,
  NO_MODEL_LISTS,
} from "../../src/core/models.ts";
import { applyRateLimitEvent, NO_RATE_LIMITS } from "../../src/core/rate-limits.ts";
import { applyTotalsEvent, EMPTY_TOTALS_STATE } from "../../src/core/totals.ts";
import { sendCommand } from "./connection.ts";
import { applyProvidersEvent, NO_PROVIDERS, rowsOf, shownConversation } from "./conversations.ts";
import { applyLinkEvent, NO_LINKS_NOT_OPENED } from "./links.ts";
import { useSession } from "./session.ts";
import {
  ACCOUNT_HEADING,
  agentIdText,
  agentNameText,
  BILLING_LABEL,
  BILLING_TITLE,
  CACHE_SAVED_LABEL,
  CAP_RESET_LABEL,
  CAP_RESET_NOTE,
  CHOOSE_AGENT_TEXT,
  CLOSED_MARK_TEXT,
  capResetText,
  capResetTitle,
  estimateText,
  estimateTitle,
  exactMoneyText,
  freeText,
  LAST_CALL_PREFIX,
  lastCallText,
  limitNoteText,
  limitTitle,
  linkNotOpenedText,
  MONTH_SPENT_LABEL,
  moneyText,
  monthNoteText,
  monthSpentText,
  monthTitle,
  OWN_WORK_LABEL,
  OWN_WORK_NOTE,
  otherAccountsText,
  PART_TEXT,
  PAUSED_LABEL,
  pausedNoteText,
  pausedText,
  READ_ACCOUNT_LABEL,
  rateLimitLabel,
  SESSION_HEADING,
  SESSION_ROW_TEXT,
  SPEND_COLUMNS,
  SPENT_LABEL,
  spendRowTitle,
  spendText,
  spendTitle,
  USAGE_LABEL,
  usageNameText,
} from "./text.ts";
import {
  type AgentSpend,
  agentSpendsOf,
  anyCalls,
  BILLING_ADDRESS,
  capResetOf,
  limitCardsOf,
  otherProvidersOf,
  PARTS,
  type Part,
  sessionSpendOf,
  sharesOf,
} from "./usage.ts";
import { useFold } from "./use-fold.ts";

/** Each part's class, which the stylesheet colours by a token of its own. */
const PART_CLASS: Readonly<Record<Part, string>> = {
  input: "input",
  cacheWrite: "cache-write",
  cacheRead: "cache-read",
  output: "output",
};

/**
 * The Usage panel (ADR-0056). On top, Anthropic's account (`AccountBlock`):
 * its month, when its spend cap resets, a refusal at a spend limit, and each
 * model's rate limits. Then the session: what it cost, what the
 * cache saved and what the harness's own work cost, and a row for each agent
 * in the Session panel's order, the session's sum last. Every figure of the
 * session is an estimate at list prices. A click on a row chooses that agent.
 * The panel reacts to its own width: narrow, a row takes two lines, then one.
 */
export function UsagePanel() {
  const { store, chosenConversation, chooseConversation } = useSession();
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY);
  const totals = useFold(store, applyTotalsEvent, EMPTY_TOTALS_STATE);
  const lists = useFold(store, applyModelsEvent, NO_MODEL_LISTS);
  const session = sessionSpendOf(totals);
  const agents = agentSpendsOf(rowsOf(history), totals);
  const chosen = shownConversation(history, chosenConversation);
  const { spent, ownWork } = session;

  return (
    <section className="panel" aria-label={USAGE_LABEL}>
      <div className="feed usage">
        <AccountBlock lists={lists} />
        <div className="usage-head">
          <h3>{SESSION_HEADING}</h3>
          <span className="note" title={estimateTitle(session.asOf)}>
            {estimateText(session.asOf)}
          </span>
        </div>
        <div className="cards">
          <Card label={SPENT_LABEL} value={spendText(spent)} title={spendTitle(spent)} />
          <Card
            label={CACHE_SAVED_LABEL}
            value={spent.priced === 0 ? "—" : moneyText(spent.cacheSaved)}
            title={exactMoneyText(spent.cacheSaved)}
          />
          <Card
            label={OWN_WORK_LABEL}
            value={anyCalls(ownWork) ? spendText(ownWork) : "—"}
            title={spendTitle(ownWork)}
            note={OWN_WORK_NOTE}
          />
        </div>
        <table className="spend">
          <thead>
            <tr>
              {SPEND_COLUMNS.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {agents.map((row) => (
              <AgentRow
                key={row.agent.id}
                row={row}
                mine={row.agent.id === chosen}
                choose={() => chooseConversation(row.agent.id)}
              />
            ))}
          </tbody>
          <tfoot>
            <tr className="total" title={spendTitle(spent)}>
              <td className="who">{SESSION_ROW_TEXT}</td>
              <td className="model" />
              <td className="cost">{spendText(spent)}</td>
              <td className="where" />
              <td className="last" />
            </tr>
          </tfoot>
        </table>
        <ul className="legend">
          {PARTS.map((part) => (
            <li key={part}>
              <span className={`spend-swatch ${PART_CLASS[part]}`} />
              {PART_TEXT[part]}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * The account block (ADR-0056): Anthropic's own figure for the month, read
 * with the Admin key; when the spend cap resets, or a refusal at a spend
 * limit in its stead; each model's rate limits as the newest responses gave
 * them; the Billing link; and why the other providers set up have none.
 * Shown while Anthropic is set up, a key is, or a response has said
 * anything of the account.
 */
function AccountBlock({ lists }: { lists: ModelLists }) {
  const { store, token } = useSession();
  const account = useFold(store, applyAccountEvent, NO_ACCOUNT);
  const limits = useFold(store, applyRateLimitEvent, NO_RATE_LIMITS);
  const providers = useFold(store, applyProvidersEvent, NO_PROVIDERS);
  const notOpened = useFold(store, applyLinkEvent, NO_LINKS_NOT_OPENED);
  const [problem, setProblem] = useState<string>();
  const [billing, setBilling] = useState<EventId>();
  const cards = limitCardsOf(limits);
  const { reached } = limits;
  const anthropic = providers.some(({ name }) => name === "anthropic");
  if (!account.keyed && !anthropic && cards.length === 0 && reached === undefined) return null;
  const nameOf = (model: string) => listedModel(lists, "anthropic", model)?.name ?? model;
  async function refresh(): Promise<void> {
    const result = await sendCommand(token, { kind: "read_account" });
    setProblem(result.ok ? undefined : result.problem);
  }
  // The agent opens it in the browser and records it (ADR-0045); a note says when nothing could.
  async function openBilling(): Promise<void> {
    const result = await sendCommand(token, { kind: "open_link", address: BILLING_ADDRESS });
    setProblem(result.ok ? undefined : result.problem);
    setBilling(result.ok ? result.events[0] : undefined);
  }
  const tries = billing === undefined ? undefined : notOpened.get(billing);
  const reset = capResetOf(Date.now());
  const others = otherProvidersOf(providers);
  return (
    <>
      <div className="usage-head">
        <h3>{ACCOUNT_HEADING}</h3>
        <span className="actions">
          <button
            type="button"
            className="billing"
            title={BILLING_TITLE}
            onClick={() => void openBilling()}
          >
            {BILLING_LABEL}
          </button>
          {account.keyed ? (
            <button
              type="button"
              className="refresh"
              aria-label={READ_ACCOUNT_LABEL}
              title={READ_ACCOUNT_LABEL}
              disabled={account.asking !== undefined}
              onClick={() => void refresh()}
            >
              ↻
            </button>
          ) : null}
        </span>
      </div>
      {problem === undefined ? null : <p className="problem">{problem}</p>}
      {tries === undefined ? null : <p className="problem">{linkNotOpenedText(tries)}</p>}
      <div className="cards">
        <Card
          {...(account.failed === undefined ? {} : { className: "failed" })}
          label={MONTH_SPENT_LABEL}
          value={monthSpentText(account)}
          note={monthNoteText(account, Date.now())}
          title={monthTitle(account, nameOf)}
        />
        {reached === undefined ? (
          <Card
            label={CAP_RESET_LABEL}
            value={capResetText(reset)}
            note={CAP_RESET_NOTE}
            title={capResetTitle(reset)}
          />
        ) : (
          <Card
            className="paused"
            label={PAUSED_LABEL}
            value={pausedText(reached)}
            note={pausedNoteText(reached)}
            title={reached.message}
          />
        )}
        {cards.map((card) => {
          const { provider, model } = card.limits;
          const name = listedModel(lists, provider, model)?.name ?? model;
          return (
            <Card
              key={`${provider} ${model}`}
              label={rateLimitLabel(name)}
              value={freeText(card.free)}
              note={limitNoteText(card)}
              title={limitTitle(card)}
            />
          );
        })}
      </div>
      {others.length === 0 ? null : <p className="note others">{otherAccountsText(others)}</p>}
    </>
  );
}

function Card({
  label,
  value,
  title,
  note,
  className,
}: {
  label: string;
  value: string;
  title: string;
  note?: string;
  className?: string;
}) {
  return (
    <div className={className === undefined ? "card" : `card ${className}`} title={title}>
      <div className="card-label">{label}</div>
      <div className="card-value">{value}</div>
      {note === undefined || note === "" ? null : <div className="note">{note}</div>}
    </div>
  );
}

/**
 * An agent's row: its name under its boss, its model, its cost, where the
 * money went, its last call. One the user closed stays, since what it cost
 * is in the session's sum, marked so and greyed; it cannot be chosen (ADR-0057).
 */
function AgentRow({ row, mine, choose }: { row: AgentSpend; mine: boolean; choose: () => void }) {
  const { agent, costs, last } = row;
  const name = agentNameText(agent);
  const model = agent.answerer?.model;
  const closed = agent.closed === true;
  const who = (
    // The depth is a number, set as a property the stylesheet indents by.
    <span className="agent" style={{ "--depth": agent.depth } as CSSProperties}>
      {agent.depth > 0 ? <span className="nest">└</span> : null}
      <span className="name">{name}</span>
      <span className="id">({agentIdText(agent.id)})</span>
      {closed ? <span className="closedmark">{CLOSED_MARK_TEXT}</span> : null}
    </span>
  );
  return (
    // The button in the Agent cell is the keyboard's way in; its click reaches the row's.
    <tr
      className={closed ? "closed" : mine ? "mine" : undefined}
      onClick={closed ? undefined : choose}
      title={spendRowTitle(usageNameText(name, closed), model, costs, last)}
    >
      <td className="who">
        {closed ? (
          who
        ) : (
          <button type="button" className="go" aria-pressed={mine} title={CHOOSE_AGENT_TEXT}>
            {who}
          </button>
        )}
      </td>
      <td className="model">{model ?? "—"}</td>
      <td className="cost">{spendText(costs)}</td>
      <td className="where">
        <span className="spend-bar">
          {sharesOf(costs).map(([part, share]) => (
            <span
              key={part}
              className={`segment ${PART_CLASS[part]}`}
              style={{ "--share": share } as CSSProperties}
            />
          ))}
        </span>
      </td>
      <td className="last">
        <span className="prefix">{LAST_CALL_PREFIX}</span>
        {lastCallText(last)}
      </td>
    </tr>
  );
}
