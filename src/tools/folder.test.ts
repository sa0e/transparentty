import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDenied, openFolder } from "./folder.ts";

/** A real folder in the system's temp directory, with a sibling outside it, removed after each test. */
let base: string;
let inside: string;
let outside: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-folder-")));
  inside = join(base, "project");
  outside = join(base, "elsewhere");
  await mkdir(join(inside, "src"), { recursive: true });
  await mkdir(outside);
  await writeFile(join(inside, "src", "a.ts"), "export const a = 1;\n");
  await writeFile(join(inside, ".env"), "SECRET=1\n");
  await writeFile(join(outside, "secret.txt"), "not yours\n");
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("a path inside the folder", () => {
  test("resolves relative to the folder, and is shown relative to it", async () => {
    const folder = await openFolder(inside);

    expect(await folder.resolve("src/a.ts")).toEqual({
      ok: true,
      real: join(inside, "src", "a.ts"),
      shown: "src/a.ts",
    });
  });

  test("may be absolute, and the folder itself is shown as a dot", async () => {
    const folder = await openFolder(inside);

    expect(await folder.resolve(join(inside, "src", "a.ts"))).toMatchObject({ shown: "src/a.ts" });
    expect(await folder.resolve(".")).toEqual({ ok: true, real: inside, shown: "." });
    expect(await folder.resolve("src/../src/./a.ts")).toMatchObject({ shown: "src/a.ts" });
  });

  test("is followed through a link that stays inside", async () => {
    await symlink(join(inside, "src"), join(inside, "code"));
    const folder = await openFolder(inside);

    expect(await folder.resolve("code/a.ts")).toEqual({
      ok: true,
      real: join(inside, "src", "a.ts"),
      shown: "code/a.ts",
    });
  });

  test("works from a folder that is itself reached by a link", async () => {
    await symlink(inside, join(base, "shortcut"));
    const folder = await openFolder(join(base, "shortcut"));

    expect(folder.root).toBe(inside);
    expect(await folder.resolve("src/a.ts")).toMatchObject({ ok: true, shown: "src/a.ts" });
  });
});

describe("a path the tools may not open", () => {
  test.each([
    [
      "../elsewhere/secret.txt",
      '"../elsewhere/secret.txt" is outside the folder this agent works in.',
    ],
    ["/etc/passwd", '"/etc/passwd" is outside the folder this agent works in.'],
    ["/proc/self/environ", '"/proc/self/environ" is outside the folder this agent works in.'],
  ])("%p is outside the folder", async (path, problem) => {
    const folder = await openFolder(inside);

    expect(await folder.resolve(path)).toEqual({ ok: false, problem });
  });

  test("a link that leads outside is refused, whether it names a file or a folder on the way", async () => {
    await symlink(outside, join(inside, "docs"));
    await symlink(join(outside, "secret.txt"), join(inside, "notes.txt"));
    const folder = await openFolder(inside);

    expect(await folder.resolve("docs/secret.txt")).toEqual({
      ok: false,
      problem: '"docs/secret.txt" is a link that leads outside the folder.',
    });
    expect(await folder.resolve("notes.txt")).toMatchObject({ ok: false });
  });

  test("the deny list is checked on the path given and on where a link leads", async () => {
    await symlink(join(inside, ".env"), join(inside, "config"));
    const folder = await openFolder(inside);

    expect(await folder.resolve(".env")).toEqual({
      ok: false,
      problem: '".env" is on the deny list: no tool reads or writes it.',
    });
    expect(await folder.resolve("config")).toEqual({
      ok: false,
      problem: '"config" leads to .env, which is on the deny list: no tool reads or writes it.',
    });
  });

  test("a path that does not exist says so, without naming the folder's absolute path", async () => {
    const folder = await openFolder(inside);

    expect(await folder.resolve("src/missing.ts")).toEqual({
      ok: false,
      problem: 'There is nothing at "src/missing.ts".',
    });
    expect(await folder.resolve("src/a.ts/below")).toMatchObject({ ok: false });
  });
});

describe("isDenied", () => {
  test.each([".env", ".env.local", "sub/.env", ".ENV", "a/.env.production/x"])(
    "denies %p",
    (path) => {
      expect(isDenied(path)).toBe(true);
    },
  );

  test.each([".env.example", "src/a.ts", ".envrc", "env", "docs/dotenv.md", "."])(
    "allows %p",
    (path) => {
      expect(isDenied(path)).toBe(false);
    },
  );
});
