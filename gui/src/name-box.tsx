import { useRef, useState } from "react";
import { MAX_NAME } from "../../src/core/command.ts";
import { nameKey, renameTo } from "./name-edit.ts";

/**
 * A box to edit a name in, in the place of what it names, with the text
 * chosen to be typed over. Enter or leaving the box keeps what was typed,
 * Escape gives it up (name-edit.ts); `done` hears the name to send, or
 * nothing when it would change nothing or was given up.
 */
export function NameBox({
  current,
  shown,
  label,
  done,
}: {
  /** The name the user gave, if any. */
  current: string | undefined;
  /** What names it now, the box's text to begin with. */
  shown: string;
  label: string;
  done: (name: string | undefined) => void;
}) {
  const [typed, setTyped] = useState(current ?? shown);
  // Once kept or given up, the blur that follows when the box goes is not a second answer.
  const ended = useRef(false);
  const end = (name: string | undefined): void => {
    if (ended.current) return;
    ended.current = true;
    done(name);
  };
  return (
    <input
      className="namebox"
      type="text"
      aria-label={label}
      value={typed}
      maxLength={MAX_NAME}
      // biome-ignore lint/a11y/noAutofocus: the box opens because the reader asked to rename, so the typing goes there.
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={() => end(renameTo(typed, current, shown))}
      onKeyDown={(event) => {
        const key = nameKey(event.key, event.nativeEvent.isComposing);
        if (key === undefined) return;
        event.preventDefault();
        end(key === "keep" ? renameTo(typed, current, shown) : undefined);
      }}
    />
  );
}
