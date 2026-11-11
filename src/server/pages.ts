/**
 * The graphical interface's built files, read into memory once at start-up.
 *
 * The server answers page requests from this map and never touches the
 * filesystem while serving, so no request can name a file outside it.
 */

import { readdir, readFile } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";

export type Page = {
  /** The `Content-Type` the file is served with. */
  readonly type: string;
  readonly body: Uint8Array;
};

/** Files by the path they are served at, such as `/index.html`. */
export type Pages = ReadonlyMap<string, Page>;

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

/**
 * Reads every file under `directory`. A file of a type not listed above is
 * left out, since the server would not know what to call it.
 *
 * @returns `undefined` if the directory does not exist: the interface has not been built.
 */
export async function loadPages(directory: string): Promise<Pages | undefined> {
  let entries: Awaited<ReturnType<typeof list>>;
  try {
    entries = await list(directory);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
  const pages = new Map<string, Page>();
  for (const entry of entries) {
    const type = TYPES[extname(entry.name)];
    if (!entry.isFile() || type === undefined) continue;
    const file = join(entry.parentPath, entry.name);
    const path = `/${relative(directory, file).split(sep).join("/")}`;
    pages.set(path, { type, body: await readFile(file) });
  }
  return pages;
}

function list(directory: string) {
  return readdir(directory, { recursive: true, withFileTypes: true });
}
