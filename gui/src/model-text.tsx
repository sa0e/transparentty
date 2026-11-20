import { createContext, useContext, useState } from "react";
import type { EventId, ShowTry } from "../../src/core/agent-event.ts";
import { sendCommand } from "./connection.ts";
import { NO_LINKS_NOT_OPENED } from "./links.ts";
import { MarkdownView } from "./markdown-view.tsx";
import { useSession } from "./session.ts";
import { linkNotOpenedText } from "./text.ts";

/**
 * The links of the session nothing could open, by the asking's id: folded
 * once by the panel that draws model text, for each text to look up its own.
 */
export const LinksNotOpenedContext =
  createContext<ReadonlyMap<EventId, readonly ShowTry[]>>(NO_LINKS_NOT_OPENED);

/**
 * Text a model wrote, drawn as Markdown (ADR-0045): a reply, its reasoning,
 * or a summary. A click on one of its links asks the agent to open it in the
 * browser, and when nothing could, a note under the text says so.
 */
export function ModelText({ text }: { text: string }) {
  const { token } = useSession();
  const notOpened = useContext(LinksNotOpenedContext);
  const [asked, setAsked] = useState<EventId>();
  const [problem, setProblem] = useState<string>();
  async function open(address: string): Promise<void> {
    const result = await sendCommand(token, { kind: "open_link", address });
    setProblem(result.ok ? undefined : result.problem);
    setAsked(result.ok ? result.events[0] : undefined);
  }
  const tries = asked === undefined ? undefined : notOpened.get(asked);
  return (
    <>
      <MarkdownView text={text} open={(address) => void open(address)} />
      {problem !== undefined && <p className="problem">{problem}</p>}
      {tries !== undefined && <p className="problem">{linkNotOpenedText(tries)}</p>}
    </>
  );
}
