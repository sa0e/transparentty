import { diffLines } from "./calls.ts";

/** A diff, a line to a line, each marked as added, removed, a hunk's heading or context. */
export function DiffView({ diff }: { diff: string }) {
  return (
    <pre className="diff">
      {diffLines(diff).map(({ kind, text }, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a diff never changes once recorded, so a line's place identifies it.
        <span key={at} className={kind}>
          {text}
        </span>
      ))}
    </pre>
  );
}
