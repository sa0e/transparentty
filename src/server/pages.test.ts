import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPages } from "./pages.ts";

let directory: string;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "pages-test-"));
  await mkdir(join(directory, "assets"));
  await writeFile(join(directory, "index.html"), "<p>page");
  await writeFile(join(directory, "app-1a2b.js"), "go()");
  await writeFile(join(directory, "assets", "style.css"), "p{}");
  await writeFile(join(directory, "notes.txt"), "not served");
});

afterAll(async () => {
  await rm(directory, { recursive: true });
});

describe("loadPages", () => {
  test("reads every file of a known type, by the path it will be served at", async () => {
    const pages = await loadPages(directory);

    expect([...(pages?.keys() ?? [])].sort()).toEqual([
      "/app-1a2b.js",
      "/assets/style.css",
      "/index.html",
    ]);
  });

  test("gives each file its content type and its bytes", async () => {
    const page = (await loadPages(directory))?.get("/assets/style.css");

    expect(page?.type).toBe("text/css; charset=utf-8");
    expect(new TextDecoder().decode(page?.body)).toBe("p{}");
  });

  test("leaves out a file whose type it does not know", async () => {
    expect((await loadPages(directory))?.has("/notes.txt")).toBe(false);
  });

  test("returns undefined for a directory that does not exist", async () => {
    expect(await loadPages(join(directory, "never-built"))).toBeUndefined();
  });
});
