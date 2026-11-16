import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSettings, writeSettings } from "./settings.ts";

let base: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "transparentty-desktop-"));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("settings", () => {
  test("a missing or broken file is no settings", async () => {
    expect(readSettings(join(base, "none.json"))).toEqual({});
    await writeFile(join(base, "broken.json"), "{ not json");
    expect(readSettings(join(base, "broken.json"))).toEqual({});
  });

  test("written and read back, in a folder made for them, readable by the user alone", async () => {
    const file = join(base, "transparentty", "desktop.json");
    writeSettings(file, { folder: "/home/someone/project", port: 41990 });
    expect(readSettings(file)).toEqual({ folder: "/home/someone/project", port: 41990 });
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await readFile(file, "utf8")).toEndWith("}\n");
  });

  test("a field that is not right is left out, the rest kept", async () => {
    const file = join(base, "desktop.json");
    await writeFile(file, JSON.stringify({ folder: "relative/path", port: 41990 }));
    expect(readSettings(file)).toEqual({ port: 41990 });
    await writeFile(file, JSON.stringify({ folder: "/p", port: 80 }));
    expect(readSettings(file)).toEqual({ folder: "/p" });
  });
});
