/**
 * The part of `search` that runs in a worker: a regular expression from the
 * model can run for a long time on one line, and only a worker can be ended
 * while it does (the owner's choice, increment 2 of Milestone 6).
 *
 * It sends what it finds file by file, so that what was found before the
 * worker is ended is already with the tool. It also reports each line that
 * took long to match: the engine gives up on such a line after about 250 ms
 * and says it holds no match, which may be wrong.
 */

import { readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { headOf } from "../core/cut.ts";
import { globToRegExp } from "../core/glob.ts";
import { type Hiding, hiderOf } from "../core/rules.ts";
import { isDenied } from "./folder.ts";
import { leadsTo, walk } from "./walk.ts";

/** What the tool asks of the worker. */
export type SearchJob = {
  readonly root: string;
  /** A folder or a file, relative to `root`, already checked by the folder. */
  readonly start: string;
  /** Where `start` leads, every link followed, which the deny rules are matched against. */
  readonly startLeadsTo: string;
  readonly isFile: boolean;
  readonly pattern: string;
  readonly flags: string;
  readonly glob?: string;
  readonly maxMatches: number;
  readonly lineChars: number;
  readonly slowLineMs: number;
  readonly maxFileBytes: number;
  /** What the deny rules that cover `search` leave out (ADR-0026). */
  readonly hiding: readonly Hiding[];
};

export type Match = { readonly line: number; readonly text: string };

/** What the worker tells the tool, as it goes. */
export type SearchNews =
  | { readonly kind: "file"; readonly path: string; readonly matches: readonly Match[] }
  | { readonly kind: "skipped"; readonly path: string }
  | { readonly kind: "hidden"; readonly rule: string }
  | { readonly kind: "slow"; readonly path: string; readonly line: number }
  | { readonly kind: "done"; readonly capped: boolean };

const tell = (news: SearchNews): void => parentPort?.postMessage(news);

if (parentPort !== null) await search(workerData as SearchJob);

async function search(job: SearchJob): Promise<void> {
  const pattern = new RegExp(job.pattern, job.flags);
  const glob = job.glob === undefined ? undefined : globToRegExp(job.glob);
  let found = 0;
  for await (const path of filesOf(job, glob)) {
    const text = await textOf(job, path);
    if (text === undefined) {
      tell({ kind: "skipped", path });
      continue;
    }
    const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
    const matches: Match[] = [];
    for (const [at, line] of lines.entries()) {
      const began = performance.now();
      const hit = pattern.test(line);
      if (performance.now() - began >= job.slowLineMs) tell({ kind: "slow", path, line: at + 1 });
      if (!hit) continue;
      matches.push({ line: at + 1, text: cut(line.replace(/\r$/, ""), job.lineChars) });
      found += 1;
      if (found === job.maxMatches) {
        tell({ kind: "file", path, matches });
        tell({ kind: "done", capped: true });
        return;
      }
    }
    tell({ kind: "file", path, matches });
  }
  tell({ kind: "done", capped: false });
}

/**
 * The files to search, in the walk's order: never a link, never one on the
 * deny list, and never one a deny rule covers, which is told instead.
 */
async function* filesOf(job: SearchJob, glob: RegExp | undefined): AsyncGenerator<string> {
  const hidden = hiderOf(job.hiding);
  const allowed = (below: string): boolean => {
    const rule = hidden(leadsTo(job.startLeadsTo, below));
    if (rule !== undefined) tell({ kind: "hidden", rule });
    return rule === undefined;
  };
  if (job.isFile) {
    if (allowed("")) yield job.start;
    return;
  }
  for await (const { path, kind } of walk(job.root, job.start)) {
    if (kind !== "file" || isDenied(path)) continue;
    const below = job.start === "." ? path : relative(job.start, path);
    if ((glob === undefined || glob.test(below)) && allowed(below)) yield path;
  }
}

/** A file's text, or nothing when it is too large or not text. */
async function textOf(job: SearchJob, path: string): Promise<string | undefined> {
  const file = join(job.root, path);
  try {
    if ((await stat(file)).size > job.maxFileBytes) return undefined;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(file));
    return text.includes("\u0000") ? undefined : text;
  } catch {
    return undefined;
  }
}

function cut(line: string, chars: number): string {
  return line.length <= chars ? line : `${headOf(line, chars)}…`;
}
