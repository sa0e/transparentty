import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { posixTest } from "../../test/fixtures/system.ts";
import { isRegularFile, mustBeAFile } from "./files.ts";

let base: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "transparentty-desktop-files-"));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("isRegularFile and mustBeAFile", () => {
  test("take a regular file, and nothing there for a write to make", async () => {
    await writeFile(join(base, "a.json"), "{}");

    expect(isRegularFile(join(base, "a.json"))).toBe(true);
    expect(isRegularFile(join(base, "none.json"))).toBe(false);
    expect(() => mustBeAFile(join(base, "a.json"))).not.toThrow();
    expect(() => mustBeAFile(join(base, "none.json"))).not.toThrow();
  });

  posixTest("refuse a folder, and a named pipe, which a write would wait on for good", async () => {
    await mkdir(join(base, "folder"));
    execFileSync("mkfifo", [join(base, "pipe")]);

    for (const name of ["folder", "pipe"]) {
      expect(isRegularFile(join(base, name))).toBe(false);
      expect(() => mustBeAFile(join(base, name))).toThrow(
        `${join(base, name)} is not a regular file.`,
      );
    }
  });
});
