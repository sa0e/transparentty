import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import {
  applyFolderOpenEvent,
  applySessionFolderEvent,
  folderName,
  NO_FOLDER,
  NO_FOLDERS_NOT_OPENED,
} from "./session-folder.ts";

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
      chat: false,
    });
    expect(fold(tools("/home/b"), { kind: "session_started", session: "s", file: "/f" })).toEqual({
      folder: "/home/b",
      gone: false,
      begun: true,
      chat: false,
    });
  });

  test("says when the session's folder could not be opened", () => {
    expect(
      fold({ kind: "session_folder_gone", session: "s", folder: "/gone", problem: "ENOENT" }),
    ).toEqual({ folder: "/gone", gone: true, begun: false, chat: false });
  });

  test("says when the session is a chat, which names no folder (ADR-0053)", () => {
    expect(fold({ kind: "chat_opened", session: "s" })).toEqual({
      gone: false,
      begun: false,
      chat: true,
    });
  });
});

describe("applyFolderOpenEvent", () => {
  test("keeps the tries of each asking nothing could open, by the asking's id, and no opened one", () => {
    const tries = [{ program: "xdg-open", args: ["/home/a"], problem: "ENOENT" }];
    const events: AgentEvent[] = [
      { kind: "folder_open_asked", session: "s", folder: "/home/a", id: 1, time: 0 },
      { kind: "folder_opened", tries: [], id: 2, time: 0, parent: 1 },
      { kind: "folder_open_asked", session: "s", folder: "/home/a", id: 3, time: 0 },
      { kind: "folder_not_opened", tries, id: 4, time: 0, parent: 3 },
    ];
    expect([...events.reduce(applyFolderOpenEvent, NO_FOLDERS_NOT_OPENED)]).toEqual([[3, tries]]);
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
