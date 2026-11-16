import { useEffect, useState } from "react";
import type { Command } from "../../src/core/command.ts";
import type { SessionSummary } from "../../src/core/session.ts";
import { fetchClosedSessions, fetchSessions, sendCommand } from "./connection.ts";
import { useSession } from "./session.ts";
import {
  applyOpenSessionEvent,
  applySessionListEvent,
  NO_SESSION,
  type SessionTab,
  tabsOf,
} from "./session-tabs.ts";
import {
  CLOSE_SESSION_LABEL,
  closedSessionsText,
  deleteSessionConfirmText,
  NEW_SESSION_NOTE,
  NEW_SESSION_TEXT,
  REOPEN_SESSION_TEXT,
  tabNote,
  tabTitle,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * The strip of session tabs between the bar and the panels: the page's outer
 * layer, with each session's conversations listed inside it by the
 * Conversations panel (ADR-0028). Choosing a tab asks the agent to open that
 * session, or a new one; the page then starts over by itself, because the
 * stream names another session. A refusal, such as while a reply is being
 * written, is shown under the strip in the agent's words.
 */
export function SessionTabs() {
  const { store, token } = useSession();
  const open = useFold(store, applyOpenSessionEvent, NO_SESSION);
  const changes = useFold(store, applySessionListEvent, 0);
  const [saved, setSaved] = useState<readonly SessionSummary[]>([]);
  const [closed, setClosed] = useState<readonly SessionSummary[]>([]);
  const [showClosed, setShowClosed] = useState(false);
  const [deleting, setDeleting] = useState<string>();
  const [problem, setProblem] = useState<string>();

  // Read each time the page starts over, which opening any session makes it do,
  // and again after a session is closed, reopened or deleted.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the count of changes is what asks for a new read.
  useEffect(() => {
    let gone = false;
    void fetchSessions(token).then((result) => {
      if (gone) return;
      if (result.ok) setSaved(result.sessions);
      else setProblem(result.problem);
    });
    void fetchClosedSessions(token).then((result) => {
      if (!gone && result.ok) setClosed(result.sessions);
    });
    return () => {
      gone = true;
    };
  }, [token, changes]);

  async function send(command: Command): Promise<void> {
    const result = await sendCommand(token, command);
    setProblem(result.ok ? undefined : result.problem);
  }

  async function choose(tab: SessionTab): Promise<void> {
    if (tab.open) return;
    const result = await sendCommand(
      token,
      tab.kind === "new" ? { kind: "new_session" } : { kind: "open_session", session: tab.session },
    );
    setProblem(result.ok ? undefined : result.problem);
  }

  const now = Date.now();
  return (
    <nav className="sessions" aria-label="Sessions">
      <div className="tabs">
        {tabsOf(saved, open).map((tab) => {
          const title = tab.kind === "new" ? NEW_SESSION_TEXT : tabTitle(tab);
          return (
            <div className="tab" key={tab.kind === "new" ? "" : tab.session}>
              <button
                type="button"
                aria-pressed={tab.open}
                // The whole title, which the tab may cut short, and the session's name.
                title={tab.kind === "new" ? undefined : `${title}\n${tab.session}`}
                onClick={() => void choose(tab)}
              >
                <span className="title">{title}</span>
                <span className="note">
                  {tab.kind === "new" ? NEW_SESSION_NOTE : tabNote(tab, now)}
                </span>
              </button>
              {tab.kind === "saved" && (
                <button
                  type="button"
                  className="close"
                  aria-label={`${CLOSE_SESSION_LABEL} ${title}`}
                  title={CLOSE_SESSION_LABEL}
                  onClick={() => void send({ kind: "close_session", session: tab.session })}
                >
                  ×
                </button>
              )}
            </div>
          );
        })}
        {closed.length > 0 && (
          <button
            type="button"
            className="closed-toggle"
            aria-expanded={showClosed}
            onClick={() => setShowClosed(!showClosed)}
          >
            {closedSessionsText(closed.length)}
          </button>
        )}
      </div>
      {showClosed && closed.length > 0 && (
        <ul className="closed-sessions">
          {closed.map((summary) => {
            const tab = {
              ...summary,
              kind: "saved" as const,
              open: false,
              unreadable: summary.unreadable === true,
            };
            const title = tabTitle(tab);
            return (
              <li key={summary.session}>
                <span className="title" title={summary.session}>
                  {title}
                </span>
                <span className="note">{tabNote(tab, now)}</span>
                <button
                  type="button"
                  onClick={() => void send({ kind: "reopen_session", session: summary.session })}
                >
                  {REOPEN_SESSION_TEXT}
                </button>
                {deleting !== summary.session ? (
                  <button type="button" onClick={() => setDeleting(summary.session)}>
                    Delete
                  </button>
                ) : (
                  <span className="confirm">
                    {deleteSessionConfirmText(title)}
                    <button
                      type="button"
                      onClick={() => {
                        setDeleting(undefined);
                        void send({ kind: "delete_session", session: summary.session });
                      }}
                    >
                      Delete
                    </button>
                    <button type="button" onClick={() => setDeleting(undefined)}>
                      Keep it
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {problem !== undefined && <p className="problem">{problem}</p>}
    </nav>
  );
}
