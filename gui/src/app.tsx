import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import { applyActivityEvent, NO_ACTIVITY, statusOf } from "./activity.ts";
import { type ConnectionStatus, followEvents } from "./connection.ts";
import type { ContentsPart } from "./contents.ts";
import { count, EMPTY_TALLY } from "./conversation.ts";
import type { DesktopBridge } from "./desktop.ts";
import { createEventStore } from "./event-store.ts";
import type { Preferences } from "./layout.ts";
import { applySessionNameEvent, createPlaces, keepAgent, type Places } from "./places.ts";
import {
  choosingCall,
  choosingConversation,
  choosingPart,
  NO_CHOICES,
  SessionContext,
} from "./session.ts";
import { SessionTabs } from "./session-tabs-view.tsx";
import { SideSwitch } from "./side-switch.tsx";
import { activityText, refusedText, UNSAVED_TEXT } from "./text.ts";
import { forgetToken, keepToken, type Page, takeToken, watchForToken } from "./token.ts";
import { useFold } from "./use-fold.ts";
import { Workspace } from "./workspace.tsx";

/** The whole page: asks for a token until it has one, then shows a session. */
export function App({
  page,
  preferences,
  desktop,
}: {
  page: Page;
  preferences: Preferences;
  /** The desktop window's bridge; absent in a browser tab. */
  desktop?: DesktopBridge | undefined;
}) {
  const [token, setToken] = useState(() => takeToken(page));
  const [problem, setProblem] = useState<string>();
  const [run, setRun] = useState(0);
  const startOver = useCallback(() => setRun((count) => count + 1), []);
  // Where the reader was in each session: the window's, so it outlasts the page starting over.
  const [places] = useState(createPlaces);

  const onRefused = useCallback(() => {
    forgetToken(page);
    setToken(undefined);
    setProblem("The harness refused the token. If it was restarted, it has a new one.");
  }, [page]);

  // The printed address can be pasted into a tab that already shows the page.
  useEffect(
    () =>
      watchForToken(page, (arrived) => {
        setProblem(undefined);
        setToken(arrived);
      }),
    [page],
  );

  if (token === undefined) {
    return (
      <TokenForm
        problem={problem}
        onToken={(entered) => {
          keepToken(page, entered);
          setToken(entered);
        }}
      />
    );
  }
  // A new token means another run of the agent, with a log of its own, so
  // everything below starts again: `key` makes React discard and rebuild it.
  // A restarted agent runs another session: the page starts over with a store of its own (ADR-0027).
  return (
    <Session
      key={`${token} ${run}`}
      token={token}
      preferences={preferences}
      desktop={desktop}
      places={places}
      onRefused={onRefused}
      onNewSession={startOver}
    />
  );
}

const STATUS: Record<ConnectionStatus, string> = {
  connecting: "Connecting",
  connected: "Connected",
  reconnecting: "Reconnecting",
  refused: "Refused",
};

type SessionProps = {
  token: string;
  preferences: Preferences;
  desktop: DesktopBridge | undefined;
  places: Places;
  onRefused: () => void;
  onNewSession: () => void;
};

/** One connection to one run of the agent, and the workspace whose panels show its log. */
function Session({ token, preferences, desktop, places, onRefused, onNewSession }: SessionProps) {
  const [store] = useState(createEventStore);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  // Why the switch's last click was refused, shown under the strip as a tab's refusal is (ADR-0054).
  const [sideProblem, setSideProblem] = useState<string>();
  const tally = useFold(store, count, EMPTY_TALLY);
  const activity = statusOf(useFold(store, applyActivityEvent, NO_ACTIVITY));
  const [choices, setChoices] = useState(NO_CHOICES);
  const chooseRequest = useCallback(
    (request: EventId | undefined) => setChoices((now) => ({ ...now, request })),
    [],
  );
  const chooseConversation = useCallback(
    (conversation: EventId | undefined) =>
      setChoices((now) => choosingConversation(conversation, now.part)),
    [],
  );
  const chooseCall = useCallback(
    (item: EventId, conversation: EventId | undefined) =>
      setChoices((now) => choosingCall(item, conversation, now.part)),
    [],
  );
  const choosePart = useCallback(
    (part: ContentsPart, conversation?: EventId) =>
      setChoices((now) => choosingPart(now, part, conversation)),
    [],
  );
  // The agent shown when this session was last open here comes back with it, and the one chosen now is kept.
  const sessionName = useFold(store, applySessionNameEvent, undefined);
  useEffect(() => {
    const kept = sessionName === undefined ? undefined : places.get(sessionName)?.conversation;
    if (kept !== undefined) chooseConversation(kept);
  }, [sessionName, places, chooseConversation]);
  useEffect(() => {
    if (sessionName !== undefined && choices.conversation !== undefined) {
      keepAgent(places, sessionName, choices.conversation);
    }
  }, [sessionName, places, choices.conversation]);
  // The same object until the reader chooses something, so panels are not drawn again for nothing.
  const session = useMemo(
    () => ({
      store,
      token,
      chosenRequest: choices.request,
      chooseRequest,
      chosenConversation: choices.conversation,
      chooseConversation,
      chosenCall: choices.call,
      chooseCall,
      chosenPart: choices.part,
      choosePart,
      desktop,
      preferences,
      places,
    }),
    [
      store,
      token,
      choices,
      chooseRequest,
      chooseConversation,
      chooseCall,
      choosePart,
      desktop,
      preferences,
      places,
    ],
  );

  // Runs after the session first appears, and its returned function when it goes away.
  useEffect(() => {
    const leaving = new AbortController();
    void followEvents({
      token,
      after: store.lastId(),
      onEvents: store.addAll,
      onStatus: (next) => (next === "refused" ? onRefused() : setStatus(next)),
      onNewSession,
      signal: leaving.signal,
    });
    return () => leaving.abort();
  }, [token, store, onRefused, onNewSession]);

  return (
    <main className="shell">
      <SessionContext value={session}>
        <Workspace
          preferences={preferences}
          desktop={desktop}
          side={<SideSwitch onProblem={setSideProblem} />}
          tabs={<SessionTabs sideProblem={sideProblem} />}
          status={
            <p className="status">
              <span className={`pill ${status}`}>{STATUS[status]}</span>
              {/* Without a connection the log may be behind, so nothing is claimed. */}
              {status === "connected" && (
                <span className={`pill ${activity}`}>{activityText(activity)}</span>
              )}
              {/* A browser tab shows the address it runs on; the window's folder is each session's own, in its panel. */}
              {desktop === undefined && <span className="facts">{location.host}</span>}
              {tally.refused > 0 && <span className="facts">{refusedText(tally.refused)}</span>}
              {tally.unsaved && <span className="pill unsaved">{UNSAVED_TEXT}</span>}
            </p>
          }
        />
      </SessionContext>
    </main>
  );
}

function TokenForm(props: { problem: string | undefined; onToken: (token: string) => void }) {
  const [entered, setEntered] = useState("");

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (entered.trim() !== "") props.onToken(entered.trim());
  }

  return (
    <main className="shell narrow">
      <form className="token" onSubmit={submit}>
        <h1>Connect to the harness</h1>
        <p>
          Open the address the harness printed when it started, or paste its token here. The token
          stays in this tab and is sent only to this address.
        </p>
        {props.problem !== undefined && <p className="problem">{props.problem}</p>}
        <label htmlFor="token">Token</label>
        <div className="row">
          <input
            id="token"
            type="password"
            autoComplete="off"
            value={entered}
            onChange={(event) => setEntered(event.target.value)}
          />
          <button type="submit">Connect</button>
        </div>
      </form>
    </main>
  );
}
