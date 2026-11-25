/**
 * What the tests may count on from the system they run on (ADR-0058).
 * Windows has no named pipes that `mkfifo` makes, keeps no POSIX file
 * modes, has no bash of its own, and makes links only with Developer Mode
 * or an administrator's rights. A test of one of these runs where it can and
 * is skipped, by name, where it cannot; the rest of the suite runs anywhere.
 */

import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Whether the tests run on Windows. */
export const WINDOWS = process.platform === "win32";

/** A test of what only POSIX has, a named pipe or bash: skipped on Windows. */
export const posixTest = test.skipIf(WINDOWS);
export const posixDescribe = describe.skipIf(WINDOWS);

/** Tests of Windows itself, its Git Bash and its taskkill, which the others can only imitate: run there alone. */
export const windowsDescribe = describe.skipIf(!WINDOWS);

/** Whether this system lets these tests make a link: always but on Windows, where it depends on rights. */
export const LINKS = WINDOWS ? await canLink() : true;

/** A test that makes links: skipped where the system refuses them. */
export const linkTest = test.skipIf(!LINKS);
export const linkDescribe = describe.skipIf(!LINKS);

/** A file's or folder's mode, as POSIX keeps it; Windows keeps none, so there nothing is checked. */
export async function expectMode(path: string, mode: number): Promise<void> {
  if (WINDOWS) return;
  expect((await stat(path)).mode & 0o777).toBe(mode);
}

async function canLink(): Promise<boolean> {
  const base = await mkdtemp(join(tmpdir(), "transparentty-links-"));
  try {
    await writeFile(join(base, "file"), "");
    await symlink(join(base, "file"), join(base, "link"));
    return true;
  } catch {
    return false;
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}
