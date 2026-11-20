import type { Tool } from "../core/tool.ts";
import { createAskUser } from "./ask-user.ts";
import { createClock } from "./clock.ts";
import { createDelegate, type ListedProfile } from "./delegate.ts";
import { createEditFile } from "./edit-file.ts";
import type { Folder } from "./folder.ts";
import { createListFiles } from "./list-files.ts";
import { createMessageSubagent } from "./message-subagent.ts";
import { createReadFile } from "./read-file.ts";
import { createRemember } from "./remember.ts";
import { createRunCommand } from "./run-command.ts";
import { createSearch } from "./search.ts";
import { createTimer } from "./timer.ts";
import { createUpdatePlan } from "./update-plan.ts";
import { createWriteFile } from "./write-file.ts";

/**
 * What the tools need from outside: the time, a wait that a stop ends early,
 * the folder the file tools work in, the most characters one of their
 * results holds, and how long a search may run.
 */
export type ToolNeeds = {
  readonly now: () => Date;
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly folder: Folder;
  readonly resultChars: number;
  readonly searchSeconds: number;
  /** What a command runs with: the environment, without the program's own variables, and its limits. */
  readonly commands: {
    readonly env: Readonly<Record<string, string>>;
    readonly seconds: number;
    readonly maxSeconds: number;
  };
  /** The profiles a boss may start a subagent as, listed in `delegate`'s description (ADR-0039); none when not given. */
  readonly profiles?: readonly ListedProfile[];
};

/**
 * The tools that ask the user first: those that do not only read, but for
 * `remember`, which writes its agent's memory alone. A profile names these in
 * its rules (ADR-0046); the tools' test keeps the list true.
 */
export const ASKS_FIRST: readonly string[] = ["edit_file", "write_file", "run_command"];

/** Every tool the run offers, in the order offered. `main.ts` wires them in with the loop. */
export function createTools(needs: ToolNeeds): readonly Tool[] {
  const { now, wait, folder, resultChars, searchSeconds, commands, profiles = [] } = needs;
  return [
    createClock(now),
    createTimer(wait),
    createReadFile(folder, resultChars),
    createListFiles(folder, resultChars),
    createSearch(folder, resultChars, searchSeconds * 1000),
    createEditFile(folder),
    createWriteFile(folder),
    createRunCommand({
      folder,
      env: commands.env,
      defaultMs: commands.seconds * 1000,
      maxSeconds: commands.maxSeconds,
      resultChars,
    }),
    createRemember(),
    createAskUser(),
    createUpdatePlan(),
    createDelegate(profiles),
    createMessageSubagent(),
  ];
}
