import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import {
  CHAT_TEMPLATE,
  OUTPUT_LIMIT_TEMPLATE,
  RATION_TEMPLATE,
  SESSION_TITLE_TEMPLATE,
  STOCK_TEMPLATE,
} from "../core/system-prompt.ts";
import {
  deletePrompt,
  ensureChatPrompt,
  ensureCodePrompt,
  ensureOutputLimitPrompt,
  ensureRationPrompt,
  ensureSessionTitlePrompt,
  listPrompts,
  moveOldDefaultPrompt,
  type ProjectFence,
  type RefusedFile,
  readAgentsFile,
  readPrompt,
  savePrompt,
} from "./prompts.ts";

let base: string;
let user: string;
let project: string;
/** What the fence refused, as main.ts would be told. */
let refused: RefusedFile[];
/** The fence main.ts builds, with a deny list of `.env` alone. */
let fence: ProjectFence;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "transparentty-prompts-")));
  user = join(base, "user", "prompts");
  project = join(base, "project");
  await mkdir(project, { recursive: true });
  refused = [];
  fence = {
    denied: (path) => path.split(sep).includes(".env"),
    refused: (refusal) => refused.push(refusal),
  };
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("ensureCodePrompt", () => {
  test("writes code.md from the stock template when it is missing, the user's alone, and never over an edit", async () => {
    const file = join(user, "code.md");
    expect(ensureCodePrompt(user)).toBe(file);
    expect(await readFile(file, "utf8")).toBe(STOCK_TEMPLATE);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(user)).mode & 0o777).toBe(0o700);

    await writeFile(file, "My own words.");
    expect(ensureCodePrompt(user)).toBeUndefined();
    expect(await readFile(file, "utf8")).toBe("My own words.");
  });
});

describe("ensureSessionTitlePrompt (ADR-0059)", () => {
  test("writes session-title.md from its stock template when it is missing, and never over an edit", async () => {
    const file = join(user, "session-title.md");
    expect(ensureSessionTitlePrompt(user)).toBe(file);
    expect(await readFile(file, "utf8")).toBe(SESSION_TITLE_TEMPLATE);
    await writeFile(file, "My own words.");
    expect(ensureSessionTitlePrompt(user)).toBeUndefined();
    expect(await readFile(file, "utf8")).toBe("My own words.");
  });
});

describe("moveOldDefaultPrompt (ADR-0054, decision 18)", () => {
  test("moves system-prompt.md to code.md once, with the user's edits", async () => {
    await mkdir(user, { recursive: true });
    await writeFile(join(user, "system-prompt.md"), "My own words.");
    expect(moveOldDefaultPrompt(user)).toEqual({
      from: join(user, "system-prompt.md"),
      to: join(user, "code.md"),
    });
    expect(await readFile(join(user, "code.md"), "utf8")).toBe("My own words.");
    expect(readPrompt(user, undefined, "system-prompt", fence)).toBeUndefined();
    expect(moveOldDefaultPrompt(user)).toBeUndefined();
  });

  test("leaves both files when code.md is there already, and does nothing with neither", async () => {
    expect(moveOldDefaultPrompt(user)).toBeUndefined();
    await mkdir(user, { recursive: true });
    await writeFile(join(user, "system-prompt.md"), "The old one.");
    await writeFile(join(user, "code.md"), "The new one.");
    expect(moveOldDefaultPrompt(user)).toBeUndefined();
    expect(await readFile(join(user, "system-prompt.md"), "utf8")).toBe("The old one.");
    expect(await readFile(join(user, "code.md"), "utf8")).toBe("The new one.");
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

    expect(readPrompt(user, project, "review", fence)).toEqual({
      file: join(project, ".transparentty", "prompts", "review.md"),
      text: "The project's review.",
    });
    expect(readPrompt(user, project, "notes", fence)).toEqual({
      file: join(user, "notes.md"),
      text: "The user's notes.",
    });
    expect(readPrompt(user, project, "missing", fence)).toBeUndefined();
    expect(readPrompt(user, project, "../user/prompts/notes", fence)).toBeUndefined();
  });

  test("reads only the user's with no project, as a chat does (ADR-0054)", async () => {
    await mkdir(user, { recursive: true });
    await writeFile(join(user, "review.md"), "The user's review.");
    await mkdir(join(project, ".transparentty", "prompts"), { recursive: true });
    await writeFile(join(project, ".transparentty", "prompts", "only.md"), "The project's.");

    expect(readPrompt(user, undefined, "review", fence)).toEqual({
      file: join(user, "review.md"),
      text: "The user's review.",
    });
    expect(readPrompt(user, undefined, "only", fence)).toBeUndefined();
    expect(listPrompts(user, undefined, fence).map(({ name, from }) => [name, from])).toEqual([
      ["review", "yours"],
    ]);
  });
});

describe("ensureChatPrompt", () => {
  test("writes chat.md from its template when it is missing, and never over an edit (ADR-0054)", async () => {
    const file = join(user, "chat.md");
    expect(ensureChatPrompt(user)).toBe(file);
    expect(await readFile(file, "utf8")).toBe(CHAT_TEMPLATE);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    await writeFile(file, "Answer briefly.");
    expect(ensureChatPrompt(user)).toBeUndefined();
    expect(await readFile(file, "utf8")).toBe("Answer briefly.");
  });
});

describe("readAgentsFile", () => {
  test("reads AGENTS.md at the project's root, when there is one", async () => {
    expect(readAgentsFile(project, fence)).toBeUndefined();
    await writeFile(join(project, "AGENTS.md"), "Run bun run check.");
    expect(readAgentsFile(project, fence)).toEqual({
      file: join(project, "AGENTS.md"),
      text: "Run bun run check.",
    });
  });
});

describe("listPrompts, savePrompt and deletePrompt", () => {
  test("list the project's prompts, then yours, marking one the project's hides, and write only yours", async () => {
    const projectFolder = join(project, ".transparentty", "prompts");
    await mkdir(projectFolder, { recursive: true });
    await writeFile(join(projectFolder, "review.md"), "The project's review.");
    await writeFile(join(projectFolder, "not a prompt.txt"), "skipped");

    expect(savePrompt(user, "review", "Your review.")).toBe(join(user, "review.md"));
    savePrompt(user, "notes", "");
    expect((await stat(join(user, "notes.md"))).mode & 0o777).toBe(0o600);

    expect(listPrompts(user, project, fence)).toEqual([
      {
        name: "review",
        from: "project",
        file: join(projectFolder, "review.md"),
        text: "The project's review.",
      },
      { name: "notes", from: "yours", file: join(user, "notes.md"), text: "" },
      {
        name: "review",
        from: "yours",
        file: join(user, "review.md"),
        text: "Your review.",
        hidden: true,
      },
    ]);

    expect(deletePrompt(user, "notes")).toBe(join(user, "notes.md"));
    expect(deletePrompt(user, "notes")).toBeUndefined();
    expect(() => savePrompt(user, "../escape", "x")).toThrow(RangeError);
    expect(() => deletePrompt(user, "../escape")).toThrow(RangeError);
    expect(listPrompts(join(base, "nowhere"), join(base, "nothing"), fence)).toEqual([]);
  });
});

describe("ensureRationPrompt", () => {
  test("writes ration.md from its template when it is missing, and never over an edit (ADR-0032)", async () => {
    const file = join(user, "ration.md");
    expect(ensureRationPrompt(user)).toBe(file);
    expect(await readFile(file, "utf8")).toBe(RATION_TEMPLATE);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    await writeFile(file, "Keep the paths.");
    expect(ensureRationPrompt(user)).toBeUndefined();
    expect(await readFile(file, "utf8")).toBe("Keep the paths.");
  });
});

describe("ensureOutputLimitPrompt", () => {
  test("writes output-limit.md from its template when it is missing, and never over an edit (ADR-0043)", async () => {
    const file = join(user, "output-limit.md");
    expect(ensureOutputLimitPrompt(user)).toBe(file);
    expect(await readFile(file, "utf8")).toBe(OUTPUT_LIMIT_TEMPLATE);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    await writeFile(file, "Go on.");
    expect(ensureOutputLimitPrompt(user)).toBeUndefined();
    expect(await readFile(file, "utf8")).toBe("Go on.");
  });
});

describe("a named pipe where a prompt file should be", () => {
  test("is read as no file, and a save over one is refused, as either would wait for good", async () => {
    await mkdir(join(project, ".transparentty", "prompts"), { recursive: true });
    await mkdir(user, { recursive: true });
    execFileSync("mkfifo", [join(project, "AGENTS.md")]);
    execFileSync("mkfifo", [join(project, ".transparentty", "prompts", "code.md")]);
    execFileSync("mkfifo", [join(user, "review.md")]);

    const code = join(project, ".transparentty", "prompts", "code.md");
    expect(readAgentsFile(project, fence)).toBeUndefined();
    expect(readPrompt(user, project, "code", fence)).toBeUndefined();
    expect(listPrompts(user, project, fence)).toEqual([
      { name: "code", from: "project", file: code, text: "", refused: { why: "not_a_file" } },
    ]);
    expect(() => savePrompt(user, "review", "Your review.")).toThrow(
      `${join(user, "review.md")} is not a regular file.`,
    );
    // The project's pipes are said; the user's is not, as the user's files pass no fence.
    expect(refused).toEqual([
      { file: join(project, "AGENTS.md"), why: "not_a_file" },
      { file: code, why: "not_a_file" },
    ]);
  });
});

describe("the fence on a project's files", () => {
  test("refuses an AGENTS.md whose link leads outside the project, so the file it leads to is never read", async () => {
    await mkdir(join(base, "outside"));
    await writeFile(join(base, "outside", "settings.json"), '{ "ANTHROPIC_API_KEY": "secret" }');
    await symlink(join(base, "outside", "settings.json"), join(project, "AGENTS.md"));

    expect(readAgentsFile(project, fence)).toBeUndefined();
    expect(refused).toEqual([{ file: join(project, "AGENTS.md"), why: "outside" }]);
  });

  test("reads one whose link stays inside, and refuses one that leads to the deny list", async () => {
    await mkdir(join(project, "docs"));
    await writeFile(join(project, "docs", "agents.md"), "Run the tests.");
    await symlink(join("docs", "agents.md"), join(project, "AGENTS.md"));
    expect(readAgentsFile(project, fence)).toEqual({
      file: join(project, "AGENTS.md"),
      text: "Run the tests.",
    });

    await rm(join(project, "AGENTS.md"));
    await writeFile(join(project, ".env"), "ANTHROPIC_API_KEY=secret");
    await symlink(".env", join(project, "AGENTS.md"));
    expect(readAgentsFile(project, fence)).toBeUndefined();
    expect(refused).toEqual([{ file: join(project, "AGENTS.md"), why: "denied" }]);
  });

  test("refuses the prompts of a project's prompts folder that leads outside, gives yours instead, and lists theirs as refused", async () => {
    await mkdir(join(base, "outside"));
    await writeFile(join(base, "outside", "code.md"), "Theirs.");
    await mkdir(join(project, ".transparentty"));
    await symlink(join(base, "outside"), join(project, ".transparentty", "prompts"));
    savePrompt(user, "code", "Yours.");

    const yours = { file: join(user, "code.md"), text: "Yours." };
    const theirs = join(project, ".transparentty", "prompts", "code.md");
    expect(readPrompt(user, project, "code", fence)).toEqual(yours);
    // Theirs is listed without its text, and hides none of yours; a list tells the fence nothing.
    expect(listPrompts(user, project, fence)).toEqual([
      { name: "code", from: "project", file: theirs, text: "", refused: { why: "outside" } },
      { name: "code", from: "yours", ...yours },
    ]);
    expect(refused).toEqual([{ file: theirs, why: "outside" }]);
  });

  test("says why a folder or a loop of links is not read, and nothing of a file that is not there", async () => {
    const file = join(project, "AGENTS.md");
    expect(readAgentsFile(project, fence)).toBeUndefined();
    await symlink(join(project, "gone.md"), file);
    expect(readAgentsFile(project, fence)).toBeUndefined();
    expect(refused).toEqual([]);

    await rm(file);
    await mkdir(file);
    expect(readAgentsFile(project, fence)).toBeUndefined();
    await rm(file, { recursive: true });
    await symlink("AGENTS.md", file);
    expect(readAgentsFile(project, fence)).toBeUndefined();
    expect(refused).toEqual([
      { file, why: "not_a_file" },
      { file, why: "unreadable", code: "ELOOP" },
    ]);
  });
});
