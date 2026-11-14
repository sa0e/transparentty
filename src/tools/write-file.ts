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
import type { Tool, ToolResult } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { linesOf, unifiedDiff } from "./diff.ts";
import { notAsSeen, sha256Of, textOf } from "./file-check.ts";
import type { Folder } from "./folder.ts";
import { s } from "./schema.ts";

export function createWriteFile(folder: Folder): Tool {
  return defineTool({
    name: "write_file",
    description:
      "Writes a whole file in the project folder, making it and its folders if they are not there. " +
      "A file that is there must have been read with read_file in this conversation, and be unchanged since. " +
      "Nothing under .git, and no .env file, can be written. Asks the user first.",
    input: s.object({
      path: s.string({ description: "The file, relative to the project folder" }),
      text: s.string({ description: "The whole text of the file" }),
    }),
    readOnly: false,
    async run({ path, text }, signal, context) {
      const where = await folder.resolveForWrite(path);
      if (!where.ok) return failure(where.problem);
      const { real, shown, canonical, exists } = where;
      let before: { readonly sha256: string; readonly text: string | undefined } | undefined;
      if (exists) {
        if ((await stat(real)).isDirectory()) return failure(`${shown} is a folder, not a file.`);
        const bytes = await readFile(real, { signal });
        const sha256 = sha256Of(bytes);
        const stale = notAsSeen(shown, canonical, sha256, context);
        if (stale !== undefined) return failure(stale);
        before = { sha256, text: textOf(bytes) };
      }
      signal.throwIfAborted();
      if (!exists) await mkdir(dirname(real), { recursive: true });
      await writeFile(real, text);
      const after = sha256Of(new TextEncoder().encode(text));
      const lines = linesOf(text).length;
      const said =
        before === undefined
          ? `Wrote ${shown}: a new file of ${count(lines, "line")}.`
          : `Wrote ${shown}: ${count(lines, "line")}, where there were ${count(linesOf(before.text ?? "").length, "line")}.`;
      return {
        text: said,
        failed: false,
        seen: { path: canonical, sha256: after },
        change: {
          path: canonical,
          ...(before === undefined ? {} : { before: before.sha256 }),
          after,
          diff: unifiedDiff(
            canonical,
            before === undefined ? undefined : (before.text ?? ""),
            text,
          ),
        },
      };
    },
  });
}

function count(n: number, noun: string): string {
  return `${n.toLocaleString("en")} ${noun}${n === 1 ? "" : "s"}`;
}

function failure(text: string): ToolResult {
  return { text, failed: true };
}
