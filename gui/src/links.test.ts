import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import { applyLinkEvent, NO_LINKS_NOT_OPENED } from "./links.ts";

const tried = { program: "xdg-open", args: ["https://example.com/"] };
const tries = [{ ...tried, exit: 4 }];
const events: AgentEvent[] = [
  { id: 1, time: 0, kind: "link_open_asked", address: "https://example.com/" },
  { id: 2, time: 0, parent: 1, kind: "link_not_opened", tries },
  { id: 3, time: 0, kind: "link_open_asked", address: "https://example.org/" },
  { id: 4, time: 0, parent: 3, kind: "link_opened", tries: [{ ...tried, exit: 0 }] },
];

describe("applyLinkEvent", () => {
  test("keeps only the links nothing could open, by the asking's id", () => {
    const notOpened = events.reduce(applyLinkEvent, NO_LINKS_NOT_OPENED);
    expect([...notOpened]).toEqual([[1, tries]]);
  });
});
