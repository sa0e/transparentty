/**
 * `write_file`: writes a whole file in the folder, making it and its folders
 * if they are not there (ADR-0025, decisions 4 and 6). It changes a file, so
 * it asks the user first.
 *
 * A file that is there must be as this conversation last read or wrote it,
 * so a write never replaces what the model has not seen. A new file needs no
 * read. The diff goes in the log, not to the model.
 */

import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { FileChange, RunContext, Tool } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { linesOf, unifiedDiff } from "./diff.ts";
import { inEndingsOf, notAFile, notAsSeen, sha256Of, textOf } from "./file-check.ts";
import { type Folder, targetOf } from "./folder.ts";
import { s } from "./schema.ts";

/** What a write would do, once every check has passed: where, whether a file is there, and the change. */
type Plan = {
  readonly real: string;
  readonly exists: boolean;
  /** What is written: the model's text, in the file's own line endings when it is there (ADR-0058). */
  readonly text: string;
  readonly change: FileChange;
  /** What it does, as "notes.txt: 1 line, where there were 3 lines". */
  readonly said: string;
};

export function createWriteFile(folder: Folder): Tool {
  /** Every check of a write, and the change it would make, without writing: the preview, and the run's first half. */
  async function plan(
    { path, text: given }: { readonly path: string; readonly text: string },
    signal: AbortSignal,
    context: RunContext,
  ): Promise<Plan | { readonly failed: string }> {
    const where = await folder.resolveForWrite(path);
    if (!where.ok) return { failed: where.problem };
    const { real, shown, canonical, exists } = where;
    let before: { readonly sha256: string; readonly text: string | undefined } | undefined;
    if (exists) {
      const kind = notAFile(await stat(real), shown);
      if (kind !== undefined) return { failed: kind };
      const bytes = await readFile(real, { signal });
      const sha256 = sha256Of(bytes);
      const stale = notAsSeen(shown, canonical, sha256, context);
      if (stale !== undefined) return { failed: stale };
      before = { sha256, text: textOf(bytes) };
    }
    const text = before?.text === undefined ? given : inEndingsOf(before.text, given);
    const kept = text === given ? "" : " It keeps the file's \\r\\n line endings.";
    const lines = count(linesOf(text).length, "line");
    return {
      real,
      exists,
      text,
      change: {
        path: canonical,
        ...(before === undefined ? {} : { before: before.sha256 }),
        after: sha256Of(new TextEncoder().encode(text)),
        diff: unifiedDiff(canonical, before === undefined ? undefined : (before.text ?? ""), text),
      },
      said:
        before === undefined
          ? `${shown}: a new file of ${lines}.`
          : `${shown}: ${lines}, where there were ${count(linesOf(before.text ?? "").length, "line")}.${kept}`,
    };
  }

  return defineTool({
    name: "write_file",
    description:
      "Writes a whole file in the project folder, making it and its folders if they are not there. " +
      "A file that is there must have been read with read_file in this conversation, and be unchanged since. " +
      "Nothing under .git or .transparentty, and no .env file, can be written. Asks the user first.",
    input: s.object({
      path: s.string({ description: "The file, relative to the project folder" }),
      text: s.string({ description: "The whole text of the file" }),
    }),
    readOnly: false,
    argument: "path",
    target: async ({ path }) => targetOf(await folder.resolveForWrite(path)),
    async preview(input, signal, context) {
      const planned = await plan(input, signal, context);
      if ("failed" in planned) return { ok: false, text: planned.failed };
      return { ok: true, preview: { summary: `Writes ${planned.said}`, change: planned.change } };
    },
    async run(input, signal, context) {
      const planned = await plan(input, signal, context);
      if ("failed" in planned) return { text: planned.failed, failed: true };
      signal.throwIfAborted();
      if (!planned.exists) await mkdir(dirname(planned.real), { recursive: true });
      await writeFile(planned.real, planned.text);
      const { path, after } = planned.change;
      return {
        text: `Wrote ${planned.said}`,
        failed: false,
        seen: { path, sha256: after },
        change: planned.change,
      };
    },
  });
}

function count(n: number, noun: string): string {
  return `${n.toLocaleString("en")} ${noun}${n === 1 ? "" : "s"}`;
}
