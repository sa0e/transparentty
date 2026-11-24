/**
 * `list_files`: the paths in the folder that a glob picks (ADR-0025,
 * decisions 6 and 11). It only reads names, so it runs without asking.
 *
 * Paths come sorted, relative to the folder, a folder ending in `/` and a
 * link marked as one. A `.env` file is listed by name; reading it is what
 * the deny list refuses. A path a deny rule covers is left out, and counted
 * by its rule (ADR-0026).
 */

import { stat } from "node:fs/promises";
import { relative } from "node:path";
import { globToRegExp } from "../core/glob.ts";
import { hiderOf } from "../core/rules.ts";
import type { Tool, ToolResult } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { type Folder, targetOf } from "./folder.ts";
import { s } from "./schema.ts";
import { type Entry, leadsTo, leftOutLines, walk } from "./walk.ts";

/** The most paths one listing gives; the rest are counted. */
export const MAX_PATHS = 1000;

export function createListFiles(folder: Folder, resultChars: number): Tool {
  return defineTool({
    name: "list_files",
    description:
      "Lists the paths in the project folder that a glob matches, sorted, relative to the folder. " +
      "* matches within one folder, ** across folders, ? one character, {a,b} either. " +
      "A folder ends in /. .git and node_modules are not listed, and links are not entered. " +
      'Use "*" for the top of the folder and "**/*.ts" for every TypeScript file.',
    input: s.object({
      pattern: s.string({ description: "A glob, matched against each path below path" }),
      path: s.optional(
        s.string({ description: "The folder to list in; the project folder if left out" }),
      ),
    }),
    readOnly: true,
    argument: "path",
    target: async ({ path = "." }) => targetOf(await folder.resolve(path)),
    async run({ pattern, path = "." }, signal, context) {
      let glob: RegExp;
      try {
        glob = globToRegExp(pattern);
      } catch (error) {
        return failure(error instanceof SyntaxError ? error.message : String(error));
      }
      const where = await folder.resolve(path);
      if (!where.ok) return failure(where.problem);
      const facts = await stat(where.real);
      if (!facts.isDirectory()) {
        return failure(
          facts.isFile()
            ? `${where.shown} is a file; list_files lists a folder. Read it with read_file.`
            : `${where.shown} is not a regular file; list_files lists a folder.`,
        );
      }
      const hidden = hiderOf(context.hiding ?? []);
      const found: string[] = [];
      const left = new Map<string, number>();
      for await (const entry of walk(folder.root, where.shown, signal)) {
        const below = where.shown === "." ? entry.path : relative(where.shown, entry.path);
        if (!glob.test(below)) continue;
        const rule = hidden(leadsTo(where.canonical, below));
        if (rule === undefined) found.push(shownAs(entry));
        else left.set(rule, (left.get(rule) ?? 0) + 1);
      }
      return listing(found, pattern, resultChars, left);
    },
  });
}

/**
 * The paths, as many as fit, and a closing line that counts them and says
 * what was left out: by the cap, and by each deny rule, with its count.
 */
export function listing(
  found: readonly string[],
  pattern: string,
  resultChars: number,
  left: ReadonlyMap<string, number> = new Map(),
): ToolResult {
  const quoted = JSON.stringify(pattern);
  const ruled = leftOutLines(
    left,
    (n) => `${n.toLocaleString("en")} ${n === 1 ? "path that matches is" : "paths that match are"}`,
  );
  if (found.length === 0) {
    return {
      text: ruled.length === 0 ? `No path matches ${quoted}.` : ruled.join("\n"),
      failed: false,
    };
  }
  const room = resultChars - 200;
  const shown: string[] = [];
  let used = 0;
  for (const path of found) {
    if (shown.length === MAX_PATHS || used + path.length + 1 > room) break;
    shown.push(path);
    used += path.length + 1;
  }
  const total = `${found.length.toLocaleString("en")} ${found.length === 1 ? "path matches" : "paths match"} ${quoted}.`;
  const rest =
    shown.length === found.length
      ? ""
      : ` Only the first ${shown.length.toLocaleString("en")} are listed; narrow the pattern or the path.`;
  return { text: [...shown, total + rest, ...ruled].join("\n"), failed: false };
}

/** A folder ends in `/`, and a link says it is one, since neither is a file to read. */
function shownAs({ path, kind }: Entry): string {
  if (kind === "folder") return `${path}/`;
  return kind === "link" ? `${path} (a link)` : path;
}

function failure(text: string): ToolResult {
  return { text, failed: true };
}
