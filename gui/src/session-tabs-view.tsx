import { useEffect, useState } from "react";
import type { SessionSummary } from "../../src/core/session.ts";
import { fetchSessions, sendCommand } from "./connection.ts";
import { useSession } from "./session.ts";
import { applyOpenSessionEvent, NO_SESSION, type SessionTab, tabsOf } from "./session-tabs.ts";
import { NEW_SESSION_NOTE, NEW_SESSION_TEXT, tabNote, tabTitle } from "./text.ts";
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
  const [saved, setSaved] = useState<readonly SessionSummary[]>([]);
  const [problem, setProblem] = useState<string>();

  // Read once each time the page starts over, which opening any session makes it do.
  useEffect(() => {
    let gone = false;
    void fetchSessions(token).then((result) => {
      if (gone) return;
      if (result.ok) setSaved(result.sessions);
      else setProblem(result.problem);
    });
    return () => {
      gone = true;
    };
  }, [token]);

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
            <button
              key={tab.kind === "new" ? "" : tab.session}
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
          );
        })}
      </div>
      {problem !== undefined && <p className="problem">{problem}</p>}
    </nav>
  );
}
