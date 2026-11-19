// O1's live check (ADR-0039, increment 4): the scratch folder the run works in, and the summary of
// the session it leaves. The run itself is the program, in the terminal:
//
//   bun scripts/subagents-live.ts setup <folder>
//   (cd <folder>/project && TRANSPARENTTY_PROFILES_DIR=<folder>/profiles TRANSPARENTTY_PROMPTS_DIR=<folder>/prompts \
//     TRANSPARENTTY_SESSIONS_DIR=<folder>/sessions TRANSPARENTTY_MEMORY_DIR=<folder>/memory TRANSPARENTTY_MAX_ROUNDS=6 \
//     bun --env-file=<path to .env> <checkout>/src/main.ts "<the prompt `setup` prints>")
//   bun scripts/subagents-live.ts summary <session file> <output file>
//
// With ANTHROPIC_API_KEY= (blank) before `bun --env-file`, Anthropic is not set up and the local
// endpoint is the boss too: a rehearsal that costs nothing. `summary` writes each agent's counts,
// calls and last reply, and the checks; never a header, a key or an address; signatures and the
// providers' ids are taken out (`reportOf`).

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentEvent } from "../src/core/agent-event.ts";
import { reportOf } from "./probe-tools-plan.ts";
import { checksOf, dollarsOf, FILES, PROFILE, PROMPT, summaryOf } from "./subagents-live-plan.ts";

const log = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

const [mode, first, second] = process.argv.slice(2);
if (mode === "setup" && first !== undefined) {
  for (const folder of ["project", "profiles", "prompts", "sessions", "memory"]) {
    mkdirSync(join(first, folder), { recursive: true });
  }
  for (const [name, text] of Object.entries(FILES))
    writeFileSync(join(first, "project", name), text);
  writeFileSync(join(first, "profiles", "local.json"), `${JSON.stringify(PROFILE, null, 2)}\n`);
  log(`wrote ${first}: the project's three files and the profile local`);
  process.stdout.write(`${PROMPT}\n`);
} else if (mode === "summary" && first !== undefined && second !== undefined) {
  const events = readFileSync(first, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as AgentEvent);
  const agents = summaryOf(events);
  for (const agent of agents) {
    const who = agent.boss === undefined ? "boss" : `subagent of ${agent.boss}`;
    const seconds =
      agent.from === undefined || agent.to === undefined
        ? "?"
        : ((agent.to - agent.from) / 1000).toFixed(1);
    const calls = agent.calls.map(({ name, ended }) => `${name} ${ended}`).join(", ");
    log(
      `${agent.id} (${who}, ${agent.provider ?? "?"} · ${agent.model ?? "?"}): ${agent.prompts} prompts, ${agent.requests} requests, ${agent.failed} failed, ${seconds} s; calls [${calls}]`,
    );
    log(`  last reply: ${JSON.stringify((agent.reply ?? "").slice(0, 300))}`);
  }
  const checks = checksOf(agents);
  for (const { expects, held } of checks) log(`${held ? "as hoped" : "DIFFERS"}: ${expects}`);
  const dollars = dollarsOf(agents);
  log(
    `Anthropic's share: about $${dollars.toFixed(4)} at Opus 5.5's prices; the local endpoint is free`,
  );
  writeFileSync(second, `${reportOf(JSON.stringify({ agents, checks, dollars }, null, 2))}\n`);
  log(`wrote ${second}`);
} else {
  log("Usage: bun scripts/subagents-live.ts setup <folder> | summary <session file> <output file>");
  process.exit(2);
}
