/**
 * `read_file`: a text file in the folder, its lines numbered (ADR-0025,
 * decisions 2, 6 and 16). It only reads, so it runs without asking.
 *
 * What one read gives is capped twice: by lines, which the model can ask
 * for, and by characters, which the run's setting fixes. A cut result says
 * where it stopped and how to read on, so nothing is cut without a word.
 */

import { readFile, stat } from "node:fs/promises";
import { headOf } from "../core/cut.ts";
import type { Tool, ToolResult } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { sha256Of } from "./file-check.ts";
import { codeOf, type Folder, targetOf } from "./folder.ts";
import { s } from "./schema.ts";

/** The most lines one read gives, and the default. */
export const MAX_LINES = 2000;
/** A longer line is cut, so one line of minified code cannot fill a read. */
export const MAX_LINE_CHARS = 2000;
/** A larger file is refused before it is read into memory. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function createReadFile(folder: Folder, resultChars: number): Tool {
  return defineTool({
    name: "read_file",
    description:
      "Reads a text file in the project folder and gives its lines numbered from 1. " +
      "Paths are relative to the folder. A long file comes in pieces, and the result says how to read on with offset. " +
      `Lines longer than ${MAX_LINE_CHARS} characters are cut. .env files and files that are not UTF-8 text cannot be read.`,
    input: s.object({
      path: s.string({ description: "The file, relative to the project folder" }),
      offset: s.optional(
        s.integer({ minimum: 1, description: "The line to start at; the first is 1" }),
      ),
      limit: s.optional(
        s.integer({
          minimum: 1,
          maximum: MAX_LINES,
          description: `How many lines, at most ${MAX_LINES}`,
        }),
      ),
    }),
    readOnly: true,
    argument: "path",
    target: async ({ path }) => targetOf(await folder.resolve(path)),
    async run({ path, offset = 1, limit = MAX_LINES }, signal) {
      const where = await folder.resolve(path);
      if (!where.ok) return failure(where.problem);
      const { real, shown } = where;
      let facts: Awaited<ReturnType<typeof stat>>;
      try {
        facts = await stat(real);
      } catch (error) {
        return failure(`${shown} cannot be read (${codeOf(error)}).`);
      }
      if (facts.isDirectory()) return failure(`${shown} is a folder, not a file.`);
      if (facts.size > MAX_FILE_BYTES) {
        return failure(
          `${shown} is ${mebibytes(facts.size)} MiB; read_file reads files of up to 10 MiB.`,
        );
      }
      let bytes: Uint8Array;
      let text: string;
      try {
        bytes = await readFile(real, { signal });
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch (error) {
        if (signal.aborted) throw error;
        if (error instanceof TypeError)
          return failure(`${shown} is not a text file: it is not valid UTF-8.`);
        return failure(`${shown} cannot be read (${codeOf(error)}).`);
      }
      if (text.includes("\u0000"))
        return failure(`${shown} is not a text file: it holds NUL characters.`);
      // Whatever part is read, the file is seen as it is: the record the edit check reads.
      const result = numbered(shown, text, offset, limit, resultChars);
      if (result.failed) return result;
      return { ...result, seen: { path: where.canonical, sha256: sha256Of(bytes) } };
    },
  });
}

/**
 * The lines from `offset`, numbered, under a heading that says which they are,
 * as many as `limit` and `resultChars` allow, and a closing line when more remains.
 */
export function numbered(
  shown: string,
  text: string,
  offset: number,
  limit: number,
  resultChars: number,
): ToolResult {
  if (text === "") return { text: `${shown} is empty.`, failed: false };
  const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
  const total = lines.length;
  if (offset > total) {
    return failure(`${shown} has ${count(total, "line")}; offset ${offset} is past its end.`);
  }
  // Room is kept for the heading and the closing line, which are short.
  const room = resultChars - 200;
  const shownLines: string[] = [];
  let used = 0;
  let capped = false;
  for (let at = offset; at < offset + limit && at <= total; at += 1) {
    const line = `${String(at).padStart(6)}\t${cut(lines[at - 1] ?? "")}`;
    if (shownLines.length > 0 && used + line.length + 1 > room) {
      capped = true;
      break;
    }
    shownLines.push(line);
    used += line.length + 1;
  }
  const last = offset + shownLines.length - 1;
  const heading = `${shown}, ${last === offset ? `line ${offset}` : `lines ${offset}–${last}`} of ${total}:`;
  const parts = [heading, ...shownLines];
  if (last < total) {
    const why = capped
      ? `, since one read gives at most ${resultChars.toLocaleString("en")} characters`
      : "";
    parts.push(`More remains${why}: read on with offset ${last + 1}.`);
  }
  return { text: parts.join("\n"), failed: false };
}

function cut(line: string): string {
  const kept = headOf(line, MAX_LINE_CHARS);
  const more = line.length - kept.length;
  return more <= 0 ? line : `${kept}… (${count(more, "more character")} on this line)`;
}

function count(n: number, noun: string): string {
  return `${n.toLocaleString("en")} ${noun}${n === 1 ? "" : "s"}`;
}

function mebibytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

function failure(text: string): ToolResult {
  return { text, failed: true };
}
