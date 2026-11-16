import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_ID, dataHomeOf, entryFiles, entryText, installEntry } from "./entry.ts";

describe("entryText", () => {
  test("starts the window from the checkout, by Bun's whole path, under the app's ID", () => {
    expect(entryText({ repo: "/home/someone/Projects/transparentty", bun: "/usr/bin/bun" })).toBe(
      [
        "[Desktop Entry]",
        "Type=Application",
        "Name=transparentty",
        "Comment=A coding agent that shows you everything it does",
        "Exec=/usr/bin/bun run desktop",
        "Path=/home/someone/Projects/transparentty",
        "Icon=io.github.sa0e.transparentty",
        "StartupWMClass=io.github.sa0e.transparentty",
        "Categories=Development;",
        "Terminal=false",
        "",
      ].join("\n"),
    );
  });

  test("quotes and escapes a path the specification would read otherwise", () => {
    const text = entryText({ repo: "/home/some one/a\\b", bun: "/opt/my bun/100%/bun" });
    expect(text).toContain('Exec="/opt/my bun/100%%/bun" run desktop\n');
    expect(text).toContain("Path=/home/some one/a\\\\b\n");
  });
});

describe("where the entry goes", () => {
  test("in $XDG_DATA_HOME, else ~/.local/share", () => {
    expect(dataHomeOf({ XDG_DATA_HOME: "/x", HOME: "/home/someone" })).toBe("/x");
    expect(dataHomeOf({ XDG_DATA_HOME: "", HOME: "/home/someone" })).toBe(
      "/home/someone/.local/share",
    );
    expect(dataHomeOf({})).toBeUndefined();
    expect(entryFiles("/d")).toEqual({
      entry: `/d/applications/${APP_ID}.desktop`,
      icon: `/d/icons/hicolor/scalable/apps/${APP_ID}.svg`,
    });
  });
});

describe("installEntry", () => {
  let base: string;
  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), "transparentty-entry-"));
  });
  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  test("writes the entry and copies the icon, making their folders", async () => {
    const iconSource = join(import.meta.dir, "..", "icon.svg");
    const files = installEntry(base, { repo: "/r", bun: "/usr/bin/bun", iconSource });
    expect(await readFile(files.entry, "utf8")).toContain("Path=/r\n");
    expect(await readFile(files.icon, "utf8")).toBe(await readFile(iconSource, "utf8"));
  });

  test("copies the icon first, so no entry appears naming an icon that is not there", () => {
    const iconSource = join(base, "missing.svg");
    expect(() => installEntry(base, { repo: "/r", bun: "/usr/bin/bun", iconSource })).toThrow();
    expect(existsSync(entryFiles(base).entry)).toBe(false);
  });
});
