/**
 * The one thing the page gets from the shell (ADR-0033, increment 3b): an
 * object on `window`, `desktop`, with the window's own buttons, since the
 * window has no title bar of the system's. It runs before the page's code, in
 * a world of its own; the page gets no Node and nothing else of Electron.
 */

import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("desktop", {
  minimize: (): void => ipcRenderer.send("window:minimize"),
  toggleMaximize: (): void => ipcRenderer.send("window:toggle-maximize"),
  close: (): void => ipcRenderer.send("window:close"),
  /** Shows the system's folder dialog; the folder chosen, or `undefined` when none was. */
  chooseFolder: (): Promise<string | undefined> => ipcRenderer.invoke("window:choose-folder"),
  /**
   * Calls `listener` with whether the window is maximized, now and whenever
   * that changes; gives back the function that stops calling it.
   */
  onMaximized: (listener: (maximized: boolean) => void): (() => void) => {
    const heard = (_event: unknown, maximized: unknown): void => listener(maximized === true);
    ipcRenderer.on("window:maximized", heard);
    ipcRenderer.send("window:ask-maximized");
    return () => {
      ipcRenderer.removeListener("window:maximized", heard);
    };
  },
});
