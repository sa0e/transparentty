/**
 * A line diff in the unified format, written by hand, since `src/` has no
 * dependencies (ADR-0025, decision 10). Every write records one in the log.
 *
 * The lines both texts share at the start and the end are set aside first.
 * What is left is compared by its longest common run of lines when it is
 * small enough, and otherwise shown as removed and added whole, so a diff of
 * two large unrelated texts costs no more than reading them.
 */

import { headOf } from "../core/cut.ts";

/** Lines of context shown around each change. */
export const CONTEXT_LINES = 3;
/** A recorded diff is cut here, and says so. */
export const MAX_DIFF_CHARS = 1_000_000;
/** The most cells the comparison of the changed middle may fill. */
const MAX_CELLS = 4_000_000;

type Op = { readonly kind: " " | "-" | "+"; readonly line: string };

/**
 * The diff from `before` to `after`, headed by the path; `before` is
 * undefined for a new file. Empty when nothing changed.
 */
export function unifiedDiff(path: string, before: string | undefined, after: string): string {
  const ops = compare(linesOf(before ?? ""), linesOf(after));
  if (ops.every(({ kind }) => kind === " ")) return "";
  const parts = [before === undefined ? "--- /dev/null" : `--- a/${path}`, `+++ b/${path}`];
  for (const hunk of hunksOf(ops)) parts.push(...hunk);
  const diff = parts.join("\n");
  return diff.length <= MAX_DIFF_CHARS
    ? diff
    : `${headOf(diff, MAX_DIFF_CHARS)}\n… (the diff is cut at ${MAX_DIFF_CHARS.toLocaleString("en")} characters)`;
}

/**
 * How many lines a diff adds and removes. The two lines before its first
 * hunk name the files; after it, a line's first character says what it is,
 * so a line whose text begins with `--` or `++` counts too.
 */
export function linesChanged(diff: string): { readonly added: number; readonly removed: number } {
  let added = 0;
  let removed = 0;
  let inHunks = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) inHunks = true;
    else if (inHunks && line.startsWith("+")) added += 1;
    else if (inHunks && line.startsWith("-")) removed += 1;
  }
  return { added, removed };
}

/** A text's lines; a final line break ends the last line and opens none. */
export function linesOf(text: string): string[] {
  if (text === "") return [];
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

function compare(a: readonly string[], b: readonly string[]): Op[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end += 1;
  const same = (lines: readonly string[]): Op[] => lines.map((line) => ({ kind: " ", line }));
  const middle = middleOps(a.slice(start, a.length - end), b.slice(start, b.length - end));
  return [...same(a.slice(0, start)), ...middle, ...same(a.slice(a.length - end))];
}

/** The changed middle: by longest common run of lines when small enough, else removed and added whole. */
function middleOps(a: readonly string[], b: readonly string[]): Op[] {
  const removed = a.map((line): Op => ({ kind: "-", line }));
  const added = b.map((line): Op => ({ kind: "+", line }));
  if (a.length === 0 || b.length === 0 || (a.length + 1) * (b.length + 1) > MAX_CELLS) {
    return [...removed, ...added];
  }
  // longest[i][j]: the longest common run of a[i..] and b[j..], kept in one flat array.
  const width = b.length + 1;
  const longest = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      longest[i * width + j] =
        a[i] === b[j]
          ? (longest[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(longest[(i + 1) * width + j] ?? 0, longest[i * width + j + 1] ?? 0);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ kind: " ", line: a[i] ?? "" });
      i += 1;
      j += 1;
    } else if ((longest[(i + 1) * width + j] ?? 0) >= (longest[i * width + j + 1] ?? 0)) {
      ops.push({ kind: "-", line: a[i] ?? "" });
      i += 1;
    } else {
      ops.push({ kind: "+", line: b[j] ?? "" });
      j += 1;
    }
  }
  return [...ops, ...removed.slice(i), ...added.slice(j)];
}

/** The changes with their context, as hunks with `@@ -a,n +b,m @@` headings; near changes share one. */
function hunksOf(ops: readonly Op[]): string[][] {
  const changed = ops.flatMap(({ kind }, at) => (kind === " " ? [] : [at]));
  const ranges: [number, number][] = [];
  for (const at of changed) {
    const from = Math.max(0, at - CONTEXT_LINES);
    const to = Math.min(ops.length - 1, at + CONTEXT_LINES);
    const last = ranges.at(-1);
    if (last !== undefined && from <= last[1] + 1) last[1] = to;
    else ranges.push([from, to]);
  }
  // The lines of each text before each op, to number the hunks.
  const before: [number, number][] = [];
  let inA = 0;
  let inB = 0;
  for (const { kind } of ops) {
    before.push([inA, inB]);
    if (kind !== "+") inA += 1;
    if (kind !== "-") inB += 1;
  }
  return ranges.map(([from, to]) => {
    const slice = ops.slice(from, to + 1);
    const [aBefore, bBefore] = before[from] ?? [0, 0];
    const aLength = slice.filter(({ kind }) => kind !== "+").length;
    const bLength = slice.filter(({ kind }) => kind !== "-").length;
    const aStart = aLength === 0 ? aBefore : aBefore + 1;
    const bStart = bLength === 0 ? bBefore : bBefore + 1;
    return [
      `@@ -${aStart},${aLength} +${bStart},${bLength} @@`,
      ...slice.map(({ kind, line }) => `${kind}${line}`),
    ];
  });
}
