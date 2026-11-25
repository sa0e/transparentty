/**
 * The agent as the window starts it. `startAgent` is tried with bash in the
 * agent's place and a stand-in for asking whether it answers, so no socket
 * is opened.
 */

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { WINDOWS } from "../../test/fixtures/system.ts";
import { agentSpec, failureOf, findBun, lastLines, startAgent, untilAnswered } from "./agent.ts";

describe("agentSpec", () => {
  const spec = agentSpec({
    repo: "/r",
    folder: "/home/someone/project",
    port: 41990,
    token: "t".repeat(43),
    bun: "/usr/bin/bun",
    env: {
      PATH: "/usr/bin",
      TRANSPARENTTY_SERVER_PORT: "1234",
      TRANSPARENTTY_SERVER_TOKEN: "theirs",
      GONE: undefined,
    },
  });

  test("runs the repository's main.ts with --serve, reading the repository's .env by name, until its stdin ends", () => {
    expect(spec.program).toBe("/usr/bin/bun");
    expect(spec.args).toEqual([
      `--env-file=${join("/r", ".env")}`,
      join("/r", "src", "main.ts"),
      "--serve",
      "--until-stdin-ends",
    ]);
    expect(spec.cwd).toBe("/home/someone/project");
  });

  test("hands over the token and the port in the environment, over any set before", () => {
    expect(spec.env).toEqual({
      PATH: "/usr/bin",
      TRANSPARENTTY_SERVER_PORT: "41990",
      TRANSPARENTTY_SERVER_TOKEN: "t".repeat(43),
    });
    expect(spec.args.join(" ")).not.toContain("t".repeat(43));
  });
});

describe("findBun", () => {
  test("takes the first on the PATH, else the installer's folder, else none", () => {
    const env = { PATH: "/a:/b", HOME: "/home/x" };
    const on = (file: string) => file === "/b/bun" || file === "/home/x/.bun/bin/bun";
    expect(findBun(env, on, "linux")).toBe("/b/bun");
    expect(findBun(env, (file) => file === "/home/x/.bun/bin/bun", "linux")).toBe(
      "/home/x/.bun/bin/bun",
    );
    expect(findBun(env, () => false, "linux")).toBeUndefined();
  });

  test("takes bun.exe on Windows, from its Path, else under USERPROFILE", () => {
    const env = { Path: "C:\\a;C:\\b", USERPROFILE: "C:\\Users\\x" };
    expect(findBun(env, (file) => file === "C:\\b\\bun.exe", "win32")).toBe("C:\\b\\bun.exe");
    const installed = "C:\\Users\\x\\.bun\\bin\\bun.exe";
    expect(findBun(env, (file) => file === installed, "win32")).toBe(installed);
    // npm's shim with no extension would not start there.
    expect(findBun(env, (file) => file === "C:\\b\\bun", "win32")).toBeUndefined();
  });
});

describe("lastLines", () => {
  test("keeps the last lines whole across pieces, and the line still open", () => {
    const output = lastLines(2);
    output.add("one\ntw");
    output.add("o\nthree\nfou");
    expect(output.lines()).toEqual(["three", "fou"]);
  });

  test("cuts a very long line", () => {
    const output = lastLines(5);
    output.add(`${"x".repeat(3000)}\n`);
    expect(output.lines()[0]).toHaveLength(2000);
  });
});

describe("untilAnswered", () => {
  const quick = () => Promise.resolve();

  test("ready once it answers", async () => {
    let asked = 0;
    expect(
      await untilAnswered(
        async () => ++asked === 3,
        () => false,
        1000,
        1,
        quick,
      ),
    ).toBe("ready");
    expect(asked).toBe(3);
  });

  test("exited when it is gone before it answers", async () => {
    let asked = 0;
    const gone = () => asked >= 2;
    expect(
      await untilAnswered(
        async () => {
          asked++;
          return false;
        },
        gone,
        1000,
        1,
        quick,
      ),
    ).toBe("exited");
  });

  test("timeout when it never answers", async () => {
    expect(
      await untilAnswered(
        async () => false,
        () => false,
        30,
        5,
      ),
    ).toBe("timeout");
  });
});

describe("startAgent", () => {
  // Bun itself stands in for the agent, so these run on every system, Windows among them,
  // with the whole environment, as the window gives the agent.
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (value !== undefined) env[name] = value;
  const bun = (script: string) => ({
    program: process.execPath,
    args: ["-e", script],
    cwd: import.meta.dir,
    env,
  });
  const never = async () => false;

  test("keeps what a program printed when it ends before answering", async () => {
    const agent = startAgent(
      bun('console.log("starting"); console.error("no provider is set up"); process.exit(3);'),
      never,
    );
    expect(await agent.ready).toBe("exited");
    expect(await agent.ended).toEqual({ code: 3 });
    expect(agent.lines()).toContain("no provider is set up");
  });

  test("is ready once asked and answering, and stopped by closing its stdin", async () => {
    // What main.ts does with --until-stdin-ends.
    const agent = startAgent(
      bun(
        'process.stdin.on("data", () => {}); process.stdin.once("end", () => { console.log("stdin ended"); process.exit(143); });',
      ),
      async () => true,
    );
    expect(await agent.ready).toBe("ready");
    expect(await agent.stop()).toEqual({ code: 143 });
    expect(agent.lines()).toContain("stdin ended");
  });

  test("is ended with SIGKILL when it does not stop within the grace", async () => {
    const agent = startAgent(bun("setInterval(() => {}, 50);"), never);
    await new Promise((done) => setTimeout(done, 300));
    const ended = await agent.stop(100);
    // Windows has no signals: the kill ends the process at once, and how its end is reported is the runtime's.
    if (WINDOWS) expect(ended).not.toHaveProperty("problem");
    else expect(ended).toEqual({ signal: "SIGKILL" });
  });

  test("says why when the program cannot start", async () => {
    const agent = startAgent({ ...bun(""), program: "transparentty-no-such-program" }, never);
    expect(await agent.ended).toEqual({ problem: "ENOENT" });
    expect(await agent.ready).toBe("exited");
  });
});

describe("failureOf", () => {
  test("gives the system's code a failed fetch carries, or the error's name or words", () => {
    const refused = new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" }),
    });
    expect(failureOf(refused)).toBe("ECONNREFUSED");
    expect(failureOf(new DOMException("The operation timed out.", "TimeoutError"))).toBe(
      "TimeoutError",
    );
    expect(failureOf(new TypeError("fetch failed"))).toBe("fetch failed");
    expect(failureOf("odd")).toBe("odd");
  });
});
