/**
 * A line diff in the unified format, written by hand, since `src/` has no
 * dependencies (ADR-0025, decision 10). Every write records one in the log.
 *
 * The lines both texts share at the start and the end are set aside first.
 * What is left is compared by its longest common run of lines when it is
 * small enough, and otherwise shown as removed and added whole, so a diff of
 * two large unrelated texts costs no more than reading them. A last line with
 * no line break after it is followed by git's marker line, so a change of only
 * the final line break shows, and a diff can rebuild the file exactly.
 */

/** Lines of context shown around each change. */
export const CONTEXT_LINES = 3;
/** A recorded diff is cut here, and says so. */
export const MAX_DIFF_CHARS = 1_000_000;
/** The most cells the comparison of the changed middle may fill. */
const MAX_CELLS = 4_000_000;
/** The line git writes after a line that has no line break after it. */
export const NO_FINAL_BREAK = "\\ No newline at end of file";

type Op = { readonly kind: " " | "-" | "+"; readonly line: string };

/**
 * The diff from `before` to `after`, headed by the path; `before` is
 * undefined for a new file. Empty when nothing changed.
 */
export function unifiedDiff(path: string, before: string | undefined, after: string): string {
  const ops = compare(comparable(before ?? ""), comparable(after));
  if (ops.every(({ kind }) => kind === " ")) return "";
  // Spread into an array, not into `push`: a hunk can hold more lines than a call takes arguments.
  const parts = [
    before === undefined ? "--- /dev/null" : `--- a/${path}`,
    `+++ b/${path}`,
    ...hunksOf(ops).flat(),
  ];
  const diff = parts.join("\n");
  return diff.length <= MAX_DIFF_CHARS
    ? diff
    : `${diff.slice(0, MAX_DIFF_CHARS)}\n… (the diff is cut at ${MAX_DIFF_CHARS.toLocaleString("en")} characters)`;
}

/**
 * How many lines a diff adds and removes. Only the heading lines come before
 * the first hunk, so from there on a line starting with `---` or `+++` is a
 * changed line whose own text starts with `--` or `++`.
 */
export function linesChanged(diff: string): { readonly added: number; readonly removed: number } {
  let added = 0;
  let removed = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) inHunk = true;
    else if (inHunk && line.startsWith("+")) added += 1;
    else if (inHunk && line.startsWith("-")) removed += 1;
  }
  return { added, removed };
}

/** A text's lines; a final line break ends the last line and opens none. */
export function linesOf(text: string): string[] {
  if (text === "") return [];
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

/**
 * A text's lines as they are compared. A last line with no line break after
 * it keeps a `\n` on its end, which no line split at `\n` can hold, so it
 * differs from the same line with a break, and its hunk can mark it.
 */
function comparable(text: string): string[] {
  const lines = linesOf(text);
  if (text === "" || text.endsWith("\n")) return lines;
  return [...lines.slice(0, -1), `${lines.at(-1) ?? ""}\n`];
}

/** A compared line's text, without the `\n` that marks a last line with no break. */
function textOf(line: string | undefined): string | undefined {
  return line?.endsWith("\n") === true ? line.slice(0, -1) : line;
}

function compare(a: readonly string[], b: readonly string[]): Op[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  const sharedEnd = (alike: (x: string | undefined, y: string | undefined) => boolean): number => {
    let end = 0;
    while (
      end < a.length - start &&
      end < b.length - start &&
      alike(a[a.length - 1 - end], b[b.length - 1 - end])
    )
      end += 1;
    return end;
  };
  // A change of the final line break alone stops the shared end at the last
  // line. Were the middle left then too large to compare, it would be shown
  // removed and added whole, so the end is found by the lines' text instead.
  let end = sharedEnd((x, y) => x === y);
  if (tooLarge(a.length - start - end, b.length - start - end)) {
    end = sharedEnd((x, y) => textOf(x) === textOf(y));
  }
  const same = (lines: readonly string[]): Op[] => lines.map((line) => ({ kind: " ", line }));
  const middle = middleOps(a.slice(start, a.length - end), b.slice(start, b.length - end));
  const lastA = a.at(-1) ?? "";
  const lastB = b.at(-1) ?? "";
  if (end === 0 || lastA === lastB) {
    return [...same(a.slice(0, start)), ...middle, ...same(a.slice(a.length - end))];
  }
  // Only the last lines can differ in their break, so the rest of the shared end is the same.
  return [
    ...same(a.slice(0, start)),
    ...middle,
    ...same(a.slice(a.length - end, -1)),
    { kind: "-", line: lastA },
    { kind: "+", line: lastB },
  ];
}

/** Whether comparing so many lines with so many would fill more cells than allowed. */
function tooLarge(a: number, b: number): boolean {
  return (a + 1) * (b + 1) > MAX_CELLS;
}

/** The changed middle: by longest common run of lines when small enough, else removed and added whole. */
function middleOps(a: readonly string[], b: readonly string[]): Op[] {
  const removed = a.map((line): Op => ({ kind: "-", line }));
  const added = b.map((line): Op => ({ kind: "+", line }));
  if (a.length === 0 || b.length === 0 || tooLarge(a.length, b.length)) {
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
      ...slice.flatMap(({ kind, line }) =>
        line.endsWith("\n") ? [`${kind}${line.slice(0, -1)}`, NO_FINAL_BREAK] : [`${kind}${line}`],
      ),
    ];
  });
}
