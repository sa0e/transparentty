import { fetchSessions, sendCommand } from "./connection.ts";
import { useSession } from "./session.ts";
import { applySessionFolderEvent, NO_FOLDER } from "./session-folder.ts";
import { sideCommandOf } from "./session-tabs.ts";
import { CHAT_SIDE_TEXT, CODE_SIDE_TEXT, SIDE_SWITCH_LABEL } from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * The switch in the bar between chats and coding sessions (ADR-0053), right
 * after the name, so the pills beside it can change width without moving
 * it. The side pressed is the open session's kind, as its log says; a click
 * on the other asks the agent to open the session of that side used last, or
 * a new one, and the page then starts over by itself, as a tab's click makes
 * it do. In WPF terms, two toggle buttons bound one way to a property of the
 * log, whose click runs a command and never sets the property itself.
 */
export function SideSwitch({ onProblem }: { onProblem: (problem: string | undefined) => void }) {
  const { store, token } = useSession();
  const { chat } = useFold(store, applySessionFolderEvent, NO_FOLDER);

  async function go(toChat: boolean): Promise<void> {
    if (toChat === chat) return;
    const listed = await fetchSessions(token);
    if (!listed.ok) return onProblem(listed.problem);
    const result = await sendCommand(token, sideCommandOf(listed.sessions, toChat));
    onProblem(result.ok ? undefined : result.problem);
  }

  return (
    <fieldset className="side-switch" aria-label={SIDE_SWITCH_LABEL}>
      <button type="button" className="side" aria-pressed={chat} onClick={() => void go(true)}>
        {CHAT_SIDE_TEXT}
      </button>
      <button type="button" className="side" aria-pressed={!chat} onClick={() => void go(false)}>
        {CODE_SIDE_TEXT}
      </button>
    </fieldset>
  );
}
