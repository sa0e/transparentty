/**
 * Opens a web address in the system's browser (ADR-0045, increment 2): the
 * second thing the agent asks the desktop for itself, as it shows a file
 * (ADR-0033). One program, run without a shell and without the agent's
 * keys; the caller records the try. The address was checked by `webAddress`,
 * so it starts with `http` and holds no space: one argument, never an option.
 */

import type { ShowTry } from "../core/agent-event.ts";
import { type Attempt, type AttemptRunner, inTurn } from "./file-manager.ts";

/** The program that opens an address on a system, as `process.platform` names it. */
export function addressAttemptsFor(platform: string, address: string): Attempt[] {
  switch (platform) {
    case "darwin":
      return [{ program: "open", args: [address], selects: false }];
    case "win32":
      // Explorer hands a web address to the default browser, and ends with 1 even when it worked.
      return [{ program: "explorer", args: [address], selects: false, anyExit: true }];
    default:
      return [{ program: "xdg-open", args: [address], selects: false }];
  }
}

/** Opens the address; `opened` is false when no program took it, and `tries` says how each ended. */
export async function openAddress(
  address: string,
  platform: string,
  run: AttemptRunner,
): Promise<{ readonly opened: boolean; readonly tries: readonly ShowTry[] }> {
  const { tries, selected } = await inTurn(addressAttemptsFor(platform, address), run);
  return { opened: selected !== undefined, tries };
}
