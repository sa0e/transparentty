import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { linkTest } from "../../test/fixtures/system.ts";
import { isDenied, isDeniedForWrite, openFolder, withinRoot } from "./folder.ts";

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
      canonical: "src/a.ts",
    });
  });

  test("may be absolute, and the folder itself is shown as a dot", async () => {
    const folder = await openFolder(inside);

    expect(await folder.resolve(join(inside, "src", "a.ts"))).toMatchObject({ shown: "src/a.ts" });
    expect(await folder.resolve(".")).toEqual({
      ok: true,
      real: inside,
      shown: ".",
      canonical: ".",
    });
    expect(await folder.resolve("src/../src/./a.ts")).toMatchObject({ shown: "src/a.ts" });
  });

  linkTest("is followed through a link that stays inside", async () => {
    await symlink(join(inside, "src"), join(inside, "code"));
    const folder = await openFolder(inside);

    expect(await folder.resolve("code/a.ts")).toEqual({
      ok: true,
      real: join(inside, "src", "a.ts"),
      shown: "code/a.ts",
      canonical: "src/a.ts",
    });
  });

  linkTest("works from a folder that is itself reached by a link", async () => {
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

  linkTest(
    "a link that leads outside is refused, whether it names a file or a folder on the way",
    async () => {
      await symlink(outside, join(inside, "docs"));
      await symlink(join(outside, "secret.txt"), join(inside, "notes.txt"));
      const folder = await openFolder(inside);

      expect(await folder.resolve("docs/secret.txt")).toEqual({
        ok: false,
        problem: '"docs/secret.txt" is a link that leads outside the folder.',
      });
      expect(await folder.resolve("notes.txt")).toMatchObject({ ok: false });
    },
  );

  linkTest("the deny list is checked on the path given and on where a link leads", async () => {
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

describe("a path to write", () => {
  linkTest("may name a file that exists, or one to make in folders still to be made", async () => {
    await symlink(join(inside, "src"), join(inside, "code"));
    const folder = await openFolder(inside);

    expect(await folder.resolveForWrite("code/a.ts")).toEqual({
      ok: true,
      real: join(inside, "src", "a.ts"),
      shown: "code/a.ts",
      canonical: "src/a.ts",
      exists: true,
    });
    expect(await folder.resolveForWrite("src/new/deeper/b.ts")).toEqual({
      ok: true,
      real: join(inside, "src", "new", "deeper", "b.ts"),
      shown: "src/new/deeper/b.ts",
      canonical: "src/new/deeper/b.ts",
      exists: false,
    });
  });

  linkTest(
    "is refused outside the folder, through a link that leads out, under .git and on the deny list",
    async () => {
      await symlink(outside, join(inside, "docs"));
      await symlink(join(inside, ".env"), join(inside, "config"));
      const folder = await openFolder(inside);

      expect(await folder.resolveForWrite("../elsewhere/x.txt")).toMatchObject({ ok: false });
      expect(await folder.resolveForWrite("docs/new.txt")).toEqual({
        ok: false,
        problem: '"docs/new.txt" is a link, or lies in one, that leads outside the folder.',
      });
      expect(await folder.resolveForWrite(".git/hooks/pre-commit")).toEqual({
        ok: false,
        problem: '".git/hooks/pre-commit" may not be written: nothing under .git is written.',
      });
      expect(await folder.resolveForWrite("config")).toEqual({
        ok: false,
        problem: '"config" leads to .env, which may not be written: it is on the deny list.',
      });
      expect(await folder.resolveForWrite(".")).toMatchObject({ ok: false });
      expect(await folder.resolveForWrite("src/a.ts/below")).toMatchObject({ ok: false });
    },
  );

  linkTest(
    "through a link to nothing yet is checked where the link leads, and refused there as anywhere",
    async () => {
      await symlink(join(outside, "escaped.txt"), join(inside, "notes.md"));
      await symlink(join(outside, "missing"), join(inside, "away"));
      await symlink(".env.local", join(inside, "config.txt"));
      await symlink(".git/hooks/pre-commit", join(inside, "hook.txt"));
      await symlink("missing/../loop", join(inside, "loop"));
      const folder = await openFolder(inside);

      expect(await folder.resolveForWrite("notes.md")).toEqual({
        ok: false,
        problem: '"notes.md" is a link, or lies in one, that leads outside the folder.',
      });
      expect(await folder.resolveForWrite("away/x.txt")).toEqual({
        ok: false,
        problem: '"away/x.txt" is a link, or lies in one, that leads outside the folder.',
      });
      expect(await folder.resolveForWrite("config.txt")).toEqual({
        ok: false,
        problem:
          '"config.txt" leads to .env.local, which may not be written: it is on the deny list.',
      });
      expect(await folder.resolveForWrite("hook.txt")).toEqual({
        ok: false,
        problem:
          '"hook.txt" leads to .git/hooks/pre-commit, which may not be written: nothing under .git is written.',
      });
      expect(await folder.resolveForWrite("loop")).toEqual({
        ok: false,
        problem: '"loop" cannot be written (ELOOP).',
      });
    },
  );

  linkTest(
    "through a link to nothing yet inside the folder, lands where the link leads",
    async () => {
      await symlink("src/new/b.ts", join(inside, "later.ts"));
      const folder = await openFolder(inside);

      expect(await folder.resolveForWrite("later.ts")).toEqual({
        ok: true,
        real: join(inside, "src", "new", "b.ts"),
        shown: "later.ts",
        canonical: "src/new/b.ts",
        exists: false,
      });
    },
  );

  linkTest(
    "is refused under .transparentty, which holds the rules, also through a link",
    async () => {
      await mkdir(join(inside, ".transparentty"));
      await writeFile(join(inside, ".transparentty", "rules.json"), '{"rules": []}\n');
      await symlink(join(inside, ".transparentty"), join(inside, "settings"));
      const folder = await openFolder(inside);
      const why = "nothing under .transparentty is written: it holds the rules.";

      expect(await folder.resolveForWrite(".transparentty/rules.json")).toEqual({
        ok: false,
        problem: `".transparentty/rules.json" may not be written: ${why}`,
      });
      expect(await folder.resolveForWrite("settings/rules.json")).toEqual({
        ok: false,
        problem: `"settings/rules.json" leads to .transparentty/rules.json, which may not be written: ${why}`,
      });
      expect(await folder.resolve(".transparentty/rules.json")).toMatchObject({ ok: true });
    },
  );
});

describe("isDeniedForWrite", () => {
  test.each([".git/config", "sub/.GIT/x", ".env", ".transparentty/rules.json", "a/.Transparentty"])(
    "denies %p",
    (path) => {
      expect(isDeniedForWrite(path)).toBe(true);
    },
  );

  test.each([".gitignore", "src/git/x.ts", ".github/workflows/ci.yml", ".transparentty.json"])(
    "allows %p",
    (path) => {
      expect(isDeniedForWrite(path)).toBe(false);
    },
  );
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

describe("withinRoot", () => {
  test("names a path below the root with / on Windows, as the rules match it", () => {
    expect(withinRoot("C:\\proj", "C:\\proj\\secrets\\key.txt", win32)).toBe("secrets/key.txt");
    expect(withinRoot("C:\\proj", "C:\\proj", win32)).toBe(".");
  });

  test("ignores case on Windows, as its file systems do", () => {
    expect(withinRoot("C:\\Proj", "c:\\proj\\Src\\a.ts", win32)).toBe("Src/a.ts");
  });

  test("refuses a neighbour whose name only begins like the root", () => {
    expect(withinRoot("C:\\proj", "C:\\project\\a.ts", win32)).toBeUndefined();
    expect(withinRoot("/home/proj", "/home/project/a.ts", posix)).toBeUndefined();
  });

  test("refuses another drive", () => {
    expect(withinRoot("C:\\proj", "D:\\proj\\a.ts", win32)).toBeUndefined();
  });

  test("takes a drive or the system's root as a root", () => {
    expect(withinRoot("C:\\", "C:\\a\\b.ts", win32)).toBe("a/b.ts");
    expect(withinRoot("/", "/a/b.ts", posix)).toBe("a/b.ts");
  });

  test("keeps case on Linux", () => {
    expect(withinRoot("/home/Proj", "/home/proj/a.ts", posix)).toBeUndefined();
  });
});
