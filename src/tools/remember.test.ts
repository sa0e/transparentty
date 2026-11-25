import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expectMode, posixTest } from "../../test/fixtures/system.ts";
import { createRemember, NOTE_CHARS } from "./remember.ts";

let base: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-memory-")));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const signal = new AbortController().signal;
const noneSeen = { seen: () => undefined };

describe("createRemember", () => {
  test("is an agent's memory tool, which writes", () => {
    const remember = createRemember();
    expect([remember.name, remember.readOnly, remember.memory]).toEqual(["remember", false, true]);
  });

  test("adds each note to the memory it is handed, the user's alone, a blank line after each", async () => {
    const memory = join(base, "projects", "work-abc123", "reviewer.md");
    const remember = createRemember();

    const first = await remember.run({ note: "  The user writes C#. " }, signal, {
      ...noneSeen,
      memory,
    });
    await remember.run({ note: "Run bun run check." }, signal, { ...noneSeen, memory });

    expect(first).toEqual({
      text: `Added to your memory, ${memory}. Your next conversations will read it.`,
      failed: false,
    });
    expect(await readFile(memory, "utf8")).toBe("The user writes C#.\n\nRun bun run check.\n\n");
    await expectMode(memory, 0o600);
    await expectMode(join(base, "projects"), 0o700);
  });

  test("adds nothing outside an agent's conversation, nor an empty note or a long one", async () => {
    const memory = join(base, "reviewer.md");
    const remember = createRemember();
    const run = (note: string, where: { memory?: string }) =>
      remember.run({ note }, signal, { ...noneSeen, ...where });

    expect(await run("n", {})).toMatchObject({
      failed: true,
      text: expect.stringContaining("not answered as an agent"),
    });
    expect(await run("  ", { memory })).toMatchObject({ failed: true });
    expect(await run("x".repeat(NOTE_CHARS + 1), { memory })).toMatchObject({ failed: true });
    expect(await stat(memory).catch(() => "none")).toBe("none");
  });
});

describe("a named pipe or a folder where the memory should be", () => {
  posixTest("gets no note, as a write to a pipe would wait for good", async () => {
    const memory = join(base, "reviewer.md");
    execFileSync("mkfifo", [memory]);

    expect(
      await createRemember().run({ note: "A note." }, signal, { ...noneSeen, memory }),
    ).toEqual({
      text: `${memory} is not a regular file. Nothing was added.`,
      failed: true,
    });
  });

  test("gets no note, and says it is a folder", async () => {
    const memory = join(base, "reviewer.md");
    await mkdir(memory);

    expect(
      await createRemember().run({ note: "A note." }, signal, { ...noneSeen, memory }),
    ).toEqual({
      text: `${memory} is a folder, not a file. Nothing was added.`,
      failed: true,
    });
  });
});
