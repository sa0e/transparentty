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
import type { FileChange, RunContext, Tool } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { linesChanged, unifiedDiff } from "./diff.ts";
import { inEndingsOf, notAFile, notAsSeen, sha256Of, textOf } from "./file-check.ts";
import { type Folder, targetOf } from "./folder.ts";
import { MAX_FILE_BYTES } from "./read-file.ts";
import { s } from "./schema.ts";

/** An edit's input, as its check gives it. */
type EditInput = {
  readonly path: string;
  readonly old_text: string;
  readonly new_text: string;
  readonly replace_all?: boolean;
};

/** What an edit would do, once every check has passed: the file, its new text, and the change. */
type Plan = {
  readonly real: string;
  readonly edited: string;
  readonly change: FileChange;
  /** Where, as "notes.txt at line 1: 1 line removed, 1 added". */
  readonly said: string;
};

export function createEditFile(folder: Folder): Tool {
  /**
   * Every check of an edit, and what it would write, without writing: the
   * preview is this, and the run is this and the write, so what the user
   * is shown before Allow is what is checked again after it.
   */
  async function plan(
    { path, old_text: old, new_text: replacement, replace_all = false }: EditInput,
    signal: AbortSignal,
    context: RunContext,
  ): Promise<Plan | { readonly failed: string }> {
    if (old === "") return { failed: "old_text is empty. To write a whole file, use write_file." };
    if (old === replacement) {
      return { failed: "old_text and new_text are the same, so nothing would change." };
    }
    const where = await folder.resolveForWrite(path);
    if (!where.ok) return { failed: where.problem };
    const { real, shown, canonical } = where;
    if (!where.exists)
      return { failed: `There is nothing at ${shown}. write_file makes a new file.` };
    const facts = await stat(real);
    const kind = notAFile(facts, shown);
    if (kind !== undefined) return { failed: kind };
    if (facts.size > MAX_FILE_BYTES) {
      return { failed: `${shown} is larger than 10 MiB; edit_file edits files up to 10 MiB.` };
    }
    const bytes = await readFile(real, { signal });
    const before = sha256Of(bytes);
    const stale = notAsSeen(shown, canonical, before, context);
    if (stale !== undefined) return { failed: stale };
    const text = textOf(bytes);
    if (text === undefined) return { failed: `${shown} is not a text file.` };
    // In a file that ends its lines with \r\n, the model's \n means the file's ending; a file of both may hold it as given.
    const converted = { find: inEndingsOf(text, old), put: inEndingsOf(text, replacement) };
    const { find, put } = text.includes(converted.find)
      ? converted
      : { find: old, put: replacement };
    const kept =
      find !== old || put !== replacement ? " It keeps the file's \\r\\n line endings." : "";
    const places = text.split(find).length - 1;
    if (places === 0) return { failed: `The text to replace is not in ${shown}.${hintFor(old)}` };
    if (places > 1 && !replace_all) {
      return {
        failed: `The text to replace appears ${places} times in ${shown}. Give more of the text around it, so that it appears once, or set replace_all.`,
      };
    }
    const edited = replace_all ? text.split(find).join(put) : text.replace(find, () => put);
    const after = sha256Of(new TextEncoder().encode(edited));
    const diff = unifiedDiff(canonical, text, edited);
    const line = text.slice(0, text.indexOf(find)).split("\n").length;
    const { added, removed } = linesChanged(diff);
    const place =
      replace_all && places > 1
        ? `in ${places} places, the first at line ${line}`
        : `at line ${line}`;
    return {
      real,
      edited,
      change: { path: canonical, before, after, diff },
      said: `${shown} ${place}: ${count(removed, "line")} removed, ${added.toLocaleString("en")} added.${kept}`,
    };
  }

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
    argument: "path",
    target: async ({ path }) => targetOf(await folder.resolveForWrite(path)),
    async preview(input, signal, context) {
      const planned = await plan(input, signal, context);
      if ("failed" in planned) return { ok: false, text: planned.failed };
      return { ok: true, preview: { summary: `Edits ${planned.said}`, change: planned.change } };
    },
    async run(input, signal, context) {
      const planned = await plan(input, signal, context);
      if ("failed" in planned) return { text: planned.failed, failed: true };
      signal.throwIfAborted();
      await writeFile(planned.real, planned.edited);
      const { path, after } = planned.change;
      return {
        text: `Edited ${planned.said}`,
        failed: false,
        seen: { path, sha256: after },
        change: planned.change,
      };
    },
  });
}

/** Why a text the model gave may not be found: line numbers copied from a read. */
function hintFor(old: string): string {
  return /^\s*\d+\t/m.test(old) ? " Leave out the line numbers read_file shows." : "";
}

function count(n: number, noun: string): string {
  return `${n.toLocaleString("en")} ${noun}${n === 1 ? "" : "s"}`;
}
