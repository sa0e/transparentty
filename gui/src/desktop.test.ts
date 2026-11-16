import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import { applyFolderEvent, desktopOf, folderName } from "./desktop.ts";

describe("desktopOf", () => {
  const bridge = {
    minimize: () => {},
    toggleMaximize: () => {},
    close: () => {},
    openFolder: () => {},
    onMaximized: () => {},
  };

  test("finds the shell's bridge in the desktop window", () => {
    expect(desktopOf({ desktop: bridge })).toBe(bridge);
  });

  test("finds none in a browser tab, or in anything that is not the whole bridge", () => {
    expect(desktopOf({})).toBeUndefined();
    expect(desktopOf({ desktop: "yes" })).toBeUndefined();
    expect(desktopOf({ desktop: { ...bridge, close: "no" } })).toBeUndefined();
  });
});

describe("applyFolderEvent", () => {
  const tools: AgentEvent = {
    id: 3,
    time: 0,
    kind: "tools_available",
    tools: [],
    folder: "/home/someone/project",
    resultChars: 30_000,
    searchSeconds: 20,
    commandSeconds: 120,
    withheldFromCommands: [],
    secretsMasked: [],
  };

  test("takes the folder the agent records with its tools, and keeps it through other events", () => {
    const folder = applyFolderEvent(undefined, tools);
    expect(folder).toBe("/home/someone/project");
    const other: AgentEvent = { id: 4, time: 0, kind: "session_deleted", session: "s", file: "/f" };
    expect(applyFolderEvent(folder, other)).toBe("/home/someone/project");
  });
});

describe("folderName", () => {
  test("is the last part of the path, on any system", () => {
    expect(folderName("/home/someone/Projects/transparentty")).toBe("transparentty");
    expect(folderName("/home/someone/project/")).toBe("project");
    expect(folderName(String.raw`C:\Users\me\work`)).toBe("work");
    expect(folderName("/")).toBe("/");
  });
});
