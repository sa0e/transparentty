import { type FormEvent, useCallback, useEffect, useState } from "react";
import { type ConnectionStatus, followEvents } from "./connection.ts";
import { count, EMPTY_TALLY } from "./conversation.ts";
import { ConversationPanel } from "./conversation-panel.tsx";
import { createEventStore } from "./event-store.ts";
import { PromptBox } from "./prompt-box.tsx";
import { forgetToken, keepToken, type Page, takeToken } from "./token.ts";
import { useFold } from "./use-fold.ts";

/** The whole page: asks for a token until it has one, then shows a session. */
export function App({ page }: { page: Page }) {
  const [token, setToken] = useState(() => takeToken(page));
  const [problem, setProblem] = useState<string>();

  const onRefused = useCallback(() => {
    forgetToken(page);
    setToken(undefined);
    setProblem("The agent refused the token. If it was restarted, it has a new one.");
  }, [page]);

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
  return <Session key={token} token={token} onRefused={onRefused} />;
}

const STATUS: Record<ConnectionStatus, string> = {
  connecting: "Connecting",
  connected: "Connected",
  reconnecting: "Reconnecting",
  refused: "Refused",
};

/** One connection to one run of the agent, and the panels that show its log. */
function Session({ token, onRefused }: { token: string; onRefused: () => void }) {
  const [store] = useState(createEventStore);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const tally = useFold(store, count, EMPTY_TALLY);

  // Runs after the session first appears, and its returned function when it goes away.
  useEffect(() => {
    const leaving = new AbortController();
    void followEvents({
      token,
      after: store.lastId(),
      onEvent: store.add,
      onStatus: (next) => (next === "refused" ? onRefused() : setStatus(next)),
      signal: leaving.signal,
    });
    return () => leaving.abort();
  }, [token, store, onRefused]);

  return (
    <main className="shell">
      <header className="bar">
        <h1>Conversation</h1>
        <p className="status">
          <span className={`pill ${status}`}>{STATUS[status]}</span>
          <span className="facts">
            {location.host} · {tally.events} events
            {tally.refused > 0 && ` · ${tally.refused} refused`}
          </span>
        </p>
      </header>
      <ConversationPanel store={store} />
      <PromptBox token={token} />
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
        <h1>Connect to the agent</h1>
        <p>
          Open the address the agent printed when it started, or paste its token here. The token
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
