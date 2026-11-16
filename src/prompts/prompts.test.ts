import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STOCK_TEMPLATE } from "../core/system-prompt.ts";
import { ensureSystemPrompt, readAgentsFile, readPrompt } from "./prompts.ts";

let base: string;
let user: string;
let project: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-prompts-")));
  user = join(base, "user", "prompts");
  project = join(base, "project");
  await mkdir(project, { recursive: true });
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("ensureSystemPrompt", () => {
  test("writes system-prompt.md from the stock template when it is missing, the user's alone, and never over an edit", async () => {
    const file = join(user, "system-prompt.md");
    expect(ensureSystemPrompt(user)).toBe(file);
    expect(await readFile(file, "utf8")).toBe(STOCK_TEMPLATE);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(user)).mode & 0o777).toBe(0o700);

    await writeFile(file, "My own words.");
    expect(ensureSystemPrompt(user)).toBeUndefined();
    expect(await readFile(file, "utf8")).toBe("My own words.");
  });
});

describe("readPrompt", () => {
  test("reads the project's prompt before the user's of the same name, and nothing for a name that could lead elsewhere", async () => {
    await mkdir(user, { recursive: true });
    await writeFile(join(user, "review.md"), "The user's review.");
    await writeFile(join(user, "notes.md"), "The user's notes.");
    await mkdir(join(project, ".transparentty", "prompts"), { recursive: true });
    await writeFile(
      join(project, ".transparentty", "prompts", "review.md"),
      "The project's review.",
    );

    expect(readPrompt(user, project, "review")).toEqual({
      file: join(project, ".transparentty", "prompts", "review.md"),
      text: "The project's review.",
    });
    expect(readPrompt(user, project, "notes")).toEqual({
      file: join(user, "notes.md"),
      text: "The user's notes.",
    });
    expect(readPrompt(user, project, "missing")).toBeUndefined();
    expect(readPrompt(user, project, "../user/prompts/notes")).toBeUndefined();
  });
});

describe("readAgentsFile", () => {
  test("reads AGENTS.md at the project's root, when there is one", async () => {
    expect(readAgentsFile(project)).toBeUndefined();
    await writeFile(join(project, "AGENTS.md"), "Run bun run check.");
    expect(readAgentsFile(project)).toEqual({
      file: join(project, "AGENTS.md"),
      text: "Run bun run check.",
    });
  });
});
