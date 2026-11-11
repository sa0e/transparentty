# Fork, replay and compare sessions; inspect, edit and resend raw model requests (state as of 2026-11-11)

Reading notes for the report writer:

- "Official" means the vendor's own docs, changelog or blog. Anything else is marked "third-party".
- "Snippet only" means I saw the claim in a search result summary of that page and did not open the page itself. Treat those as lower confidence.
- Verdict vocabulary: EXISTS, PARTIAL, NOT FOUND. "Not found" means I did not find it in the places listed, not that it does not exist.
- Product renames seen during research: Windsurf's docs now redirect to docs.devin.ai and call the product "Devin Desktop", with Cascade described as "the legacy agent" ([Devin Desktop docs](https://docs.devin.ai/desktop/cascade/arena)). The Gemini CLI docs page carries a banner saying Gemini CLI was replaced by "Antigravity CLI" on 2026-06-18 for unpaid-tier and Google One users ([Gemini CLI rewind docs](https://geminicli.com/docs/cli/rewind/)). I did not research either successor product separately.

## Which harnesses can fork or branch a conversation, from where (any message, or only the latest), and what is carried over (files, context)?

### Takeaway

Forking is now common: Claude Code, Codex CLI, Copilot (VS Code and CLI), Warp, OpenCode and Goose all have it, and Codex, Warp, VS Code Copilot and OpenCode can fork from an earlier message rather than only the latest. What is carried over is almost always the conversation only; rewinding files is a separate "checkpoint/rewind" feature that is usually destructive to the current session rather than a branch, and no product I found documents a fork that also gives the branch its own copy of the files as of that past point (Cursor and Windsurf create a worktree per run, but only for new parallel runs, not for a fork from a past point).

### Cited Findings

Claude Code (CLI, VS Code extension, desktop)

- `/branch [name]` "creates a copy of the conversation so far and switches you into it, leaving the original intact"; from the shell the equivalent is `claude --continue --fork-session` or `--resume ... --fork-session`. This forks from the current end of the conversation only. — [Claude Code docs, Manage sessions](https://code.claude.com/docs/en/sessions.md)
- What a branch inherits: conversation history up to that point; "allow for this session" permission grants carry over with `/branch` (same process) but not with `--fork-session` (new process); in-flight background subagents and Bash commands keep running and report into the new branch. Files are not mentioned as copied or isolated. — [Claude Code docs, Manage sessions](https://code.claude.com/docs/en/sessions.md)
- Rewind (`/rewind` or Esc Esc) lists every prompt sent in the session; for a selected prompt the options are "Restore code and conversation", "Restore conversation", "Restore code", "Summarize from here", "Summarize up to here". After restoring, the original prompt is put back in the input "so you can re-send or edit it". A checkpoint is created for every prompt; file snapshots are kept for the 100 most recent checkpoints and about 30 days. — [Claude Code docs, Checkpointing](https://code.claude.com/docs/en/checkpointing.md)
- Rewind is in-place, not a branch: the docs tell users who want to "branch off and try a different approach while preserving the original session intact" to use `/branch` or `--fork-session` instead. — [Claude Code docs, Checkpointing](https://code.claude.com/docs/en/checkpointing.md)
- Rewind limits: files changed only by Bash commands are not tracked; most subagent edits are not restored; symlinked/hard-linked files are skipped. — [Claude Code docs, Checkpointing](https://code.claude.com/docs/en/checkpointing.md)
- Third-party, snippet only: the VS Code extension shows a per-message rewind button offering "Fork conversation from here", "Rewind code to here" and "Fork conversation and rewind code". If accurate, this is a fork from any message that can also rewind the files. I did not confirm this in the official VS Code page. — [third-party guide](https://hussamahmedweb.pages.dev/ai/claude-code/checkpoints-rewind)

OpenAI Codex CLI and Codex app

- `/fork`: "Fork the current chat into a new chat"; Codex "clones the current chat into a new chat with a fresh ID, leaving the original transcript untouched". `codex fork` forks "a previous interactive session into a new chat"; `codex exec fork` can "copy a saved session into a new session". — [OpenAI Codex docs, developer commands (CLI)](https://learn.chatgpt.com/docs/developer-commands.md?surface=cli)
- Fork from an earlier message: "Press Escape twice with an empty composer to edit the previous user message and fork the chat from that point." — [OpenAI Codex docs, developer commands (CLI)](https://learn.chatgpt.com/docs/developer-commands.md?surface=cli)
- `/side` starts "an ephemeral side chat" whose transcript is separate from the parent chat. — [OpenAI Codex docs, developer commands (CLI)](https://learn.chatgpt.com/docs/developer-commands.md?surface=cli)
- Third-party: `/fork` arrived in early 2026, `codex exec fork` in v0.148.0 (2026-08-18); a bug in 0.147.0 made Esc-Esc backtrack fail with "Failed to branch". Version numbers come from blogs, not the official changelog. — [third-party blog on v0.148](https://codex.danielvaughan.com/2026/08/26/codex-cli-v0148-export-cost-visibility-session-fork-workflow/); [third-party bug write-up](https://aident.ai/blog/fix-codex-esc-esc-backtrack-prompt-not-found)

GitHub Copilot (VS Code agent mode, CLI, coding agent)

- VS Code 1.110 (February 2026) added `/fork` "to create a new session that inherits the current conversation context"; GitHub's changelog says you can branch from any checkpoint. Snippet only. — [VS Code 1.110 release notes](https://code.visualstudio.com/updates/v1_110); [GitHub changelog, 2026-03-06](https://github.blog/changelog/2026-03-06-github-copilot-in-visual-studio-code-v1-110-february-release/)
- VS Code team blog (2026-03-05): type `/fork` to copy the full conversation, or "use the fork button at a specific checkpoint to fork the conversation up until that point". Snippet only. — [VS Code blog](https://code.visualstudio.com/blogs/2026/03/05/making-agents-practical-for-real-world-development)
- July 2026 releases moved this toward "peer chats": explore a different approach "from any point in your conversation", with the peer chat keeping the original context. Snippet only. — [GitHub changelog, 2026-07-30](https://github.blog/changelog/2026-07-30-github-copilot-in-visual-studio-code-july-2026-releases/)
- Copilot CLI rewind: Esc twice, `/undo` or alias `/rewind` opens a picker of the session's prompts; choose "Conversation only" or "Conversation + files". File restore covers only files Copilot changed and skips files the user edited since. "Cannot be undone"; later history is permanently removed. Works outside Git repos. — [GitHub docs, Rolling back changes in Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli/roll-back-changes)
- Copilot CLI `/fork` (alias `/branch`): added in v1.0.45, copies the current session into a new independent session; v1.0.47 (2026-05-13) added an optional name. Third-party and snippet only; the official rollback page does not mention `/fork`. — [awesome-copilot Learning Hub commit](https://git.cynarski.dev/Awesome/awesome-copilot/commit/2a9fcb4e7c4d94d469a81d83657271495fd7a665); [third-party release tracker](https://havoptic.com/tools/github-copilot)
- Copilot coding agent (cloud): I found session logs (see the event-log question) but no fork or branch feature. — [GitHub docs, Track Copilot sessions](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/track-copilot-sessions)

Warp

- Five ways to fork, including `/fork`, `/fork-and-compact` and `/fork-from`. `/fork-from` opens a searchable list of the conversation's queries; "everything up to and including that exchange is included in the fork, but subsequent messages are excluded". A right-click "Fork conversation from here" on any agent response does the same. — [Warp docs, Conversation forking](https://docs.warp.dev/agent-platform/warp-agents/interacting-with-agents/conversation-forking)
- Carried over: "the same context and history as the original"; "Your selected model and execution profile are preserved in the forked conversation." The page says nothing about file or code state. — [Warp docs, Conversation forking](https://docs.warp.dev/agent-platform/warp-agents/interacting-with-agents/conversation-forking)

OpenCode

- Official API reference has a "Fork session" endpoint whose request body takes a `messageID` (fork at a given message). Snippet only. — [OpenCode API docs, Fork session](https://opencode.ai/v2/docs/api/session/v2-session-fork)
- CLI: `opencode --session <id> --fork`; TUI fork has no default key but can be bound via `session_fork`. Third-party, snippet only. — [third-party OpenCode guide](https://learnopencode.com/en/2-daily/02-sessions)
- `/undo` stages a rollback, restores the affected files and puts the removed prompt back in the composer; sending a new prompt commits the revert and redo is then unavailable. — [OpenCode docs, Snapshots](https://opencode.ai/docs/snapshots/) (snippet only)
- An open pull request adds `/fork-worktree`, which reuses the fork dialog to fork the full session or from a previous user message into a git worktree. This is a PR, not a shipped feature as far as I could confirm. — [OpenCode PR #30874 mirror](https://gh.ali360.cloudns.ch/anomalyco/opencode/pull/30874)

Goose

- Fork is a flag used with resume: it "creates a new session with copied history"; the server API has a fork endpoint that can also truncate history. Snippet only, from documentation mirrors. — [Goose CLI session reference (mirror)](https://www.mintlify.com/block/goose/api/cli/session); [Goose server sessions API (mirror)](https://www.mintlify.com/block/goose/api/server/sessions)

Gemini CLI

- `/rewind` (or Esc twice) lists previous interactions; options are "Rewind conversation and revert code changes", "Rewind conversation", "Revert code changes". It is explicitly "a destructive action for your current session history and potentially your files". No fork or branch is mentioned. Shell-tool and manual edits are not reverted. Page last updated 2026-02-13. — [Gemini CLI docs, Rewind](https://geminicli.com/docs/cli/rewind/)

Cline and Roo Code

- Cline: a checkpoint after each tool use, stored in a shadow Git repository. Restore options are "Restore Files", "Restore Task Only" ("Deletes messages after this point") and "Restore Files & Task". No fork is described; restoring the task is destructive. — [Cline docs, Checkpoints](https://docs.cline.bot/core-workflows/checkpoints.md)
- Roo Code: checkpoints in a shadow Git repository, task-scoped; restore is a hard reset to the checkpoint commit. Snippet only. — [Roo Code docs, Checkpoints](https://docs.roocode.com/features/checkpoints)

Aider

- No conversation fork found. Undo is Git-based: Aider auto-commits LLM changes ("Enable/disable auto commit of LLM changes (default: True)") and `/undo` reverts the last such commit. — [Aider options reference](https://aider.chat/docs/config/options.html); [third-party cheat sheet for `/undo`](https://computingforgeeks.com/aider-cheat-sheet/)

Amp

- Amp had a Fork command (added July 2025) and removed it in January 2026 in favour of "handoff" and thread mentions. Snippet only. — [Amp news, "Stick a Fork in It, It's Done"](https://ampcode.com/news/stick-a-fork-in-it)

Zed agent

- "Any message that you send to the model is editable"; you can click an earlier message and re-submit it. "New From Summary" starts a fresh thread seeded with a summary. The page does not mention fork or branch. — [Zed docs, Agent Panel](https://zed.dev/docs/ai/agent-panel.md)
- A "Restore Checkpoint" button appears on messages after the model edits files; since PR #37801 editing an old message no longer restores the checkpoint automatically. Snippet only. — [Zed docs, Agent Panel](https://zed.dev/docs/ai/agent-panel); [Zed commit mirror for #37801](https://git.secluded.site/zed/commit/96c429d2c3b09739eda0a5acd3fe34c4321a7dbf)

Cursor and Windsurf

- Cursor: `/worktree` runs the rest of a chat in an isolated checkout; `/apply-worktree` and `/delete-worktree` manage it. The worktrees page does not describe forking an existing conversation from a past message. — [Cursor docs, Worktrees](https://cursor.com/docs/configuration/worktrees)
- Windsurf: in Arena Mode users can "sync followup chats to both agents at once, or branch them and take paths individually". — [Windsurf Wave 14 blog, 2026-01-30](https://devin.ai/blog/windsurf-wave-14)

Summary table (fork = original session kept intact)

| Product              | Fork from latest                  | Fork from earlier message                           | In-place rewind of files   | Source quality            |
| -------------------- | --------------------------------- | --------------------------------------------------- | -------------------------- | ------------------------- |
| Claude Code CLI      | Yes (`/branch`, `--fork-session`) | Not as a fork in the CLI docs; rewind is in-place   | Yes                        | Official                  |
| Claude Code VS Code  | Reported                          | Reported ("Fork conversation from here")            | Reported                   | Third-party               |
| Codex CLI            | Yes (`/fork`, `codex fork`)       | Yes (Esc Esc)                                       | Not found                  | Official                  |
| Copilot in VS Code   | Yes (`/fork`)                     | Yes (checkpoint fork button, peer chats)            | Yes (checkpoints)          | Official, snippet only    |
| Copilot CLI          | Reported (`/fork`)                | Not found                                           | Yes (`/undo`, destructive) | Mixed                     |
| Copilot coding agent | Not found                         | Not found                                           | Not found                  | Official                  |
| Cursor               | Not found on the page read        | Not found on the page read                          | Not checked                | Official                  |
| Windsurf             | Branch inside Arena only          | Not found                                           | Not checked                | Official                  |
| Cline                | No fork found                     | No fork found                                       | Yes (destructive)          | Official                  |
| Roo Code             | No fork found                     | No fork found                                       | Yes                        | Official, snippet only    |
| Aider                | No fork found                     | No fork found                                       | Git `/undo`                | Official plus third-party |
| OpenCode             | Yes (`--fork`)                    | Yes (API `messageID`; desktop right-click reported) | Yes (`/undo`)              | Mixed                     |
| Goose                | Yes (resume with fork)            | API fork can truncate                               | Not found                  | Mirror, snippet only      |
| Gemini CLI           | No fork found                     | No fork found                                       | Yes (destructive)          | Official                  |
| Amp                  | Removed January 2026              | Removed                                             | Not checked                | Official, snippet only    |
| Zed agent            | No fork found                     | Edit and re-submit earlier message                  | Yes (Restore Checkpoint)   | Official                  |
| Warp                 | Yes (`/fork`)                     | Yes (`/fork-from`, context menu)                    | Not found                  | Official                  |

### Inferences

- The industry has two distinct primitives that are rarely combined: "fork" copies the conversation and leaves the files alone, and "rewind" restores files but overwrites the current session. Feature A needs both at once (a branch with its own file state as of that past point).
- Where a product does give each run its own files (Cursor `/best-of-n`, Windsurf Arena), it does so with a git worktree per run, which suggests worktrees are the accepted mechanism for isolating branches.
- Amp removing fork to keep the product simple is a data point that conversation forking alone was not seen as valuable enough there; it is one vendor's stated reasoning, not evidence about users in general.
- "Change a permission decision at a past point and rerun" was not described by any source I read. The nearest thing is Claude Code's note that session permission grants carry into a `/branch` but not into a `--fork-session` process.

### Gaps

- Claude Code desktop app: I did not find or read a desktop-specific page on forking; the sessions page says the desktop app keeps its own session list and I did not open the desktop page.
- Cursor: I only read the worktrees page. Cursor's checkpoint and "duplicate chat" behaviour was not checked against current docs.
- Windsurf/Devin Desktop: the Arena docs page did not load its content (the redirect target returned a different page), so Arena details come from the launch blog and a search snippet.
- Roo Code, Goose, OpenCode, Copilot CLI `/fork`, VS Code fork: confirmed only from search snippets or mirrors, not by opening the official page.
- Whether any product's fork-from-earlier-message also restores files into an isolated copy (rather than leaving the working tree as is) is not documented in anything I read, except the unverified third-party description of Claude Code's VS Code extension and the unmerged OpenCode `/fork-worktree` PR.

## Can any harness rerun a past turn on a different model and show the results side by side? With cost and token comparison?

### Takeaway

FEATURE A VERDICT: PARTIAL. Two shipping harnesses run the same prompt on several models in parallel isolated worktrees (Cursor `/best-of-n`, Windsurf Arena Mode), and several can fork from a past message, but I found no shipping harness that combines them: branching from an arbitrary past point with a changed model or permission decision and then showing both runs side by side with tokens, cost and time. Only small third-party record-and-replay tools claim that combination, and I could not verify their claims.

### Cited Findings

- Cursor: "`/best-of-n` runs the same task across multiple models at once", for example `/best-of-n sonnet,gpt,composer fix the flaky logout test`. "Each run gets its own worktree, so the candidates stay isolated from each other and from your main checkout." "`/best-of-n` compares runs only. It does not merge changes back into your main checkout for you." The page does not describe a comparison view and does not mention tokens, cost or time per run. — [Cursor docs, Worktrees](https://cursor.com/docs/configuration/worktrees)
- Cursor staff say the "Use multiple models" toggle is a Cloud/Background Agents feature and not shown in local chat by design; a user thread from April 2026 reports `/best-of-n` falling back to a single agent. Snippet only. — [Cursor forum](https://forum.cursor.com/t/cant-use-mutiple-models-simultaneously/156063); [Cursor forum bug thread](https://forum.cursor.com/t/best-of-n-does-not-run-parallel-model-worktrees-falls-back-to-single-agent/156550)
- Windsurf Arena Mode (Wave 14, 2026-01-30): "will start up 2 side by side Cascade agents with hidden model names"; users pick models or a random "battle group"; follow-ups can be synced to both agents or branched; the user votes for the better result and Elo scores feed a personal and a global leaderboard. The post does not say tokens or time are compared. — [Windsurf Wave 14 blog](https://devin.ai/blog/windsurf-wave-14)
- Windsurf Arena cost: the launch blog says double runs are priced "to cost the same as a single run"; the docs (snippet only) say each battle group runs two models "so the total credit cost per request is double the displayed cost", and that each model gets its own worktree and Arena needs a git-initialised workspace. These two cost statements conflict; the docs are likely the newer one but I could not open them. — [Windsurf Wave 14 blog](https://devin.ai/blog/windsurf-wave-14); [Windsurf docs, Arena (now redirects)](https://docs.windsurf.com/windsurf/cascade/arena)
- Warp: a fork keeps the selected model, and the docs suggest you can "continue down two separate paths in parallel"; no comparison view is described. — [Warp docs, Conversation forking](https://docs.warp.dev/agent-platform/warp-agents/interacting-with-agents/conversation-forking)
- Claude Code: switching model on resume is possible (the resume dialog can appear when resuming "on a different model"), and usage and cost are available per run in `claude -p --output-format json`, but no side-by-side comparison of two sessions is described. — [Claude Code docs, Manage sessions](https://code.claude.com/docs/en/sessions.md)
- Zed: models can be switched mid-thread and earlier messages re-submitted; token use is shown for the active thread only. — [Zed docs, Agent Panel](https://zed.dev/docs/ai/agent-panel.md)
- Third-party tools, all snippet only and unverified: OrcaReplay is described as recording Claude Code and Codex sessions, replaying them byte-for-byte with no model calls, and forking a run from any checkpoint onto a different model so the two "race"; Rewind (open source) reports tokens and estimated cost saved per replay and lets forks be diffed against the parent; a Cortivex skill shows the same trace under two models with a cost for each; Capsule (commercial) lets you swap a model or prompt, run the branch and compare outputs side by side. — [OrcaReplay write-up](https://pyshine.com/OrcaReplay-Time-Travel-Record-Replay-Debug-Agents-Source-Tour/); [Rewind on GitHub](https://github.com/risjai/rewind); [Cortivex agent replay skill](https://openskillindex.com/skills/ahmedraoofuddin-cortivex-cortivex-agent-replay); [Capsule](https://capsule-five-delta.vercel.app/)
- Observability playgrounds compare prompt variants side by side on a single captured LLM call (not a whole agent turn): Langfuse lets you "Compare multiple prompt variants alongside each other", each with its own LLM settings and tool definitions. — [Langfuse docs, Playground](https://langfuse.com/docs/prompt-management/features/playground)

### Inferences

- Existing multi-model features start a new task from the current repository state. None of the official pages describes starting a multi-model comparison from an earlier point in an existing conversation.
- The comparison that shipping products offer is about outcome (which diff or answer is better, sometimes by vote), not about resources. Cost, token and time comparison per branch appears to be open ground in mainstream harnesses.
- A harness that already records per-request tokens, cost and duration (as Claude Code does in its telemetry events, see below) has the raw data for such a comparison, so the missing piece is the branching and the view rather than the measurement.

### Gaps

- I did not read Cursor's cloud agents documentation, so how "Use multiple models" presents results (and whether it shows cost) is unknown.
- I could not open Windsurf's Arena docs page, so its current UI, limits and pricing are not confirmed beyond the launch blog.
- The third-party replay tools (OrcaReplay, Rewind, Capsule, Cortivex, coding-agent-vcr) were seen only in search snippets. Their maturity, user base and whether they really produce side-by-side cost and token comparisons are unverified.
- I did not research dedicated parallel-agent orchestrators (apps that run several CLI agents in worktrees) in depth; none surfaced with a documented cost comparison, but I did not search for them specifically.

## Does any harness record a complete enough event log to replay a session, and expose that to users?

### Takeaway

Most harnesses persist a session transcript that is good enough to resume or fork (Claude Code and Codex as JSONL, VS Code as exportable OTLP JSON), but none documents it as a stable, replayable event log; Claude Code explicitly calls its format internal and unstable. Deterministic replay is offered only by third-party proxy recorders, not by the harnesses themselves.

### Cited Findings

- Claude Code stores transcripts as JSONL at `~/.claude/projects/<project>/<session-id>.jsonl`. "Each line is a JSON object: a message, a tool use or result, a record of a request Claude Code sent the model, or a metadata entry. The entry format is internal to Claude Code and changes between versions, so scripts that parse these files directly can break on any release." — [Claude Code docs, Manage sessions](https://code.claude.com/docs/en/sessions.md)
- Claude Code supported script interfaces instead of parsing the file: `claude -p --output-format json|stream-json` (result, session ID, usage, cost), `transcript_path` passed to hooks, and the Agent SDK. `/export` produces a rendered plain-text transcript. — [Claude Code docs, Manage sessions](https://code.claude.com/docs/en/sessions.md)
- Claude Code telemetry logs a `claude_code.api_request` event per request with `model`, `cost_usd`, `duration_ms`, input/output/cache token counts and `request_id`, without any content gate. — [Claude Code docs, Monitoring usage](https://code.claude.com/docs/en/monitoring-usage.md)
- Codex CLI: `/export` exports the conversation as Markdown; `/status` shows session configuration and token usage. The official command page does not mention rollout files. — [OpenAI Codex docs, developer commands (CLI)](https://learn.chatgpt.com/docs/developer-commands.md?surface=cli)
- Third-party: Codex persists sessions as "rollout" JSONL files that resume and fork read from; side-chat content is not saved to the rollout file. — [third-party blog on Codex session lifecycle](https://codex.danielvaughan.com/2026/04/11/codex-cli-session-lifecycle-resume-fork-rollouts); [third-party blog on side conversations](https://codex.danielvaughan.com/2026/06/04/codex-cli-side-conversations-ephemeral-forks-session-branching-patterns/)
- VS Code Copilot: the Agent Debug Logs panel (Preview) gives a chronological event list (timestamp, type, summary) for a session, a tree grouped by subagent, a Summary view with "tool calls, token usage, errors, and total duration", an Agent Flow Chart and a Cache Explorer that compares consecutive model requests. It covers "current and historical sessions. Persisted logs are stored locally." Sessions can be exported as OpenTelemetry (OTLP) JSON and imported again for viewing. Capture must be enabled first and "is not retroactive". — [VS Code docs, Debug chat interactions](https://code.visualstudio.com/docs/agents/agent-troubleshooting/chat-debug-view.md)
- Copilot coding agent: session logs are viewable from the pull request ("View session") and via `gh agent-task view --log` (with `--follow` for live logs); since March 2026 they include setup steps and subagent activity. Snippet only. — [GitHub docs, Track Copilot sessions](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/track-copilot-sessions); [GitHub changelog, 2026-03-19](https://github.blog/changelog/2026-03-19-more-visibility-into-copilot-coding-agent-sessions/)
- OpenCode: `opencode export` exports complete session data as JSON, and sessions can be shared as links. Third-party, snippet only. — [OpenCode CLI share docs (mirror)](https://www.mintlify.com/anomalyco/opencode/cli/commands/share)
- Goose: `goose session export` (CLI only) writes a session to a file or stdout, including JSON; log files are JSONL; `goose session diagnostics` produces a diagnostics bundle. Snippet only. — [Goose docs, Session management](https://block.github.io/goose/docs/guides/sessions/session-management); [Goose diagnostics docs (mirror)](https://mintlify.com/block/goose/troubleshooting/diagnostics)
- Aider: `--chat-history-file` (default `.aider.chat.history.md`), `--llm-history-file` ("Log the conversation with the LLM to this file") and `--restore-chat-history`. — [Aider options reference](https://aider.chat/docs/config/options.html)
- Gemini CLI: rewind "works across chat compression points by rebuilding history from stored session data", which implies a stored session record beyond the live context. — [Gemini CLI docs, Rewind](https://geminicli.com/docs/cli/rewind/)
- Third-party replay tools, snippet only: `coding-agent-vcr` (self-described early alpha) records a Claude Code or Codex turn through a proxy and replays it offline without spending tokens, and can fork a recording at a given turn. — [coding-agent-vcr on PyPI](https://pypi.org/project/coding-agent-vcr/)
- Third-party design note: full replay has to store the inputs and outputs of every external call, because setting temperature to 0 does not make agent runs deterministic. — [third-party article on deterministic replay](https://tianpan.co/blog/2026/04/12/deterministic-replay-debugging-non-deterministic-ai-agents)

### Inferences

- Harness transcripts are designed for resume, not for replay: they record what happened, but vendors do not promise the format or that it contains everything needed to reproduce a run.
- The only replay available today works at the HTTP layer (a proxy records model responses and plays them back), which treats the harness as a black box. A harness that owns a complete, documented event log could offer replay natively; I found no shipping product that advertises this.
- VS Code's choice of OTLP JSON for export and import is the closest thing to a portable, vendor-neutral session log format among the products covered.

### Gaps

- I did not verify the Codex rollout format in OpenAI's own docs or repository; the description is from third-party blogs.
- Cursor, Windsurf, Cline, Roo Code, Amp, Zed and Warp: I did not find or read documentation of an exportable event log. Amp's thread sharing and "Thread Map" surfaced in search but were not read. This is "not checked", not "does not exist".
- Whether any harness exposes a replay command (re-execute a stored session step by step) was searched with generic terms (deterministic session replay, time-travel debugging, coding agent); only third-party tools came back.

## Which harnesses expose the exact request sent to the model, and how (flag, log file, UI panel)? Is the full system prompt and tool list visible?

### Takeaway

Several do, but each differently and mostly read-only: VS Code Copilot has a built-in UI panel (system prompt, context, tool definitions and responses per request), Claude Code can export full request and response JSON through opt-in OpenTelemetry settings, Codex has `codex debug prompt-input`, and Aider can log the LLM conversation to a file. For the rest, users rely on third-party local proxies such as claude-tap or mitmproxy-based tools.

### Cited Findings

GitHub Copilot in VS Code (built-in UI panel)

- The Chat Debug view "shows the request and response details for each model interaction", with sections for System prompt, User prompt, Context, Response and Tool responses. MCP troubleshooting guidance says to check that a tool appears in "the available tool definitions" in this view. Opened via "Show Chat Debug View" or "Developer: Show Chat Debug View". — [VS Code docs, Debug chat interactions](https://code.visualstudio.com/docs/agents/agent-troubleshooting/chat-debug-view.md)
- Another official VS Code page (snippet only) describes it as showing "the raw details of each LLM request and response, including the full system prompt, user prompt, context, and tool invocation payloads". — [VS Code Learn, Debugging agent work](https://code.visualstudio.com/learn/foundations/debugging-and-whats-happening-behind-the-scenes)
- The Agent Debug Logs panel (Preview; setting `chat.agentHost.agentDebugLog.enabled`) lets you expand a model-request event to see its system prompt, and includes a Cache Explorer comparing consecutive requests. — [VS Code docs, Debug chat interactions](https://code.visualstudio.com/docs/agents/agent-troubleshooting/chat-debug-view.md)
- Neither view is described as able to edit or re-send a request; to test a change the docs recommend repeating a comparable request and comparing the same sections. — [VS Code docs, Debug chat interactions](https://code.visualstudio.com/docs/agents/agent-troubleshooting/chat-debug-view.md)

Claude Code (environment variables, telemetry export, debug log)

- `OTEL_LOG_RAW_API_BODIES` (default disabled) emits "the full Anthropic Messages API request and response JSON as `api_request_body` / `api_response_body` log events", including "the system prompt, messages, and tools". `=1` writes bodies inline, truncated at 60 KB by default; `=file:<dir>` writes untruncated bodies to disk with a `body_ref` path in the event. — [Claude Code docs, Monitoring usage](https://code.claude.com/docs/en/monitoring-usage.md)
- With `OTEL_LOG_USER_PROMPTS=1` a `claude_code.system_prompt` event carries the full system prompt; detailed beta tracing adds a `system_prompt_preview` (first 500 characters). Tool definitions appear only in the raw request body. — [Claude Code docs, Monitoring usage](https://code.claude.com/docs/en/monitoring-usage.md)
- A debug log is written to `~/.claude/debug/<session-id>.txt` when `/debug` is on. The page I read mentions it for restore diagnostics, not for request bodies. — [Claude Code docs, Checkpointing](https://code.claude.com/docs/en/checkpointing.md)
- No built-in panel or command for viewing a request inside the CLI was found in the pages read; the telemetry route needs an OTLP collector or the `file:` directory. — [Claude Code docs, Monitoring usage](https://code.claude.com/docs/en/monitoring-usage.md)

OpenAI Codex CLI

- `codex debug prompt-input` renders "the exact model-visible prompt input list as JSON". `/debug-config` prints config-layer diagnostics; `/status` shows configuration and token usage. — [OpenAI Codex docs, developer commands (CLI)](https://learn.chatgpt.com/docs/developer-commands.md?surface=cli)

Aider

- `--show-prompts`: "Print the system prompts and exit (debug)". `--llm-history-file`: "Log the conversation with the LLM to this file". `--verbose`: "Enable verbose output". — [Aider options reference](https://aider.chat/docs/config/options.html)

Roo Code and Cline

- Roo Code has a "Preview System Prompt" button in the Prompts settings tab (user report), and a pull request adds a `roo-cline.debug` setting that shows task-header buttons opening the API and UI history as prettified JSON. Third-party and PR, snippet only; I did not verify the release. — [Roo Code docs, Prompt structure](https://docs.roocode.com/advanced-usage/prompt-structure); [Roo Code PR #9684 mirror](https://github.meowingcats01.workers.dev/RooCodeInc/Roo-Code/pull/9684)
- Cline: no built-in raw request viewer surfaced; its system prompt is described in Cline's own blog and is open source. — [Cline blog, System prompt](https://cline.bot/blog/system-prompt)

Zed agent

- "Open Thread as Markdown" opens the thread as a Markdown file; the docs recommend it for errors or unusual LLM behaviour. No raw request view is described. — [Zed docs, Agent Panel](https://zed.dev/docs/ai/agent-panel.md)

Third-party proxies and viewers (work across harnesses)

- claude-tap: a local reverse proxy and trace viewer that shows system prompts, messages, tools and token usage; supports Claude Code, Codex CLI, OpenCode, Gemini CLI, Cursor CLI and others; offers structural diffs with character-level highlighting between consecutive requests; writes a JSONL trace plus a self-contained HTML viewer per run. Snippet only. — [claude-tap README mirror](https://cdn.jsdelivr.net/gh/liaohch3/claude-tap@main/README.md); [claude-tap on PyPI](https://pypi.org/project/claude-tap/0.1.140/)
- cc-trace: a skill that captures Claude Code's API traffic with mitmproxy. Claude Inspector: a local MITM proxy showing each JSON payload in real time. Snippet only. — [cc-trace SKILL.md](https://cdn.jsdelivr.net/gh/alexfazio/cc-trace@main/SKILL.md); [claude-inspector README](https://cdn.jsdelivr.net/gh/kangraemin/claude-inspector@main/README.md)
- A write-up that intercepted Claude Code's traffic reports the payload as four parts: system prompt, tool definitions, CLAUDE.md content and conversation history. Third-party. — [DEV Community article](https://dev.to/jitangupta/claude-code-is-just-a-while-loop-i-intercepted-the-api-to-prove-it-3nd)
- Security caveat from a third-party guide: several proxy recipes disable TLS verification; trusting the proxy CA for one process is the safer approach. — [third-party MITM guide](https://patrickmccanna.net/?p=1619)

### Inferences

- The demand is real: the number of independent proxy tools built just to see what Claude Code and other agents send suggests that built-in visibility is considered insufficient by a visible group of users. This is inferred from the existence of the tools, not from usage numbers.
- VS Code's Chat Debug view is the only first-party, in-product, per-request inspector I found among the covered products; the others are export paths (Claude Code), one-off dump commands (Codex, Aider) or community tools.
- A harness that shows the exact request in its own UI, with the full tool list, would match VS Code and exceed the terminal agents on this point; that alone is not novel.

### Gaps

- Cursor, Windsurf, Amp, Warp, Goose, OpenCode, Gemini CLI, Copilot CLI and the Copilot coding agent: I did not find first-party documentation of a way to see the exact request. I did not search each product's docs individually for a debug flag, so this is NOT FOUND in the sources read (generic searches plus the pages cited above), not a statement that none exists. For hosted-model products (Cursor, Windsurf, Amp, Warp) the request is typically built server-side or through the vendor's backend, which would make it harder to expose, but I have no source confirming that.
- Whether VS Code's Chat Debug view shows the complete tool JSON schemas, or only names and descriptions, was not stated on the page.
- Whether `codex debug prompt-input` includes tool definitions and the system/developer instructions, or only the input item list, was not stated on the page.
- Claude Code CLI flags such as `--debug` with an API category were not checked against the CLI reference page.

## Does any harness or companion tool let the user edit and resend a single captured request?

### Takeaway

FEATURE B VERDICT: PARTIAL. No covered harness was found to offer edit-and-resend of a captured request inside the product; the capability exists only in standalone observability platforms (Langfuse, LangSmith, Braintrust), which can open a logged LLM call in a playground, change it and run it again. That route needs the harness's traffic to be exported to the platform first, and each playground has format limits (tool calls, OpenAI Responses API), so it is not the "browser devtools" experience on the harness's own exact request.

### Cited Findings

- Langfuse: "You can open a generation from Langfuse Observability in the playground." Select the generation in a trace, then Add to, Playground, Fresh playground; the playground opens with the generation's messages and model settings and "Submit" reruns it. Tools can be defined with JSON schema and tool responses mocked; response formats can be enforced with JSON schema. Limit: "Langfuse supports opening tool-type observations in the playground only when they are in the OpenAI ChatML format." — [Langfuse docs, Playground](https://langfuse.com/docs/prompt-management/features/playground)
- Langfuse community reports (possibly dated) that generation traces containing tool calls did not carry over to the playground. Snippet only. — [Langfuse community thread](https://discord.langfuse.com/m/1278830031568633878)
- LangSmith: from a trace, "Select an LLM run to open in the Playground. Modify prompts and test different model and tool settings." Snippet only. — [LangSmith docs, Observability in Studio](https://docs.langchain.com/langsmith/observability-studio)
- LangSmith limitation reported by a user: the contextual Playground button loaded incomplete prompts for traces from the OpenAI Agents SDK because the Playground does not natively support the Responses API format. Snippet only. — [LangChain forum thread](https://forum.langchain.com/t/prompt-playground-does-not-support-the-responses-api/730)
- Braintrust: select log rows, choose "Iterate in playground", customise settings and create the playground; docs describe extracting prompts and inputs from logs to test variations. Snippet only. — [Braintrust docs, View logs](https://www.braintrust.dev/docs/observe/view-logs)
- Helicone: third-party comparison pages say teams can replay a production request in a playground, modify the prompt and rerun; Helicone's repository describes its playground as a place to "rapidly test and iterate on prompts, sessions and traces". The specific docs page I tried returned 404, and one vendor-written comparison says Helicone was acquired and moved to maintenance mode. Treat all three statements as unconfirmed. — [third-party comparison](https://www.promptlayer.com/blog/llm-observability-platforms-in-2026-the-landscape-compared/); [Helicone on GitHub](https://github.com/helicone/helicone); [Braintrust's comparison article](https://www.braintrust.dev/articles/helicone-vs-braintrust)
- VS Code Copilot: the Chat Debug view and Agent Debug Logs are read-only; the docs do not describe editing or re-sending a request. — [VS Code docs, Debug chat interactions](https://code.visualstudio.com/docs/agents/agent-troubleshooting/chat-debug-view.md)
- Claude Code: raw request bodies can be written to disk (`OTEL_LOG_RAW_API_BODIES=file:<dir>`), which gives a user a JSON file they could resend by hand; no resend feature is described. — [Claude Code docs, Monitoring usage](https://code.claude.com/docs/en/monitoring-usage.md)
- Codex CLI: `codex debug prompt-input` dumps the model-visible input as JSON; no edit-and-resend is described. — [OpenAI Codex docs, developer commands (CLI)](https://learn.chatgpt.com/docs/developer-commands.md?surface=cli)
- Closest in-harness analogue at the conversation level (not the raw request): Claude Code rewind restores the selected prompt into the input "so you can re-send or edit it"; Codex Esc Esc lets you "edit the previous user message and fork the chat from that point"; Zed lets you edit and re-submit any earlier message. These edit the user message only and change the conversation. — [Claude Code docs, Checkpointing](https://code.claude.com/docs/en/checkpointing.md); [OpenAI Codex docs, developer commands (CLI)](https://learn.chatgpt.com/docs/developer-commands.md?surface=cli); [Zed docs, Agent Panel](https://zed.dev/docs/ai/agent-panel.md)
- claude-tap (third-party proxy): search results confirm viewing and diffing of captured requests but did not confirm a replay or resend feature; a separate project named claude-trace-replay surfaced but was not examined. — [claude-tap README mirror](https://cdn.jsdelivr.net/gh/liaohch3/claude-tap@main/README.md)
- Claude Code's OpenTelemetry export and VS Code's OTLP session export are the documented bridges that would let a harness's requests reach an observability platform. — [Claude Code docs, Monitoring usage](https://code.claude.com/docs/en/monitoring-usage.md); [VS Code docs, Debug chat interactions](https://code.visualstudio.com/docs/agents/agent-troubleshooting/chat-debug-view.md)

### Inferences

- The closest prior art is "open in playground" in LLM observability tools. It is built for application developers iterating on their own prompts, not for end users of a coding agent inspecting what the agent sent on their behalf.
- A harness-native version would differ from the playgrounds in three ways that the sources support as currently missing: it would operate on the byte-exact request the harness sent (full system prompt and tool definitions in the provider's native format, with no conversion to ChatML), it would need no external service, and it would be explicit that the resend does not touch the conversation.
- Because the playgrounds struggle with tool calls and non-ChatML formats, agent requests (which are dominated by tool definitions and tool results) are exactly the case they handle least well.
- Combining what exists today, a determined user can approximate Feature B by capturing a request with a proxy or Claude Code's raw-body export and resending it with a generic HTTP client. I found no tool that packages this as one step, but I also did not search exhaustively for small community tools.

### Gaps

- Helicone's current playground capabilities and company status could not be confirmed from first-party docs.
- LangSmith and Braintrust findings are from search snippets of their docs, not from reading the pages.
- I did not check OpenTelemetry-native tools (for example Arize Phoenix, or other OTLP trace viewers with a prompt playground) or LLM gateways (for example LiteLLM, OpenRouter) for replay-from-trace features.
- I did not check generic HTTP debugging proxies' own edit-and-replay functions (for example mitmproxy's request replay) as a documented workflow for coding agents; only capture-oriented guides surfaced.
- Whether any of the covered harnesses has an undocumented or experimental "resend request" developer command is unknown; searches used generic terms (inspect raw request, edit and resend, replay request, playground rerun trace) and returned nothing first-party.
