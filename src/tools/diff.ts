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
  const parts = [before === undefined ? "--- /dev/null" : `--- a/${path}`, `+++ b/${path}`];
  // Once the lines so far pass the cut, the ones after them would only be cut off.
  let length = parts.join("\n").length;
  for (const line of hunkLines(ops)) {
    parts.push(line);
    length += 1 + line.length;
    if (length > MAX_DIFF_CHARS) break;
  }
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

/**
 * The lines of the hunks: the changes with their context, under
 * `@@ -a,n +b,m @@` headings; near changes share one. They are made one by
 * one, so a diff that is cut builds no more of them than it keeps.
 */
function* hunkLines(ops: readonly Op[]): Generator<string> {
  // The lines of each text before `ops[counted]`, to number the hunks.
  let counted = 0;
  let inA = 0;
  let inB = 0;
  for (const [from, to] of rangesOf(ops)) {
    const [skippedA, skippedB] = linesIn(ops, counted, from);
    inA += skippedA;
    inB += skippedB;
    counted = from;
    const [aLength, bLength] = linesIn(ops, from, to + 1);
    const aStart = aLength === 0 ? inA : inA + 1;
    const bStart = bLength === 0 ? inB : inB + 1;
    yield `@@ -${aStart},${aLength} +${bStart},${bLength} @@`;
    for (let at = from; at <= to; at += 1) {
      const { kind, line } = ops[at] ?? { kind: " ", line: "" };
      if (!line.endsWith("\n")) {
        yield `${kind}${line}`;
        continue;
      }
      yield `${kind}${line.slice(0, -1)}`;
      yield NO_FINAL_BREAK;
    }
  }
}

/** The runs of ops the hunks show, first to last: each change with its context, near ones joined. */
function* rangesOf(ops: readonly Op[]): Generator<readonly [number, number]> {
  let open: [number, number] | undefined;
  for (let at = 0; at < ops.length; at += 1) {
    if (ops[at]?.kind === " ") continue;
    const from = Math.max(0, at - CONTEXT_LINES);
    const to = Math.min(ops.length - 1, at + CONTEXT_LINES);
    if (open !== undefined && from <= open[1] + 1) {
      open[1] = to;
      continue;
    }
    if (open !== undefined) yield open;
    open = [from, to];
  }
  if (open !== undefined) yield open;
}

/** How many of `ops[from]` up to `ops[to]`, not counting it, are lines of the old text, and of the new. */
function linesIn(ops: readonly Op[], from: number, to: number): readonly [number, number] {
  let inA = 0;
  let inB = 0;
  for (let at = from; at < to; at += 1) {
    const kind = ops[at]?.kind;
    if (kind === " " || kind === "-") inA += 1;
    if (kind === " " || kind === "+") inB += 1;
  }
  return [inA, inB];
}
