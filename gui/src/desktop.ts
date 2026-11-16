/**
 * What the page knows of the desktop window (ADR-0033, increment 3b). In the
 * window the shell gives the page one object, `window.desktop`, with the
 * window's own buttons, since there is no title bar of the system's; in a
 * browser tab there is none, and the page draws no window buttons.
 */

import type { AgentEvent } from "../../src/core/agent-event.ts";

/** The window's buttons, as the shell's bridge gives them. */
export type DesktopBridge = {
  minimize(): void;
  toggleMaximize(): void;
  close(): void;
  /** Shows the folder dialog; a folder chosen starts the agent again there, and the page with it. */
  openFolder(): void;
  /** Calls `listener` with whether the window is maximized, now and whenever that changes. */
  onMaximized(listener: (maximized: boolean) => void): void;
};

/** The bridge on `scope`, `window` in the page, when it is the shell's; `undefined` in a browser tab. */
export function desktopOf(scope: object): DesktopBridge | undefined {
  const bridge: unknown = (scope as { desktop?: unknown }).desktop;
  if (typeof bridge !== "object" || bridge === null) return undefined;
  const { minimize, toggleMaximize, close, openFolder, onMaximized } = bridge as Record<
    string,
    unknown
  >;
  const all = [minimize, toggleMaximize, close, openFolder, onMaximized];
  return all.every((part) => typeof part === "function") ? (bridge as DesktopBridge) : undefined;
}

/** A folder's own name, the last part of its path: the bar shows it, and the whole path in its tooltip. */
export function folderName(folder: string): string {
  return (
    folder
      .split(/[\\/]/)
      .filter((part) => part !== "")
      .at(-1) ?? folder
  );
}

/** The folder the agent works in, which it records with its tools; `undefined` until it has. */
export function applyFolderEvent(
  folder: string | undefined,
  event: AgentEvent,
): string | undefined {
  return event.kind === "tools_available" ? event.folder : folder;
}
