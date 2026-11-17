import { type MouseEvent, type ToggleEvent, useId, useRef, useState } from "react";
import type { Command } from "../../src/core/command.ts";
import type { SessionSummary } from "../../src/core/session.ts";
import { type MenuItem, menuOrigin } from "./context-menu.ts";
import { ContextMenu, type OpenMenu } from "./context-menu.tsx";
import {
  CLOSED_SESSIONS_LABEL,
  closedSessionsText,
  DELETE_SESSION_MENU_TEXT,
  deleteSessionConfirmText,
  REOPEN_SESSION_TEXT,
  SESSION_MENU_LABEL,
  SHOW_IN_FILE_MANAGER_TEXT,
  tabNote,
  tabTitle,
} from "./text.ts";

/**
 * The closed sessions, under the strip's "Closed · N" button: a popover the
 * browser opens, closes and places against the button (`popovertarget` and
 * CSS anchor positioning; WPF: a Popup with the button as its
 * PlacementTarget), so it stands above the panels and never moves them. A
 * click on a row reopens that session and closes the list; on hover or focus
 * a row offers Show in file manager and Delete…, which asks first. A
 * right-click opens the page's own menu, drawn inside the list so the list
 * stays open under it.
 */
export function ClosedSessions({
  closed,
  now,
  send,
}: {
  closed: readonly SessionSummary[];
  now: number;
  send: (command: Command) => Promise<void>;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [deleting, setDeleting] = useState<string>();
  const [menu, setMenu] = useState<OpenMenu>();

  function reopen(session: string): void {
    ref.current?.hidePopover();
    void send({ kind: "reopen_session", session });
  }

  const show = (session: string): void => void send({ kind: "show_in_file_manager", session });

  function openMenu(event: MouseEvent<HTMLElement>, session: string): void {
    event.preventDefault();
    const where = event.currentTarget;
    const items: MenuItem[] = [
      { label: SHOW_IN_FILE_MANAGER_TEXT, choose: () => show(session) },
      { label: REOPEN_SESSION_TEXT, divided: true, choose: () => reopen(session) },
      { label: DELETE_SESSION_MENU_TEXT, choose: () => setDeleting(session) },
    ];
    const at = menuOrigin({ x: event.clientX, y: event.clientY }, where.getBoundingClientRect());
    setMenu({
      at,
      label: SESSION_MENU_LABEL,
      items,
      opener: where.querySelector("button") ?? where,
    });
  }

  // The menu inside closes too, and React passes its toggle up here; only the list's own counts.
  function toggled(event: ToggleEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget && event.newState === "closed") setDeleting(undefined);
  }

  return (
    <>
      <button type="button" className="closed-toggle" popoverTarget={id}>
        {closedSessionsText(closed.length)} {"▾"}
      </button>
      <div
        ref={ref}
        id={id}
        popover="auto"
        role="dialog"
        aria-label={CLOSED_SESSIONS_LABEL}
        className="closed-sessions"
        onToggle={toggled}
      >
        <ul>
          {closed.map((summary) => {
            const { session } = summary;
            const tab = {
              ...summary,
              kind: "saved" as const,
              open: false,
              unreadable: summary.unreadable === true,
            };
            const title = tabTitle(tab);
            return (
              <li key={session} onContextMenu={(event) => openMenu(event, session)}>
                {deleting === session ? (
                  <span className="confirm">
                    {deleteSessionConfirmText(title)}
                    <button
                      type="button"
                      onClick={() => {
                        setDeleting(undefined);
                        void send({ kind: "delete_session", session });
                      }}
                    >
                      Delete
                    </button>
                    <button type="button" onClick={() => setDeleting(undefined)}>
                      Keep it
                    </button>
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      className="reopen"
                      title={session}
                      onClick={() => reopen(session)}
                    >
                      <span className="title">{title}</span>
                      <span className="note rowline">{tabNote(tab, now)}</span>
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label={`${SHOW_IN_FILE_MANAGER_TEXT}: ${title}`}
                      title={SHOW_IN_FILE_MANAGER_TEXT}
                      onClick={() => show(session)}
                    >
                      <svg viewBox="0 0 12 12" aria-hidden="true">
                        <path d="M1.5 3h3l1 1.2h5v5.3h-9z" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label={`${DELETE_SESSION_MENU_TEXT} ${title}`}
                      title={DELETE_SESSION_MENU_TEXT}
                      onClick={() => setDeleting(session)}
                    >
                      <svg viewBox="0 0 12 12" aria-hidden="true">
                        <path d="M2 3.5h8M4.5 3.5V2h3v1.5M3 3.5l.6 7h4.8l.6-7" />
                      </svg>
                    </button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {menu !== undefined && (
          <ContextMenu
            key={`${menu.at.x},${menu.at.y}`}
            menu={menu}
            onClose={() => setMenu((current) => (current === menu ? undefined : current))}
          />
        )}
      </div>
    </>
  );
}
