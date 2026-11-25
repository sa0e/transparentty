import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expectMode, posixTest } from "../../test/fixtures/system.ts";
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
    writeSettings(file, { port: 41990 });
    expect(readSettings(file)).toEqual({ port: 41990 });
    await expectMode(file, 0o600);
    expect(await readFile(file, "utf8")).toEndWith("}\n");
  });

  posixTest(
    "a named pipe is no settings, and is not written over, as either would wait for good",
    () => {
      const file = join(base, "desktop.json");
      execFileSync("mkfifo", [file]);

      expect(readSettings(file)).toEqual({});
      expect(() => writeSettings(file, { port: 41990 })).toThrow(`${file} is not a regular file.`);
    },
  );

  test("a port that is not right is left out, and a folder an older file names is passed over", async () => {
    const file = join(base, "desktop.json");
    await writeFile(file, JSON.stringify({ folder: "/home/someone/project", port: 41990 }));
    expect(readSettings(file)).toEqual({ port: 41990 });
    await writeFile(file, JSON.stringify({ port: 80 }));
    expect(readSettings(file)).toEqual({});
  });
});
