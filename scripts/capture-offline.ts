/**
 * Runs the program offline in five situations, each with and without
 * `--wire`, and saves what it printed and how it ended. Two runs of this
 * script, before and after a change, can then be compared file by file:
 *
 *   bun scripts/capture-offline.ts <before>
 *   … the change …
 *   bun scripts/capture-offline.ts <after>
 *   diff -r <before> <after>
 *
 * With `--wire` the request is printed, so identical captures also prove
 * that the bytes sent did not change.
 *
 * The situations: a whole reply, a stream that breaks off inside a record,
 * one that ends between two records, a 400, and a refused connection. The
 * last is tried three times by the program and takes about three seconds.
 */

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startStandIn } from "./stand-in.ts";

/** Fixed, so the address the program prints under `--wire` is the same on every run. */
const STAND_IN_PORT = 41990;
/** Nothing listens here. */
const DEAD_PORT = 41991;
const PROMPT = "Say hi in five words";
const MAIN = new URL("../src/main.ts", import.meta.url).pathname;

const SITUATIONS: readonly (readonly [name: string, baseUrl: string])[] = [
  ["ok", `http://127.0.0.1:${STAND_IN_PORT}/ok`],
  ["cut-record", `http://127.0.0.1:${STAND_IN_PORT}/cut-record`],
  ["cut-between", `http://127.0.0.1:${STAND_IN_PORT}/cut-between`],
  ["bad-request", `http://127.0.0.1:${STAND_IN_PORT}/bad-request`],
  ["refused", `http://127.0.0.1:${DEAD_PORT}`],
];

const directory = process.argv[2];
if (directory === undefined) {
  console.error("usage: bun scripts/capture-offline.ts <output directory>");
  process.exit(2);
}
const out: string = directory;
await mkdir(out, { recursive: true });

const { PATH = "" } = process.env;
const standIn = await startStandIn(STAND_IN_PORT);
// Each run is a session (ADR-0027); its files go to a folder of their own, removed at the end.
const sessions = await mkdtemp(join(tmpdir(), "transparentty-capture-sessions-"));
// And the user's prompts too (ADR-0030), so no run writes code.md into the real home folder.
const prompts = await mkdtemp(join(tmpdir(), "transparentty-capture-prompts-"));
try {
  for (const [name, baseUrl] of SITUATIONS) {
    for (const wire of [false, true]) {
      // Nothing of the caller's configuration reaches the program but its path, not even the
      // .env of the folder this runs in, which Bun would load without `--no-env-file`.
      const run = Bun.spawn(["bun", "--no-env-file", MAIN, ...(wire ? ["--wire"] : []), PROMPT], {
        env: {
          PATH,
          ANTHROPIC_API_KEY: "anything",
          ANTHROPIC_BASE_URL: baseUrl,
          TRANSPARENTTY_SESSIONS_DIR: sessions,
          TRANSPARENTTY_PROMPTS_DIR: prompts,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exit] = await Promise.all([
        new Response(run.stdout).text(),
        new Response(run.stderr).text(),
        run.exited,
      ]);
      const file = join(out, wire ? `${name}-wire` : name);
      await Bun.write(`${file}.stdout`, stdout);
      await Bun.write(`${file}.stderr`, masked(stderr));
      await Bun.write(`${file}.exit`, `${exit}\n`);
      console.error(`${wire ? `${name} --wire` : name}: exit ${exit}`);
    }
  }
} finally {
  await standIn.stop();
  await rm(sessions, { recursive: true, force: true });
  await rm(prompts, { recursive: true, force: true });
}

/**
 * A wait between two attempts is shortened at random, so its length is taken
 * out, and so are the temporary folders the session and the prompts are in.
 */
function masked(text: string): string {
  return text
    .replace(/trying again in [0-9.]+ s/g, "trying again in N s")
    .replace(/\[session [^,]+, saved in [^\]]+\]/g, "[session S, saved in F]")
    .replaceAll(prompts, "P")
    .replace(/ from \S+\/AGENTS\.md\]/g, " from F/AGENTS.md]");
}
