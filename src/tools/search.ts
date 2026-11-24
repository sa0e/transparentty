/**
 * `search`: the lines in the folder's files that a regular expression
 * matches (ADR-0025, decisions 6 and 11). It only reads, so it runs without
 * asking.
 *
 * The matching runs in a worker (`search-worker.ts`), which is ended when the
 * time limit passes or the user stops the turn, so a pattern that runs away
 * cannot freeze the agent. What the worker found by then is kept, and the
 * result says the search was ended, and which lines took too long to match.
 * A file a deny rule covers is not read, and is counted by its rule (ADR-0026).
 */

import { stat } from "node:fs/promises";
import { Worker } from "node:worker_threads";
import { globToRegExp } from "../core/glob.ts";
import type { Tool, ToolResult } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { type Folder, targetOf } from "./folder.ts";
import { MAX_FILE_BYTES } from "./read-file.ts";
import { s } from "./schema.ts";
import type { Match, SearchJob, SearchNews } from "./search-worker.ts";
import { leftOutLines } from "./walk.ts";

/** The most matches one search gives. */
export const MAX_MATCHES = 500;
/** A matched line is cut here. */
export const MAX_MATCH_CHARS = 300;
/** A line that takes this long to match is reported: the engine may have given up on it. */
export const SLOW_LINE_MS = 200;

type Found = Match & { readonly path: string };

/** What came back from the worker, and how its search ended. */
type Gathered = {
  files: number;
  skipped: number;
  readonly matches: Found[];
  readonly slow: { readonly path: string; readonly line: number }[];
  /** How many files each deny rule left out. */
  readonly left: Map<string, number>;
  end: "done" | "capped" | "timeout";
};

/** @param limitMs how long a search may run before its worker is ended. */
export function createSearch(folder: Folder, resultChars: number, limitMs: number): Tool {
  return defineTool({
    name: "search",
    description:
      "Finds the lines in the project folder's text files that a JavaScript regular expression matches, " +
      "and gives each as path:line: text. Give path to search one folder or file, and glob to pick files by name. " +
      `.env files, links, and files that are not text or over 10 MiB are not searched. A search is ended after ${seconds(limitMs)}.`,
    input: s.object({
      pattern: s.string({ description: "A JavaScript regular expression, without slashes" }),
      path: s.optional(
        s.string({ description: "A folder or a file to search; the project folder if left out" }),
      ),
      glob: s.optional(
        s.string({
          description: 'Only files whose path below path matches this glob, such as "**/*.ts"',
        }),
      ),
      ignore_case: s.optional(s.boolean({ description: "Whether case is ignored" })),
    }),
    readOnly: true,
    argument: "path",
    target: async ({ path = "." }) => targetOf(await folder.resolve(path)),
    async run({ pattern, path = ".", glob, ignore_case = false }, signal, context) {
      const flags = ignore_case ? "i" : "";
      try {
        new RegExp(pattern, flags);
        if (glob !== undefined) globToRegExp(glob);
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        return failure(`The pattern or the glob cannot be used: ${why}`);
      }
      const where = await folder.resolve(path);
      if (!where.ok) return failure(where.problem);
      const facts = await stat(where.real);
      if (!facts.isFile() && !facts.isDirectory()) {
        return failure(`${where.shown} is not a regular file; search reads a file or a folder.`);
      }
      const job: SearchJob = {
        root: folder.root,
        start: where.shown,
        startLeadsTo: where.canonical,
        isFile: facts.isFile(),
        pattern,
        flags,
        ...(glob === undefined ? {} : { glob }),
        maxMatches: MAX_MATCHES,
        lineChars: MAX_MATCH_CHARS,
        slowLineMs: SLOW_LINE_MS,
        maxFileBytes: MAX_FILE_BYTES,
        hiding: context.hiding ?? [],
      };
      return report(
        await searched(job, limitMs, signal),
        `/${pattern}/${flags}`,
        limitMs,
        resultChars,
      );
    },
  });
}

/**
 * Runs the job in a worker and gathers what it tells, until it is done, the
 * time limit passes or the signal is set off; the worker is ended in every case.
 *
 * @throws the signal's reason when the turn is stopped, and the worker's error if it fails.
 */
function searched(job: SearchJob, limitMs: number, signal: AbortSignal): Promise<Gathered> {
  signal.throwIfAborted();
  const gathered: Gathered = {
    files: 0,
    skipped: 0,
    matches: [],
    slow: [],
    left: new Map(),
    end: "timeout",
  };
  const worker = new Worker(new URL("./search-worker.ts", import.meta.url), { workerData: job });
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (then: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      void worker.terminate();
      then();
    };
    const stop = (): void => settle(() => reject(signal.reason));
    const timer = setTimeout(() => settle(() => resolve(gathered)), limitMs);
    signal.addEventListener("abort", stop, { once: true });
    worker.on("message", (news: SearchNews) => {
      if (settled) return;
      if (news.kind === "file") {
        gathered.files += 1;
        for (const match of news.matches) gathered.matches.push({ path: news.path, ...match });
      } else if (news.kind === "skipped") {
        gathered.skipped += 1;
      } else if (news.kind === "hidden") {
        gathered.left.set(news.rule, (gathered.left.get(news.rule) ?? 0) + 1);
      } else if (news.kind === "slow") {
        gathered.slow.push(news);
      } else {
        gathered.end = news.capped ? "capped" : "done";
        settle(() => resolve(gathered));
      }
    });
    worker.on("error", (error) => settle(() => reject(error)));
    worker.on("exit", () =>
      settle(() => reject(new Error("The search's worker ended without an answer"))),
    );
  });
}

/** The matches as `path:line: text`, as many as fit, then a line that counts them and notes on what was missed. */
export function report(
  gathered: Gathered,
  shownPattern: string,
  limitMs: number,
  resultChars: number,
): ToolResult {
  const { matches, files, skipped, slow, left, end } = gathered;
  const room = resultChars - 600;
  const lines: string[] = [];
  let used = 0;
  for (const { path, line, text } of matches) {
    const shown = `${path}:${line}: ${text}`;
    if (used + shown.length + 1 > room) break;
    lines.push(shown);
    used += shown.length + 1;
  }
  const inFiles = new Set(matches.map(({ path }) => path)).size;
  const searchedNote = `${count(files, "file")} searched${skipped === 0 ? "" : `, ${count(skipped, "file")} passed over as not text or over 10 MiB`}`;
  const notes = [
    matches.length === 0
      ? `No line matches ${shownPattern} in the ${searchedNote}.`
      : `${count(matches.length, "match", "matches")} in ${count(inFiles, "file")}, of ${searchedNote}.`,
  ];
  if (lines.length < matches.length) {
    notes.push(
      `Only the first ${lines.length.toLocaleString("en")} fit in one result; narrow the pattern or the path.`,
    );
  } else if (end === "capped") {
    notes.push(`Only the first ${MAX_MATCHES} matches are given; narrow the pattern or the path.`);
  }
  if (end === "timeout") {
    notes.push(
      `The search took longer than ${seconds(limitMs)} and was ended; what it found by then is above. Use a simpler pattern or a narrower path.`,
    );
  }
  const [first] = slow;
  if (first !== undefined) {
    notes.push(
      `${count(slow.length, "line")} took too long to match, and any match on ${slow.length === 1 ? "it" : "them"} was missed; the first is ${first.path}:${first.line}.`,
    );
  }
  notes.push(...leftOutLines(left, (n) => `${count(n, "file")} ${n === 1 ? "was" : "were"}`));
  return { text: [...lines, ...notes].join("\n"), failed: false };
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
}

function seconds(ms: number): string {
  const value = ms / 1000;
  return `${value.toLocaleString("en")} ${value === 1 ? "second" : "seconds"}`;
}

function failure(text: string): ToolResult {
  return { text, failed: true };
}
