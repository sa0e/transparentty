/**
 * The folder the open session works in, as its log says (ADR-0034): the last
 * folder its tools were recorded for, whether that folder could not be
 * opened, and whether the session has begun, which fixes the folder; or
 * that it is a chat, which has none (ADR-0054). Pure, like the other view
 * models.
 */

import type { AgentEvent, EventId, ShowTry } from "../../src/core/agent-event.ts";

export type SessionFolder = {
  readonly folder?: string;
  /** The folder could not be opened: the session is there to be read. */
  readonly gone: boolean;
  /** The session has its first conversation, so its folder is fixed. */
  readonly begun: boolean;
  /** It is a chat: no folder, no tools, no rules (ADR-0054). */
  readonly chat: boolean;
};

export const NO_FOLDER: SessionFolder = { gone: false, begun: false, chat: false };

export function applySessionFolderEvent(state: SessionFolder, event: AgentEvent): SessionFolder {
  switch (event.kind) {
    case "tools_available":
      return { ...state, folder: event.folder, gone: false };
    case "session_folder_gone":
      return { ...state, folder: event.folder, gone: true };
    case "session_started":
      return { ...state, begun: true };
    case "chat_opened":
      return { ...state, chat: true };
    default:
      return state;
  }
}

export const NO_FOLDERS_NOT_OPENED: ReadonlyMap<EventId, readonly ShowTry[]> = new Map();

/**
 * What came of the askings to open the folder in the file manager (ADR-0033,
 * decision 5): only the ones nothing could open, by the asking's id, so the
 * page can say so of its own. An opened folder needs no word: its window shows it.
 */
export function applyFolderOpenEvent(
  notOpened: ReadonlyMap<EventId, readonly ShowTry[]>,
  event: AgentEvent,
): ReadonlyMap<EventId, readonly ShowTry[]> {
  if (event.kind !== "folder_not_opened" || event.parent === undefined) return notOpened;
  return new Map(notOpened).set(event.parent, event.tries);
}

/** A folder's own name, the last part of its path; the whole path goes in a tooltip. */
export function folderName(folder: string): string {
  return (
    folder
      .split(/[\\/]/)
      .filter((part) => part !== "")
      .at(-1) ?? folder
  );
}
