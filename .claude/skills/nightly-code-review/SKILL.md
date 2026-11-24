---

name: nightly-code-review
description: transparentty's unattended overnight code review. Use when the owner says "let's do our nightly code review" (or "nightly review", "overnight review"). Reviews what changed since the last nightly PR plus one rotating deep-dive area and up to two queued backlog topics, fixes bugs and code quality without touching design, and opens a PR for the morning.
---

# Nightly code review

The owner says "let's do our nightly code review" and then leaves for several hours. They can't answer anything until morning, so after one check with them at the start (step 0), never stop to ask: decide, write the decision down in the PR, and keep going. The result is one PR they review in the morning.

**This run is the one exception to `CLAUDE.md`'s working agreement.** Invoking this skill is the owner asking for these things, without a concept brief or a stop after each fix:

- a commit per fix on the session's own branch;
- rows added to or removed from the Known debts table of the handoff notes;
- topics moved in `BACKLOG.md`;
- a pushed branch and a PR.

The unattended run never touches `main`. `main` moves only in the morning, by a fast-forward, when the owner says so. Everything else in `CLAUDE.md` still holds: the architecture rules, the conventions, tests that never touch the network, and never reading `.env` or the settings file.

The owner's choices that shape every run (first made for another project on 2026-10-25, adapted to transparentty on 2026-11-14):

- **Scope:** everything merged since the last nightly review, plus one older area of the code on a rotation (table below), so the whole codebase is covered about every eight nights.
- **Backlog:** topics the owner queued in `BACKLOG.md` (next to this file), up to two a night, oldest first.
- **Fix limits:** fix bugs, performance and code quality, and move small pieces where it helps organisation. Never change any of these; they become questions in the PR:
  - the bytes of a request sent to a provider;
  - the kind or the fields of an event;
  - text the user reads in the terminal or the page;
  - the page's look (the owner has reserved a pass over the interface for later);
  - the names and defaults of configuration variables;
  - anything decided in an ADR in `docs/adr/`, in `docs/architecture.md`, or in the handoff notes' section "Decisions made in conversation that are not in an ADR";
  - `CLAUDE.md`, where a disagreement with the code is a question, never an edit;
  - dependencies.

  No ADRs are written, and no big rewrites happen: splitting `src/core/turn.ts` is a question, not a fix.
- **Scale:** a multi-agent workflow capped at about 10 agents: reviewers by area, a skeptic for each reviewer's findings, then fixes in priority order.
- **Permissions:** the session must be in a mode that doesn't prompt (`auto` or `bypassPermissions`). Step 0 checks it.
- **Delivery:** a GitHub PR from the session's branch, merged in the morning by a fast-forward of `main`.
- **Deferred findings:** rows in the "Known debts" table of `docs/agents/next-session.md` (step 4).

## 0. Start (one check with the owner, then go)

Anything in steps 1 to 3 that fails goes into the start check (step 9), and the run doesn't start until the owner has settled it.

1. **Where you are.** `git rev-parse --show-toplevel` must be under `/home/sa0e/Projects/transparentty/.claude/worktrees/`. `git branch --show-current` must not be `main`. `test -e .env` must fail: test only whether it exists, never read it. Bun loads `.env` from the folder it starts in, so this is what keeps the owner's keys out of every run tonight. The primary checkout has one; a worktree doesn't. `git status --short` must print nothing.
2. **The right branch.** `git fetch`, then `git merge --ff-only origin/main`. Afterwards `git rev-list --count origin/main..HEAD` must print 0. The one exception is stacking on an open nightly PR (step 1).
3. **This skill is the committed one.** `git ls-files --error-unmatch .claude/skills/nightly-code-review/SKILL.md .claude/skills/nightly-code-review/BACKLOG.md` succeeds, and `git diff --quiet origin/main -- .claude/skills/nightly-code-review CLAUDE.md` passes. An older, untracked copy of this skill may sit in the primary checkout. That copy is the owner's to set aside, not yours.
4. `bun install`. React and `dockview-react` are dependencies of the `gui` workspace.
5. **The handoff notes.** `CLAUDE.md` asks for `docs/agents/next-session.md` before work. It is about 300 KB, so read only three of its sections:
   - "Known debts": a debt already listed is not a finding;
   - "Decisions made in conversation that are not in an ADR": behaviour the owner chose that can look like a bug;
   - "Environment facts that cost time": this machine's traps, such as the zsh quirks, `pkill -f`, Biome, the stand-in and the built-in browser.

   Find each with `grep -n '^## ' docs/agents/next-session.md` and read between the headings. Note the line ranges: the reviewers get them (step 3).
6. Find the range, the area and the topics (step 1), so the check can say what tonight covers.
7. `request_keep_awake` with `until: "session_idle"`.
8. **The permission mode.** Read `permissionMode` with `get_session` (`"self"`). If it is `default`, `acceptEdits` or `plan`, the first workflow launch, push or PR would wait until morning. Say so in the start check and ask the owner to switch before leaving. Never raise the mode yourself after they leave: the approval card would wait until morning too.
9. **The start check** (the owner asked for it): before going off alone, ask once whether there's anything you need from them. In one message, say what tonight covers (the range, the deep-dive area, the backlog topics), the permission mode, and anything that failed above. Also name anything only they can settle before you go: a topic they'd like looked at tonight, work about to land on `main` that should be in the range, an open nightly PR (step 1), anything that would otherwise block. Ask it with `AskUserQuestion` and wait for that one answer. Once it's settled, tell them in one line that you have what you need and they're free to leave. From then on, don't stop to ask.

## 1. Find the range, the area and the topics

- **The last nightly PR:** `gh pr list --state all --search "Nightly review in:title sort:created-desc" --limit 5 --json number,title,body,headRefName,mergeCommit,state`. Take the highest-numbered PR whose title starts with `Nightly review ` and whose body ends with the marker comment `<!-- nightly-review head=<sha> area=<key> -->`.
- **Range:** `<that head>..origin/main`. If there's no marker (the first run), use `047af59`, the plan of Milestone 5: the newest code, which no nightly has seen. If the last nightly PR was closed without being merged, still review from its `head`, and say in the PR what it overlaps.
- **The last nightly PR still open** (the owner skipped a morning): name it in the start check and ask whether to merge it first by the morning steps. If it stays unmerged, start tonight from its branch (`git merge --ff-only origin/<its headRefName>`), so its fixes, its Known debts rows and its `BACKLOG.md` moves are in tonight's tree. Say in tonight's PR that it stacks on that one.
- **Area:** the one after the marker's `area` in this table, wrapping round. First run: `edges`.
- **Backlog topics:** the first two bullets under **Open** in `BACKLOG.md` (fewer if there are fewer).

Each area includes the `*.test.ts` files next to its sources.

| key          | what                                                                                                                                                                                                                                                                        |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `edges`      | `src/main.ts`, `src/config/`, `src/server/` (the local protocol and its security boundary, ADR-0009), `src/ui/`                                                                                                                                                             |
| `turn`       | in `src/core/`: `turn`, `history`, `selection`, `reasoning`, `accumulator`, `reply`, `context`, `command`                                                                                                                                                                   |
| `events`     | the rest of `src/core/` (`agent-event`, `event-log`, `wire-observer`, `wire-recorder`, `sse`, `retry`, `silence`, `errors`, `usage`, `stream-event`, `provider`, `tool`) and `src/tools/`                                                                                   |
| `providers`  | `src/providers/` (both adapters, the shared stream code, the contract suite)                                                                                                                                                                                                |
| `page-model` | `gui/src/*.ts`: the page's view models, connection and event store                                                                                                                                                                                                          |
| `page-view`  | `gui/src/*.tsx`, `gui/src/styles.css`, `gui/index.html`, `gui/package.json`, `gui/tsconfig.json`                                                                                                                                                                            |
| `tooling`    | `scripts/`, `update.fish`, `test/fixtures/`, the root config files (`package.json`, `tsconfig.json`, `biome.json`, `.gitignore`, `docs/settings.md`), and `CLAUDE.md` and `docs/architecture.md` checked against the code (a difference in `CLAUDE.md` is a question)       |
| `local`      | `src/agents/`, `src/prompts/`, `src/session/` and `src/system/`: what lives on this machine around the agent (the user's profiles and memories, prompts and `AGENTS.md`, sessions and their locks, the browser and the file manager); and `desktop/`, the window (ADR-0033) |

Every tracked code file was in exactly one row on 2026-11-23. Some files are in no row, on purpose:

- the ADRs, the research notes and `docs/investigate.md`: the owner's, read for context and never edited, not even a stale path (a stale one is a question);
- the handoff notes and `docs/roadmap.html`;
- `bun.lock`;
- this skill's folder.

A new folder that fits no row is reviewed with the area nearest to it, and the PR asks under "Questions for you" which row it belongs to.

If the range is empty, the deep-dive and any backlog topics alone are the run. If it's large (several days of work), changes in the area that's the _next_ run's deep-dive can be left to it; say so in the PR.

## 2. Baseline (before any change)

- Run the three steps of `bun run check` one at a time, because `check` joins them with `&&` and one failure hides the rest: `bun run typecheck`, `bun run lint`, `bun test`. Record what already fails: a fix must not be blamed for it, and the PR says it failed before. Keep the test count and any lint warnings to compare at the end.
- `bun run gui:build`: the page must build.
- `bun scripts/capture-offline.ts <scratchpad>/before`. It runs the program offline against `scripts/stand-in.ts` in five situations, with and without `--wire`, and saves what it printed and how it ended: 30 files. Two runs on the same code were identical on 2026-11-14. It uses fixed ports 41990 and 41991, so only this session runs it, never a reviewer.
- **What the captures prove, and what they don't.** They prove one thing: the first request of a text-only turn through the Anthropic adapter, and the terminal's output for it. The stand-in's recording has no tool call, so the captures never reach a second round with tool results, the OpenAI-compatible adapter, serve mode or the event log. For those, the tests are the guard: the expected request bodies and events in `src/providers/anthropic/wire.test.ts`, `src/providers/openai-compatible/wire.test.ts`, `src/providers/contract.test.ts`, `src/core/turn.test.ts`, `src/core/selection.test.ts` and `test/fixtures/`. A fix that needs one of those expectations changed is a question, not a fix.
- **Never run the program against a real provider.** A run with a real key is a billed call to Anthropic, or a call to the owner's endpoint on their local network. **The session's shell exports its own `ANTHROPIC_BASE_URL`, which points at a real host.** So a run that inherits the shell and leaves out one variable can reach it. Start the program, or any script that could reach a provider, only with a clean environment, as `scripts/capture-offline.ts` does:
  - the stand-in: `bun scripts/stand-in.ts 41995`;
  - the agent: `env -i PATH="$PATH" HOME="$HOME" XDG_CONFIG_HOME=<scratchpad>/config ANTHROPIC_API_KEY=offline ANTHROPIC_BASE_URL=http://127.0.0.1:41995/ok TRANSPARENTTY_SERVER_PORT=41996 TRANSPARENTTY_SERVER_TOKEN=<32 or more characters> bun src/main.ts --serve 2><scratchpad>/agent.err`.

  The path after the port picks what the stand-in does (`ok`, `slow`, `cut-record`, `cut-between`, `bad-request`). Without it the stand-in answers 404. Never use ports 41990 or 41991. Never pass `--env-file`, and never copy `.env` in. Always set `XDG_CONFIG_HOME` to a folder in the scratchpad: without it the program reads the owner's settings file, `~/.config/transparentty/settings.json`, keys and endpoints included (ADR-0049).

## 3. Review (Workflow tool)

Load the `workflow-authoring` skill and run one workflow. This skill's instruction is the owner's opt-in to it.

- **The files.** List the range's changed files with `git diff --numstat <range> -- src gui desktop scripts test update.fish package.json tsconfig.json biome.json .gitignore docs/settings.md CLAUDE.md docs/architecture.md`, counting tests and fixtures with their sources. Range files in tonight's deep-dive area go to the deep-dive group only. Split the rest into 3-4 groups of similar size by area; neighbouring areas may share a group (`turn` with `events`, `providers` with `scripts/`, `page-model` with `page-view`). The deep-dive area is a group of its own. One reviewer per group (4-5 agents), each piped into one skeptic for that reviewer's findings (4-5 agents). About 10 agents in all.
- **Backlog topics.** Each one is a group of its own (a reviewer and a skeptic), free to read whatever files the topic needs, under the same fix limits. It takes a range group's slot: 3-4 range groups with no topics, 3 with one, 2 with two.
- **What every reviewer and skeptic is told.** Pass the notes' line ranges from step 0 in the workflow's `args`, since a workflow script can't read files. Give each one:
  - the diff range, their files and the fix limits above;
  - in so many words, whatever `CLAUDE.md` says: don't read `docs/agents/next-session.md` whole. Read only the line ranges of "Known debts" and "Decisions made in conversation that are not in an ADR". A listed debt or a recorded decision is not a finding;
  - to read the ADR that covers a behaviour before calling it a bug: much that looks odd was chosen.
- **What reviewers look for:**
  - correctness bugs, each with a concrete failing scenario: inputs or events in, wrong output, wrong event or crash out;
  - breaches of `CLAUDE.md`'s architecture rules:
    - `src/core/` touching HTTP, the filesystem, the terminal or `process`, or importing anything outside `src/core/` (its tests may import `test/fixtures/`);
    - wiring outside `src/main.ts`, a DI container, or a module-level singleton;
    - `gui/` importing from `src/` anywhere but `src/core/`;
    - a past message mutated or reordered;
    - a tool failure thrown instead of returned;
    - model input not validated before a tool runs;
    - behaviour with no event to show it;
    - a credential not redacted;
  - breaches of its conventions:
    - `Bun.*` outside tests and `scripts/`, in `src/` or `gui/src/`;
    - display formatting or ANSI outside `src/ui/` and `gui/`;
    - a hard-coded colour instead of a semantic token;
    - a run-time dependency in `src/`;
    - a test that can reach the network;
  - async waste and leaks:
    - an abort listener, timer or interval never removed;
    - a stream reader never released or cancelled;
    - a promise rejection nobody handles;
    - a React effect without its cleanup;
    - work redone on every render or every event that could be done once;
  - type holes: an `as` cast or a `!` that hides `undefined`, or a `Record<string, unknown>` read without a check;
  - tests that can't fail;
  - dead or duplicated code;
  - stale comments and docs;
  - names that mislead;
  - Biome warnings.

  Each finding: file, line, what goes wrong, a proposed fix, and whether the fix would change the request bytes, an event, or anything the user sees.
- **The skeptic** tries to refute each finding by reading the code (and, where it helps, running `bun test <file>`), and marks it CONFIRMED, PLAUSIBLE or REFUTED. Only CONFIRMED findings get fixed. PLAUSIBLE ones go in the PR as notes.
- **Reviewers and skeptics only read.** All edits happen in step 5, in this checkout. They may run `bun test`, `bun run typecheck` and scripts of their own in the scratchpad, and must keep to step 5's shell rules. They start no server (no stand-in, no agent) and never run the program. They never read `.env` and never run `scripts/capture-offline.ts`.

## 4. Triage

Sort the confirmed findings into:

- **Fix:** bugs first (crashes, a turn that hangs, lost or misattributed events, a leaked credential, wrong results), then performance, then quality and organisation, then docs.
- **Ask:** anything that touches the fix limits. It goes in the PR under "Questions for you" with the finding, the options in plain words, and a suggested answer. Don't change it.
  - The test is whether the intended behaviour is clear, not whether the user would notice. A bug whose fix restores what the code, its comments or an ADR plainly mean is a fix, even if it shows: an event the ADR says carries a field that it lacks, or a panel that drops a round the history holds. A fix that needs a new rule, a new word on screen or a new event field is a question. The obviously safe part of it can still be fixed.
- **Perf findings marked PLAUSIBLE:** if a number is cheap to get, get it with a timing script in the scratchpad run with `bun <absolute path>`, and put it in the PR.
- **Defer:** confirmed but too big or too risky for one night. Each one becomes a row at the end of the "Known debts" table of `docs/agents/next-session.md`, as `| <debt> (nightly review YYYY-MM-DD) | <planned fix> |`.
  - Biome pads every row of that table to its widest cell, so keep the debt under 450 characters, the date included, and the planned fix under 130. Put no `|` inside a cell.
  - After `bun run format`, `git diff --stat docs/agents/next-session.md` may show only the rows you added or removed. If it shows more, shorten the row.
  - A debt that a fix pays off tonight loses its row.
  - That table is the only part of the handoff notes this run edits. The rest of the notes and `docs/roadmap.html` are rewritten when a working session ends, not here.
  - The PR names the rows it added or removed.

## 5. Fix

- One commit per fix, or per small group of fixes in the same place, in the project's commit style. The subject is a plain sentence saying what changes, such as "Release the stream reader when a reply is stopped". Then a short paragraph on why, a body of bullets, and the co-author line the session gives for commits. Stage files by name (`git add <paths>`), never with `git add -A` or `git commit -a`.
- Where practical, add a check next to the source in its `*.test.ts` that fails before the fix and passes after; shared fixtures live in `test/fixtures/`. React components have no unit tests (ADR-0010): what a component decides belongs in a view model or a plain function, which does. Run that test file after each fix. To see it fail: copy the fixed file to the scratchpad, `git show HEAD:<file> > <file>`, run the test, copy the fix back. Never use `git stash` (it's shared with other sessions).
- Run `bun run format` after every edit and before the checks: Biome rewrites files, Markdown included, and lint fails until it has. Re-read a file before editing it by exact match after a format.
- The shell is zsh:
  - a `$LIST` of paths doesn't split into words (write the paths out in the loop);
  - `echo ====` is an error;
  - quote globs (`--include='*.ts'`);
  - write `"${branch}:path"`, not `$branch:path`.

  `pkill -f <pattern>` kills the shell running it when the pattern matches its own command line, so stop a background process by its process id.
- **Some built-in safety checks ask a person in every permission mode, and nobody will answer.** Never `rm -rf` a path held in a variable. To capture again, write to a new directory (`<scratchpad>/after2`) rather than clearing an old one, and delete only by a literal absolute path. Avoid zsh-only parameter flags such as `${(P)name}`, and keep commands plain enough for the checker to read.
- Match the surrounding code: two-space indent, double quotes, doc comments in plain words. Follow the strict compiler settings listed in the environment facts: `noPropertyAccessFromIndexSignature` (read a `Record` field by destructuring), `exactOptionalPropertyTypes`, `erasableSyntaxOnly` and `noUncheckedIndexedAccess`. `tsconfig.json` has more.
- Push the branch after the first fix, and open the PR as a **draft** then (step 7's format, with what's done so far). If the run is cut off (usage runs out), the morning still has a PR. Update it as fixes land.
- In `BACKLOG.md`, move each topic covered tonight from **Open** to **Covered**, ending it with ` (PR #N)`. A topic only partly covered stays in **Open** with a short note of what's left. This lands with the PR, so a night that's never merged leaves its topics open.
- Never:
  - read, print or copy `.env` or `~/.config/transparentty/settings.json`, or pass `--env-file`;
  - make a live or billed call, or call the owner's local-network endpoint;
  - set a switch that turns on a live test;
  - edit `CLAUDE.md`, `docs/investigate.md` (the owner's ideas), the research notes or the ADRs;
  - touch `docs/roadmap.html`, or the handoff notes outside the Known debts table;
  - add a dependency;
  - push or merge to `main`;
  - delete branches or drop stashes;
  - touch the primary checkout's own files (anything under `/home/sa0e/Projects/transparentty` outside `.claude/worktrees/`) or any worktree other than this session's;
  - change firewall rules (OpenSnitch filters this machine's outbound connections).
- **A fix in `gui/`** is checked by its tests first. Where only the page can show it, run `bun run gui:build`, then start the stand-in and the agent with the clean environment from step 2 (`/slow` makes streaming visible). Open `http://127.0.0.1:41996/#token=<the token>` in the built-in browser. Read the page with a script rather than trusting a screenshot, and mask the token in anything shown. Stop both processes by their process id before step 6. Run long things in the background with Monitor.

## 6. Verify

- `bun run format`, then `bun run typecheck`, `bun run lint`, and `bun test` twice (to catch flaky tests). Everything that passed at the baseline must still pass. No new lint warnings.
- `bun run gui:build`: the page still builds.
- `bun scripts/capture-offline.ts <scratchpad>/after` (a directory that doesn't exist yet), then `diff -r <scratchpad>/before <scratchpad>/after`. The captures must be identical. A difference is a change in the request bytes or the terminal's output, which is outside the fix limits. Find the fix that caused it and undo it. Keep it only if it restores what an ADR plainly says, and then show the diff in the PR and say why.
- If something can't be verified offline, say so in the PR.

## 7. The PR

- Title: `Nightly review YYYY-MM-DD: <the two or three most important fixes>`.
- **A night with nothing to commit** (every finding refuted or turned into a question, nothing deferred, no backlog topic covered) still gets a PR, so the questions and the marker are recorded. Make one empty commit (`git commit --allow-empty`, subject `Nightly review YYYY-MM-DD: nothing to fix`), push it and open the PR. The owner may close it unmerged; a closed PR's marker still counts (step 1).
- The owner is learning from this project, and their background is C#, not web development. So the body is plain sentences saying what changes, most important first. Each fix says what went wrong, why it went wrong, and what the fix does. Where a TypeScript, React or web idiom is involved, add a comparison with what they know from C#: an `AbortSignal` is a `CancellationToken`, a React effect's cleanup is `Dispose`. A name from the code is explained in the same sentence it appears.
- Body layout:
  1. A line saying the range, the deep-dive area, how many findings were confirmed and refuted, and the test result (N tests pass, captures identical).
  2. **Serious**.
  3. Sections by area.
  4. **Backlog topics**: per topic, what was looked at and what came of it (fixes, questions, or nothing found).
  5. **Tests**.
  6. **Questions for you**.
  7. **Not done**: what was deferred to Known debts, naming the rows, or cut off.
  8. **Failing before tonight**, if anything was.
- End the body with the marker on its own line: `<!-- nightly-review head=<origin/main sha reviewed> area=<key> -->`, then the attribution line the session gives for PR descriptions.
- Mark it ready (`gh pr ready`), then send one push notification: the PR number and the headline. Then call `get_status`, and call `bind_pr` with the PR's URL only if it shows no PR. Don't enable auto-merge.

## In the morning

The owner reviews the PR on GitHub. Merge only when they say so. Merging keeps `main`'s history linear, as all of this project's history is:

1. In the primary checkout (`/home/sa0e/Projects/transparentty`, where `main` is checked out), check that the only changes are the owner's untracked files. Then `git fetch` and `git merge --ff-only origin/<the nightly branch>`, and push `main`. GitHub sees the PR's commits on `main` and marks it merged.
2. If `main` has moved since the PR was opened, the fast-forward fails. Rebase the nightly branch onto `origin/main` in its worktree, run `bun run format` and the checks of step 6, push the branch with `--force-with-lease`, then fast-forward.
3. An untracked file in the primary checkout at a path the PR adds blocks the fast-forward. It is the owner's: ask before moving it.
4. If the PR touched `gui/`, run `bun run gui:build` in the primary checkout. A running agent keeps serving the old page until it is restarted.
5. Delete the nightly branch on origin (`git push origin --delete <branch>`). Origin holds only `main`. Leave the local branch: git won't delete a branch that a worktree has checked out, and archiving the session cleans it up. Never remove a worktree to get round this.
6. Tell the owner in one line that the handoff notes' list of commits doesn't name the nightly ones. So the next working session's opening check will see commits it doesn't know, and its end-of-session rewrite should add the PR.
