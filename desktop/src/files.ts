/**
 * The check the shell's own files share (ADR-0033): the window's settings and
 * the install step's icon and entry. Only a regular file is read or written.
 * Opening a named pipe waits for a program at its other end, and the window's
 * main process, or the install's script, each a single thread, would wait with it.
 */

import { statSync } from "node:fs";

/** Whether a regular file is at `file`; nothing there is not one. */
export function isRegularFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Throws when something other than a regular file is at `file`, in one look.
 * Nothing there passes: a write makes it, and a read names it when it fails.
 */
export function mustBeAFile(file: string): void {
  let regular: boolean;
  try {
    regular = statSync(file).isFile();
  } catch {
    return;
  }
  if (!regular) throw new Error(`${file} is not a regular file.`);
}
