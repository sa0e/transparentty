/** Opening an address: the programs checked as data, and what came of them with a stand-in runner. No browser is ever called. */

import { describe, expect, test } from "bun:test";
import type { ShowTry } from "../core/agent-event.ts";
import { addressAttemptsFor, openAddress } from "./browser.ts";

const ADDRESS = "https://example.com/klondike";

describe("addressAttemptsFor", () => {
  test("hands the address, as one argument, to each system's opener", () => {
    expect(addressAttemptsFor("linux", ADDRESS)).toEqual([
      { program: "xdg-open", args: [ADDRESS], selects: false },
    ]);
    expect(addressAttemptsFor("darwin", ADDRESS)).toEqual([
      { program: "open", args: [ADDRESS], selects: false },
    ]);
    expect(addressAttemptsFor("win32", ADDRESS)).toEqual([
      { program: "explorer", args: [ADDRESS], selects: false, anyExit: true },
    ]);
  });
});

describe("openAddress", () => {
  test("says it was opened when the program ended well", async () => {
    const tried: ShowTry = { program: "xdg-open", args: [ADDRESS], exit: 0 };
    expect(await openAddress(ADDRESS, "linux", async () => tried)).toEqual({
      opened: true,
      tries: [tried],
    });
  });

  test("says it was not opened, with how the program ended, when it did not", async () => {
    const tried: ShowTry = { program: "xdg-open", args: [ADDRESS], exit: 4, problem: "no method" };
    expect(await openAddress(ADDRESS, "linux", async () => tried)).toEqual({
      opened: false,
      tries: [tried],
    });
  });
});
