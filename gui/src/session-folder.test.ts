import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { applySessionFolderEvent, folderName, NO_FOLDER } from "./session-folder.ts";

const tools = (folder: string): EventBody => ({
  kind: "tools_available",
  tools: [],
  folder,
  resultChars: 30_000,
  searchSeconds: 20,
  commandSeconds: 120,
  withheldFromCommands: [],
  secretsMasked: [],
});
const fold = (...bodies: EventBody[]) =>
  bodies
    .map((body, index): AgentEvent => ({ ...body, id: index + 1, time: 0 }))
    .reduce(applySessionFolderEvent, NO_FOLDER);

describe("applySessionFolderEvent", () => {
  test("takes the last folder the tools were recorded for, until the session begins", () => {
    expect(fold(tools("/home/a"), tools("/home/b"))).toEqual({
      folder: "/home/b",
      gone: false,
      begun: false,
    });
    expect(fold(tools("/home/b"), { kind: "session_started", session: "s", file: "/f" })).toEqual({
      folder: "/home/b",
      gone: false,
      begun: true,
    });
  });

  test("says when the session's folder could not be opened", () => {
    expect(
      fold({ kind: "session_folder_gone", session: "s", folder: "/gone", problem: "ENOENT" }),
    ).toEqual({ folder: "/gone", gone: true, begun: false });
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
