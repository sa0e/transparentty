/**
 * `edit_file`: replaces text in a file of the folder (ADR-0025, decisions 4
 * and 6). It changes the file, so it asks the user first.
 *
 * The text to replace must appear exactly once, unless `replace_all` is set
 * (the owner's choice), and the file must be as this conversation last read
 * or wrote it. The result says where the change landed; the diff goes in the
 * log, not to the model.
 */

import { readFile, stat, writeFile } from "node:fs/promises";
import type { Tool, ToolResult } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { linesChanged, unifiedDiff } from "./diff.ts";
import { notAsSeen, sha256Of, textOf } from "./file-check.ts";
import type { Folder } from "./folder.ts";
import { MAX_FILE_BYTES } from "./read-file.ts";
import { s } from "./schema.ts";

export function createEditFile(folder: Folder): Tool {
  return defineTool({
    name: "edit_file",
    description:
      "Replaces text in a file in the project folder. old_text must appear in the file exactly once, unless replace_all is set: " +
      "give enough of the text around it to make it unique, and leave out the line numbers read_file shows. " +
      "The file must have been read with read_file in this conversation, and be unchanged since. Asks the user first.",
    input: s.object({
      path: s.string({ description: "The file, relative to the project folder" }),
      old_text: s.string({ description: "The text to replace, exactly as it is in the file" }),
      new_text: s.string({ description: "The text to put in its place" }),
      replace_all: s.optional(s.boolean({ description: "Replace every place old_text appears" })),
    }),
    readOnly: false,
    async run(
      { path, old_text: old, new_text: replacement, replace_all = false },
      signal,
      context,
    ) {
      if (old === "") return failure("old_text is empty. To write a whole file, use write_file.");
      if (old === replacement)
        return failure("old_text and new_text are the same, so nothing would change.");
      const where = await folder.resolveForWrite(path);
      if (!where.ok) return failure(where.problem);
      const { real, shown, canonical } = where;
      if (!where.exists)
        return failure(`There is nothing at ${shown}. write_file makes a new file.`);
      const facts = await stat(real);
      if (facts.isDirectory()) return failure(`${shown} is a folder, not a file.`);
      if (facts.size > MAX_FILE_BYTES)
        return failure(`${shown} is larger than 10 MiB; edit_file edits files up to 10 MiB.`);
      const bytes = await readFile(real, { signal });
      const before = sha256Of(bytes);
      const stale = notAsSeen(shown, canonical, before, context);
      if (stale !== undefined) return failure(stale);
      const text = textOf(bytes);
      if (text === undefined) return failure(`${shown} is not a text file.`);
      const places = text.split(old).length - 1;
      if (places === 0)
        return failure(`The text to replace is not in ${shown}.${hintFor(text, old)}`);
      if (places > 1 && !replace_all) {
        return failure(
          `The text to replace appears ${places} times in ${shown}. Give more of the text around it, so that it appears once, or set replace_all.`,
        );
      }
      const edited = replace_all
        ? text.split(old).join(replacement)
        : text.replace(old, () => replacement);
      signal.throwIfAborted();
      await writeFile(real, edited);
      const after = sha256Of(new TextEncoder().encode(edited));
      const diff = unifiedDiff(canonical, text, edited);
      const line = text.slice(0, text.indexOf(old)).split("\n").length;
      const { added, removed } = linesChanged(diff);
      const place =
        replace_all && places > 1
          ? `in ${places} places, the first at line ${line}`
          : `at line ${line}`;
      return {
        text: `Edited ${shown} ${place}: ${count(removed, "line")} removed, ${added.toLocaleString("en")} added.`,
        failed: false,
        seen: { path: canonical, sha256: after },
        change: { path: canonical, before, after, diff },
      };
    },
  });
}

/** Why a text the model gave may not be found: line numbers copied from a read, or line endings. */
function hintFor(text: string, old: string): string {
  if (/^\s*\d+\t/m.test(old)) return " Leave out the line numbers read_file shows.";
  if (text.includes("\r\n") && !old.includes("\r")) {
    return " The file ends its lines with \\r\\n, and the text to replace does not.";
  }
  return "";
}

function count(n: number, noun: string): string {
  return `${n.toLocaleString("en")} ${noun}${n === 1 ? "" : "s"}`;
}

function failure(text: string): ToolResult {
  return { text, failed: true };
}
