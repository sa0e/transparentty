import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { posixTest } from "../../test/fixtures/system.ts";
import { APP_ID, dataHomeOf, entryFiles, entryText, installEntry, windowIconOf } from "./entry.ts";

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
      join("/home/someone", ".local", "share"),
    );
    expect(dataHomeOf({})).toBeUndefined();
    expect(entryFiles("/d")).toEqual({
      entry: join("/d", "applications", `${APP_ID}.desktop`),
      icon: join("/d", "icons", "hicolor", "scalable", "apps", `${APP_ID}.svg`),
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

  posixTest(
    "writes nothing when a named pipe stands where the icon or the entry goes, or is the icon's source",
    async () => {
      const iconSource = join(import.meta.dir, "..", "icon.svg");
      const where = { repo: "/r", bun: "/usr/bin/bun", iconSource };
      const files = entryFiles(base);
      await mkdir(join(files.entry, ".."), { recursive: true });
      execFileSync("mkfifo", [files.entry]);
      expect(() => installEntry(base, where)).toThrow(`${files.entry} is not a regular file.`);
      expect(existsSync(files.icon)).toBe(false);

      const second = entryFiles(join(base, "second"));
      await mkdir(join(second.icon, ".."), { recursive: true });
      execFileSync("mkfifo", [second.icon]);
      expect(() => installEntry(join(base, "second"), where)).toThrow(
        `${second.icon} is not a regular file.`,
      );
      expect(existsSync(second.entry)).toBe(false);

      const pipe = join(base, "icon.svg");
      execFileSync("mkfifo", [pipe]);
      expect(() => installEntry(join(base, "third"), { ...where, iconSource: pipe })).toThrow(
        `${pipe} is not a regular file.`,
      );
      expect(existsSync(join(base, "third"))).toBe(false);
    },
  );

  test("copies the icon first, so no entry appears naming an icon that is not there", () => {
    const iconSource = join(base, "missing.svg");
    expect(() => installEntry(base, { repo: "/r", bun: "/usr/bin/bun", iconSource })).toThrow();
    expect(existsSync(entryFiles(base).entry)).toBe(false);
  });
});

describe("windowIconOf (ADR-0058)", () => {
  test("names the checkout's .ico on Windows, and none on Linux, where the entry gives the icon", () => {
    expect(windowIconOf("win32", join("/r"))).toBe(join("/r", "desktop", "icon.ico"));
    expect(windowIconOf("linux", "/r")).toBeUndefined();
  });

  test("its .ico holds every size Windows draws, from 16 to 256 pixels, the largest as PNG", async () => {
    const ico = await readFile(join(import.meta.dir, "..", "icon.ico"));
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2)]).toEqual([0, 1]);
    const images = Array.from({ length: ico.readUInt16LE(4) }, (_, n) => {
      const entry = 6 + 16 * n;
      const offset = ico.readUInt32LE(entry + 12);
      // A width of 0 means 256.
      return { size: ico[entry] || 256, png: ico.subarray(offset, offset + 4).toString("latin1") };
    });
    expect(images.map(({ size }) => size)).toEqual([16, 20, 24, 32, 40, 48, 64, 256]);
    expect(images.at(-1)?.png).toBe("\x89PNG");
  });
});
