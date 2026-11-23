/**
 * What the page knows of the desktop window (ADR-0033, increment 3b). In the
 * window the shell gives the page one object, `window.desktop`, with the
 * window's own buttons, since there is no title bar of the system's; in a
 * browser tab there is none, and the page draws no window buttons.
 */

/** The window's buttons, as the shell's bridge gives them. */
export type DesktopBridge = {
  minimize(): void;
  toggleMaximize(): void;
  close(): void;
  /** Shows the system's folder dialog: the folder chosen, or `undefined` when none was (ADR-0034). */
  chooseFolder(): Promise<string | undefined>;
  /**
   * Calls `listener` with whether the window is maximized, now and whenever
   * that changes; gives back the function that stops calling it.
   */
  onMaximized(listener: (maximized: boolean) => void): () => void;
};

/** The bridge on `scope`, `window` in the page, when it is the shell's; `undefined` in a browser tab. */
export function desktopOf(scope: object): DesktopBridge | undefined {
  const bridge: unknown = (scope as { desktop?: unknown }).desktop;
  if (typeof bridge !== "object" || bridge === null) return undefined;
  const { minimize, toggleMaximize, close, chooseFolder, onMaximized } = bridge as Record<
    string,
    unknown
  >;
  const all = [minimize, toggleMaximize, close, chooseFolder, onMaximized];
  return all.every((part) => typeof part === "function") ? (bridge as DesktopBridge) : undefined;
}
