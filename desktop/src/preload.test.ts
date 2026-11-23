import { describe, expect, mock, test } from "bun:test";
import { EventEmitter } from "node:events";

/** What the preload hands the page, caught from a stand-in for Electron. */
const exposed = new Map<string, unknown>();
/** The channels the preload sent to the shell, in order. */
const sent: string[] = [];
const ipcRenderer = Object.assign(new EventEmitter(), {
  send: (channel: string): void => {
    sent.push(channel);
  },
});
mock.module("electron", () => ({
  contextBridge: { exposeInMainWorld: (name: string, api: unknown) => exposed.set(name, api) },
  ipcRenderer,
}));
await import("./preload.ts");

type Watch = { onMaximized(listener: (maximized: boolean) => void): unknown };

describe("the bridge's onMaximized", () => {
  test("asks the shell, tells the listener, and gives back the function that stops it", () => {
    const { onMaximized } = exposed.get("desktop") as Watch;
    const heard: boolean[] = [];
    const stop = onMaximized((maximized) => heard.push(maximized));
    expect(sent).toEqual(["window:ask-maximized"]);
    ipcRenderer.emit("window:maximized", {}, true);
    expect(heard).toEqual([true]);
    expect(stop).toBeInstanceOf(Function);
    (stop as () => void)();
    expect(ipcRenderer.listenerCount("window:maximized")).toBe(0);
    ipcRenderer.emit("window:maximized", {}, false);
    expect(heard).toEqual([true]);
  });
});
