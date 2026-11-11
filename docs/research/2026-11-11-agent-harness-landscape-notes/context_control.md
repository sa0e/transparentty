# Context control in AI coding-agent harnesses: "context as something the user edits" (state as of 2026-11-11)

Scope note for the report writer. The candidate feature has three parts: (1) evict or pin individual context items, (2) preview the prompt-cache cost of such a change before committing, (3) read and edit the compaction summary before it replaces history. Verdicts per part are in the Takeaways of questions 2, 4 and 3 respectively. Evidence labels used below:

- **[fetched]** = I read the page itself in this session.
- **[search summary]** = the claim comes from a search-engine result summary of the linked page; the page was not read in full. Treat as weaker.
- **[third-party]** = not an official source.
- **[older material]** = could only be confirmed from a page that is dated, archived, or version-pinned before mid-2026.

"NOT FOUND" always means "not found in the sources listed", never "does not exist".

## 1. Which products show a per-category or per-item breakdown of context usage, and how detailed is it?

### Takeaway

A per-category breakdown is now common (Claude Code, Copilot CLI, VS Code, Cursor, Warp), and Claude Code's `/context` goes furthest with a per-item breakdown that names individual memory files. No product in the list was found to show a list of every message and every tool result with its own token count; everything found stops at categories, or at named items only for the static parts (memory files, tools).

### Cited Findings

**Claude Code (CLI and desktop)**

- `/context [all]`: "Visualize current context usage as a colored grid. Shows optimization suggestions for context-heavy tools, memory bloat, and capacity warnings." In fullscreen mode it "collapses the per-item breakdown to keep the grid visible. Pass `all` to expand it". [fetched] — [Claude Code commands](https://code.claude.com/docs/en/commands)
- `/context` gives "a live breakdown by category with optimization suggestions, including which CLAUDE.md and auto memory files loaded". [fetched] — [Explore the context window](https://code.claude.com/docs/en/context-window)
- Desktop app: a Context card in the session details panel shows usage as a percentage and, when opened, what is using the window by category; an earlier layout used a usage ring next to the model picker; `/context` also works in the prompt box. [search summary] — [Desktop application](https://code.claude.com/docs/en/desktop)
- Status line scripts can read context-window usage and a `prompt_cache` object. [fetched, via the prompt-caching and costs pages] — [How Claude Code uses prompt caching](https://code.claude.com/docs/en/prompt-caching), [Manage costs](https://code.claude.com/docs/en/costs)

**OpenAI Codex CLI and Codex app**

- `/status`: "Display session configuration and token usage" (model, approval policy, writable roots, remaining context capacity). `/statusline` configures footer fields including context stats and token counters. No `/context` command is documented. [fetched] — [Codex commands reference](https://learn.chatgpt.com/docs/developer-commands?surface=cli)
- `codex debug prompt-input`: "Render the model-visible prompt input list as JSON". This is a debug dump of the real prompt, not a breakdown with token counts. [fetched] — [Codex commands reference](https://learn.chatgpt.com/docs/developer-commands?surface=cli)
- Codex app: user-filed issues report the context usage indicator (a donut in the composer) being removed, restored as an opt-in setting ("Show context window usage"), and regressing again in later builds; `/status` shows a "Context: N% left" row. These are issue reports, not documentation. [third-party / user reports] — [openai/codex #23794](https://github.com/openai/codex/issues/23794), [#30728](https://github.com/openai/codex/issues/30728), [#33407](https://github.com/openai/codex/issues/33407)

**GitHub Copilot CLI**

- `/context` shows the active model and tokens used out of the window, then a breakdown into System Prompt, Custom Instructions (when present), System Tools, MCP Tools, Messages, Free Space, and Buffer, each with a percentage. [fetched] — [Copilot CLI context management](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/context-management)

**GitHub Copilot in VS Code (agent mode)**

- Hovering the context window indicator in the chat input shows token counts and a per-category breakdown; one VS Code page groups it as "System" (System Instructions, Tool Definitions) and "User context" (Messages, Tool Results). [search summary] — [Your first agent session](https://code.visualstudio.com/learn/foundations/approvals-autonomy-and-context-budget), [Manage agent sessions](https://code.visualstudio.com/docs/agents/run/sessions/manage-sessions)
- The Agent Debug Logs / Chat Debug view exposes full request contents for inspection after the fact. [search summary] — [Debug chat interactions](https://code.visualstudio.com/docs/agents/agent-troubleshooting/chat-debug-view)

**Cursor**

- "You can now see a breakdown of your agent's context usage" (changelog entry dated 2026-05-06, version 3.3), aimed at diagnosing rules, skills, MCPs and subagents. [fetched] — [Cursor changelog 05-06-26](https://cursor.com/changelog/05-06-26)
- The context ring next to the prompt input opens a tray splitting tokens into system prompt, tools, rules, skills, MCP, subagents, summarized conversation, and conversation. [search summary] — [Cursor forum: Context Usage Breakdown](https://forum.cursor.com/t/context-usage-breakdown/159913)
- Community users asked for documentation of what each category contains, and one reported the ring percentage not matching the breakdown after `/summarize`. [third-party / forum] — [Cursor forum thread](https://forum.cursor.com/t/context-usage-breakdown/159913)

**Windsurf**

- JetBrains plugin changelog: v2.10.3 (2025-12-03) "Cascade now displays a real-time context window usage meter in the footer"; v2.12.2 (2026-01-14) "adds a visual indicator to see how much of your context window is currently in use". A meter only; no breakdown was found. [fetched] — [Windsurf JetBrains plugin changelog](https://docs.devin.ai/windsurf/plugins/changelog)

**Cline**

- A context window progress bar shows how much of the window is used with input and output token counts; v3.31 redesigned the task header, moved token details into a hover tooltip, and added a manual compact button. [search summary] — [Cline blog: context window progress bar](https://cline.bot/blog/understanding-the-new-context-window-progress-bar-in-cline), [Cline v3.31](https://cline.bot/blog/cline-v3-31)

**Roo Code** (product shut down 2026-05-15; see Gaps)

- A context bar at the top of the task with a "Condense Context" button beside it; the UI shows context token counts before and after condensing. [fetched] — [Roo Code: Intelligent Context Condensing](https://roocodeinc.github.io/Roo-Code/features/intelligent-context-condensing)

**Aider**

- `/tokens`: "Report on the number of tokens used by the current chat context". `/copy-context`: "Copy the current chat context as markdown". `/map`: "Print out the current repository map". [fetched] — [Aider in-chat commands](https://aider.chat/docs/usage/commands.html)

**OpenCode**

- The compaction and config pages do not describe a context usage display. [fetched] — [OpenCode compaction](https://opencode.ai/docs/compaction/), [OpenCode config](https://opencode.ai/docs/config/)

**Goose**

- Desktop: a coloured circle next to the model name (green, orange near 80%, red at the limit); hover shows tokens used, percentage, total, and a progress bar. CLI: a context label above the prompt with dots, colours, percentage and token counts. No category breakdown described. [fetched] — [Goose smart context management](https://goose-docs.ai/docs/guides/sessions/smart-context-management)

**Gemini CLI**

- `/stats` has `session`, `model` and `tools` subcommands; `model` covers token counts and quota. `/memory show` displays "the full, concatenated content" of loaded memory files. No `/context` command is documented. [fetched] — [Gemini CLI commands reference](https://geminicli.com/docs/reference/commands/)

**Amp**

- The May 2026 rebuild post says users "don't have to watch context percentages anymore"; it does not describe a usage display. [fetched] — [Amp, Rebuilt](https://ampcode.com/news/neo)

**Zed agent**

- "Zed surfaces how many tokens you are consuming for your currently active thread" near the profile selector. No breakdown described. [fetched] — [Zed Agent Panel](https://zed.dev/docs/ai/agent-panel)
- For external ACP agents, a GitHub issue asks for token usage display, i.e. it was missing when filed. [third-party / issue] — [zed #60846](https://github.com/zed-industries/zed/issues/60846)

**Warp**

- A context window usage indicator appears in agent conversation views (hidden below 20% use, red when nearly full); a breakdown lists System Prompt, Tool Definitions, Conversation History, Latest Input, Images, and Other. [search summary] — [Warp docs: interacting with agents](https://docs.warp.dev/agents/local-agents/interacting-with-agents/)
- Expanding the usage amount below a response shows token categories and cost per turn "where detailed usage is available". [fetched] — [Warp: use tokens more efficiently](https://docs.warp.dev/guides/configuration/how-to-use-tokens-efficiently-with-ai-coding-agents/)

### Inferences

- Granularity ladder found, coarse to fine: single meter (Windsurf, Goose, Zed, Cline, Codex) → categories (Copilot CLI, VS Code, Cursor, Warp) → categories plus named static items (Claude Code `/context all`). Nothing found reaches "each message and each tool result as its own row with a token count".
- The itemised part of every breakdown found covers things loaded at startup (memory files, tools, MCP servers). The conversation itself is always one bucket ("Messages", "Conversation History"). A per-turn, per-tool-result list would be new relative to what these docs describe.
- Codex's `codex debug prompt-input` and VS Code's debug view show that "dump the real prompt" exists as a debugging affordance, separate from the user-facing meter. An always-available itemised panel would merge those two things.

### Gaps

- Claude Code `/context all`: the docs say "per-item breakdown" but do not list exactly which item types are itemised beyond memory files and tools. I did not run it. Whether individual messages or tool results appear as rows is not confirmed either way.
- Windsurf editor (as opposed to the JetBrains plugin) was not verified from an official page. A third-party site says the product was renamed "Devin Desktop" in June 2026; I could not confirm this officially, though the official plugin docs now live under docs.devin.ai.
- OpenCode TUI: no official page found describing a token/context display. Not found is not the same as absent.
- Amp: no official page found describing a current context usage display.
- Codex app: only user issue reports found, and they describe a feature that changed several times in 2026. Current state unverified.
- Cursor and Warp category lists come from search summaries, not from pages I read in full.

## 2. Which products let the user remove or pin specific items (files, messages, tool results) in the context, and at what granularity?

### Takeaway

**Verdict for feature part (1), evict or pin individual items: PARTIAL.** What exists is coarser than the candidate feature: file-level add/drop (Aider), turn-level truncation by rewinding or editing a message (Claude Code, Codex, Amp, Zed, Cline), range-level summarisation (Claude Code "Summarize from here / up to here"), and automatic rule-based clearing of old tool results (Anthropic API, Goose, Claude Code). Missing in every product checked: a list where the user selects one arbitrary message or tool result in the middle of history and evicts or pins it. The nearest matches are Zed's text threads [older material] and small third-party extensions for Pi and OpenCode.

### Cited Findings

**File-level add, drop, pin**

- Aider: `/drop` "Remove files from the chat session to free up context space"; `/add`; `/read-only` "Add files to the chat that are for reference only"; `/clear` "Clear the chat history"; `/reset` "Drop all files and clear the chat history". [fetched] — [Aider in-chat commands](https://aider.chat/docs/usage/commands.html)
- Windsurf: "Inline context item pinning: Pin important context items for quick access" (v1.10, 2024-07-25). [fetched, older material] — [Windsurf JetBrains plugin changelog](https://docs.devin.ai/windsurf/plugins/changelog)
- Windsurf official docs caution that pinning too much may slow or hurt model performance. [search summary] — [Windsurf context awareness](https://docs.windsurf.com/context-awareness/overview)

**Turn-level truncation (drop everything after a point)**

- Claude Code `/rewind` menu: "Restore conversation: rewind to that message while keeping current code", plus restore code, restore both. [fetched] — [Claude Code checkpointing](https://code.claude.com/docs/en/checkpointing)
- Codex CLI: pressing Escape twice with an empty composer edits the previous user message and forks the chat from that point; `/fork` branches the chat; `/side` starts an ephemeral side chat. [fetched] — [Codex commands reference](https://learn.chatgpt.com/docs/developer-commands?surface=cli)
- Amp: editing a message means "the context window, the thread, gets reset so that the just-edited message is the new last message"; restore removes a message and everything after it. [fetched, older material: page is marked Archived and "written in November 2025"] — [Context Management in Amp](https://ampcode.com/guides/context-management)
- Zed: "Any message that you send to the model is editable." [fetched] — [Zed Agent Panel](https://zed.dev/docs/ai/agent-panel)
- Cline: editing a message before a summarisation call restores the conversation to that point; checkpoints can restore task state from before a summarisation. [fetched] — [Cline Auto Compact](https://docs.cline.bot/features/auto-compact)
- Warp: `/fork` copies the conversation, `/fork-from` branches from a specific earlier query. [search summary] — [Warp conversation forking](https://docs.warp.dev/agent-platform/local-agents/interacting-with-agents/conversation-forking/)

**Range-level summarisation chosen by the user**

- Claude Code: "Summarize from here: compress the conversation from this point forward into a summary" and "Summarize up to here: compress the conversation before this point into a summary, keeping later messages intact". A "Summarized conversation" marker appears where the messages were; "the original messages stay in the session transcript". [fetched] — [Claude Code checkpointing](https://code.claude.com/docs/en/checkpointing)

**Keeping things out of context in the first place**

- Claude Code `/btw`: "Ask a side question about the current session without adding to the conversation"; subagents keep large reads in a separate window. [fetched] — [Claude Code commands](https://code.claude.com/docs/en/commands), [Explore the context window](https://code.claude.com/docs/en/context-window)
- Copilot CLI: tool output over 20 KiB is saved to a temp file and the model gets a path and preview; threshold set by `COPILOT_LARGE_OUTPUT_THRESHOLD_BYTES`. [fetched] — [Copilot CLI context management](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/context-management)
- OpenCode: `tool_output.max_lines` and `tool_output.max_bytes` cap how much of a tool result is kept (defaults 2000 lines, 51200 bytes). [fetched] — [OpenCode config](https://opencode.ai/docs/config/)

**Automatic clearing of old tool results (rule-based, not user-selected)**

- Claude Code clears "old tool results from context" itself; `/usage` counts the resulting cache miss as an "expected rebuild (compaction or tool-result clearing)". It also removes batches of the oldest images and PDFs when request limits are reached. [fetched] — [Manage costs](https://code.claude.com/docs/en/costs), [Prompt caching](https://code.claude.com/docs/en/prompt-caching)
- Goose "summarizes older tool call outputs in the background and keeps recent ones in full detail", tunable with `GOOSE_TOOL_CALL_CUTOFF`. [fetched] — [Goose smart context management](https://goose-docs.ai/docs/guides/sessions/smart-context-management)
- OpenCode: V1 "tail-turn and pruning behavior" was replaced in V2 by summaries and `compaction.keep.tokens`. [fetched] — [OpenCode compaction](https://opencode.ai/docs/compaction/). A bug report describes pruning replacing read results with "[Old tool result content cleared]" and the agent then editing from stale content. [third-party / issue] — [opencode #59321](https://github.com/anomalyco/opencode/issues/59321)

**Free-form editing of the whole context**

- Zed text threads: "You can freely edit any previous text, including the responses from the LLM", and a whole message block can be deleted. [older material: confirmed only from a v0.220.4 docs mirror] — [Zed text-threads docs at v0.220.4](https://git.secluded.site/zed/blob/v0.220.4/docs/src/ai/text-threads.md?raw=1). The current URL https://zed.dev/docs/ai/text-threads returned HTTP 404 on 2026-11-11, and the current Agent Panel page does not mention text threads. [fetched] — [Zed Agent Panel](https://zed.dev/docs/ai/agent-panel)

**Third-party extensions that do manual pruning** (small projects, not verified beyond their listing)

- Pi extension `pi-coact` / `pi-context-prune`: visualises context size with a breakdown and a tree browser for pruning; includes a mode where the model calls a `context_prune` tool. [third-party, search summary] — [pi-context-prune](https://pi.dev/packages/pi-context-prune?page=16), [pi-coact README](https://cdn.jsdelivr.net/npm/pi-coact@1.3.0/README.md)
- OpenCode plugin `opencode-acp`: lets the user "manually discard or distill content", with batch operations. [third-party, search summary] — [opencode-acp on Socket](https://socket.dev/npm/package/@tuanhung303/opencode-acp/overview/3.0.12)

**Explicitly whole-context only**

- Gemini CLI: `/compress` "Replace the entire chat context with a summary"; `/clear` clears the conversation; `/directory` has add and show but no remove. [fetched] — [Gemini CLI commands reference](https://geminicli.com/docs/reference/commands/)
- Goose context strategies are summarize, truncate (oldest messages), clear, or prompt; no per-item removal described. [fetched] — [Goose smart context management](https://goose-docs.ai/docs/guides/sessions/smart-context-management)

### Inferences

- Every mainstream mechanism found respects the append-only prefix: you can cut the tail (rewind, edit-and-resubmit), replace a contiguous range with a summary, or let a rule clear the oldest tool results. None lets the user punch a hole in the middle. The Claude Code prompt-caching page explains the likely reason: a change anywhere in the prefix recomputes everything after it, while rewinding "truncates back to a prefix that is already cached".
- "Pin" has two different meanings in the sources: Windsurf/Aider-style "keep this file attached", and the Anthropic API's `exclude_tools` (never clear results from these tools). Neither is "pin this specific message or tool result so compaction and clearing skip it". That third meaning was not found in any product.
- Mid-history eviction conflicts with an append-only conversation log. A harness that keeps history append-only can still offer eviction as a view: the log keeps the item, and a recorded "evicted" event changes what is rendered into the next request. Claude Code's "the original messages stay in the session transcript" and OpenCode's "earlier messages remain stored even after they stop being sent to the model" are existing precedents for that split between stored history and sent context.

### Gaps

- Cline and Roo Code: I believe both let the user delete individual messages from a task, but I found no official source for that in this session. Unverified.
- Cursor: removing attached context pills or individual items was not checked against a doc page. Not found.
- VS Code: the context concepts page does not describe removing attachments or what editing a previous request does to context. Not found on that page; other pages were not read.
- Zed text threads: current status unknown. The docs URL is 404 and the feature is absent from the current Agent Panel page, but I found no removal announcement.
- Whether Claude Code exposes any setting to control its automatic tool-result clearing was not established.

## 3. Which products let the user see, steer, or edit the compaction summary? Is the summary shown before it is applied?

### Takeaway

**Verdict for feature part (3), read and edit the summary before it replaces history: PARTIAL.** Steering the summary beforehand (custom instructions or a custom prompt) is widespread, and reading it afterwards exists in Zed, Copilot CLI and Roo Code. Reviewing and editing the text before it takes effect was found in only one place, Amp's Handoff, which drafted the carried-over context into an editable prompt, and Amp removed Handoff in May 2026. No current product was found that pauses compaction to show an editable summary in place.

### Cited Findings

**Steer before (instructions or custom prompt)**

- Claude Code: `/compact [instructions]` "Optionally pass focus instructions for the summary"; a "Compact instructions" section in CLAUDE.md also customises it; the rewind menu's Summarize options accept typed guidance. [fetched] — [Claude Code commands](https://code.claude.com/docs/en/commands), [Manage costs](https://code.claude.com/docs/en/costs), [Checkpointing](https://code.claude.com/docs/en/checkpointing)
- VS Code: `/compact`, optionally with retention instructions, or "Compact Conversation" from the context window control; auto-compaction can be disabled with `github.copilot.chat.summarizeAgentConversationHistory.enabled`. [search summary] — [Manage agent sessions](https://code.visualstudio.com/docs/agents/run/sessions/manage-sessions)
- Warp: `/compact` accepts instructions such as `/compact keep the API design decisions`; `/fork-and-compact` makes "a fresh, summarized copy". [search summary for the instructions example; fetched for fork-and-compact] — [Warp slash commands](https://docs.warp.dev/agent-platform/capabilities/slash-commands/), [Warp: use tokens more efficiently](https://docs.warp.dev/guides/configuration/how-to-use-tokens-efficiently-with-ai-coding-agents/)
- Roo Code: an editable "Custom Context Condensing Prompt" in settings, plus a threshold slider. [fetched] — [Roo Code: Intelligent Context Condensing](https://roocodeinc.github.io/Roo-Code/features/intelligent-context-condensing)
- Goose: summaries can be changed by editing the `compaction.md` prompt template. [fetched] — [Goose smart context management](https://goose-docs.ai/docs/guides/sessions/smart-context-management)
- Codex: `experimental_compact_prompt_file`, a compaction prompt override loaded from a file, marked experimental; `model_auto_compact_token_limit` sets the threshold. [search summary] — [Codex configuration reference](https://developers.openai.com/codex/config-reference)
- OpenCode: only the summary model is configurable (`agents.compaction.model`), plus `keep.tokens` (default 15,000) and `buffer` (default 15%). [fetched] — [OpenCode compaction](https://opencode.ai/docs/compaction/)
- Cursor: `/summarize` runs summarisation on demand (introduced in the 1.6 changelog). A `preCompact` hook fires before compaction but "is observational only and cannot block or modify the compaction behavior". [search summary] — [Cursor changelog 1.6](https://cursor.com/changelog/1-6), [Cursor hooks](https://cursor.com/docs/hooks). A forum feature request asks for customising how Cursor summarises, i.e. it was absent when filed. [third-party] — [Cursor forum](https://forum.cursor.com/t/customizing-how-cursor-summarizes-context/160865)

**Read after it was applied**

- Zed: "The thread shows a **Context Compacted** entry that you can expand to inspect the summary." Auto-compaction via `agent.auto_compact`; manual `/compact`. [fetched] — [Zed Agent Panel](https://zed.dev/docs/ai/agent-panel)
- Copilot CLI: each compaction summary is saved as a checkpoint; `/session checkpoints` lists them and `/session checkpoints <number>` shows one in full. The docs suggest using this for "checking that the summary captured your work". [fetched] — [Copilot CLI context management](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/context-management)
- Roo Code: each condensing event appears in chat as an expandable summary, with token counts before and after and the cost of the summarisation call. [fetched] — [Roo Code: Intelligent Context Condensing](https://roocodeinc.github.io/Roo-Code/features/intelligent-context-condensing)
- Cline: "You'll see a summarization tool call when this happens, showing the cost like any other API call." The page does not say whether the summary text is shown. [fetched] — [Cline Auto Compact](https://docs.cline.bot/features/auto-compact)
- Goose: after compaction the user sees a confirmation; earlier messages stay visible but only the compacted version is active context. Viewing the summary itself is not described. [fetched] — [Goose smart context management](https://goose-docs.ai/docs/guides/sessions/smart-context-management)

**Cancel or undo**

- Copilot CLI: "Press Esc to cancel a manual compaction if you change your mind." and "You can't reverse a completed compaction." [fetched] — [Copilot CLI context management](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/context-management)
- Cline and Roo Code: checkpoints can rewind to before a summarisation. [fetched] — [Cline Auto Compact](https://docs.cline.bot/features/auto-compact), [Roo Code condensing](https://roocodeinc.github.io/Roo-Code/features/intelligent-context-condensing)

**Review and edit before it takes effect**

- Amp Handoff: a second model "drafts a message with relevant information and files in a new thread's prompt editor", which the user can adjust or submit. [fetched, older material: archived page written November 2025] — [Context Management in Amp](https://ampcode.com/guides/context-management); original announcement: [Handoff (No More Compaction)](https://ampcode.com/news/handoff)
- Amp removed it: "Handoff is gone. As described above, compaction made it obsolete." Compaction now runs automatically at 90% of the window. Post dated 2026-05-06. [fetched] — [Amp, Rebuilt](https://ampcode.com/news/neo)
- Zed "New From Summary" starts "a fresh Zed Agent thread seeded with a summary of the current conversation". The page does not say whether the seed is editable before sending. [fetched] — [Zed Agent Panel](https://zed.dev/docs/ai/agent-panel)

**No view or edit documented**

- Codex CLI `/compact`: "Summarize the visible chat to free tokens." No way to view or modify the summary is described. [fetched] — [Codex commands reference](https://learn.chatgpt.com/docs/developer-commands?surface=cli)
- Gemini CLI `/compress`: no view or edit described. Threshold setting `model.compressionThreshold`, default 0.5. [fetched for commands; search summary for the setting] — [Gemini CLI commands reference](https://geminicli.com/docs/reference/commands/), [Gemini CLI settings](https://geminicli.com/docs/cli/settings/)
- Windsurf: "Cascade already extends the window by occasionally summarizing messages and clearing history." No user control described. [fetched] — [Windsurf JetBrains plugin changelog](https://docs.devin.ai/windsurf/plugins/changelog)

**What survives compaction is documented in detail by Claude Code**

- A table lists each mechanism: system prompt kept, project-root CLAUDE.md and auto memory re-injected from disk, up to five recently modified files re-read (files over 5,000 tokens come back as a path reference), invoked skill bodies re-injected with caps of 5,000 tokens per skill and 25,000 total, hook-added context summarised with the rest. [fetched] — [Explore the context window](https://code.claude.com/docs/en/context-window)

### Inferences

- The industry direction in 2026 is toward compaction that the user does not have to think about: Amp removed its review-and-edit step, Copilot CLI and OpenCode run compaction in the background, Claude Code added idle compaction. A feature that stops and shows the summary for editing goes against that current, which is consistent with a transparency-first learning project but should be framed as a deliberate choice, not as catching up.
- Three levels of control are distinguishable in the sources: steer (prompt or instructions, common), inspect after (Zed, Copilot CLI, Roo Code), and approve or edit before (only the removed Amp Handoff). The candidate feature targets the third level, which is currently unoccupied among the products checked.
- Copilot CLI's framing of checkpoints as a way of "debugging when Copilot seems to have lost a decision" is direct evidence that vendors see post-hoc summary inspection as a real user need.

### Gaps

- Claude Code: whether the compaction summary text is readable in the transcript view after `/compact` is not stated on the pages I read. The docs only mention a "Summarized conversation" marker. Not confirmed either way.
- Amp: sources conflict. The May 2026 post says Handoff is gone; a search summary of Amp's current threads docs suggested "Handoff and ..." phrasing still appears. I did not read the current docs page to resolve it.
- Cursor: whether the "summarized conversation" content can be read by the user was not found.
- VS Code: the concepts page does not say whether the summary is visible. Not found.
- Roo Code was shut down on 2026-05-15 according to multiple third-party write-ups ([Kilo timeline](https://kilo.ai/compare/roo-code-shutdown-roomote), [The New Stack](https://thenewstack.io/roo-code-cloud-ides-ai-coding/?p=22820574)); I did not retrieve the official notice. Its docs now redirect to a GitHub Pages mirror. Its features are prior art, not a shipping product.

## 4. Does any product show prompt-cache behaviour to the user (cached versus uncached tokens per request, what invalidated the cache, cost of an edit)?

### Takeaway

**Verdict for feature part (2), preview of cache-miss cost before committing a context change: NOT FOUND** in any product checked (official docs and changelogs of all fourteen, plus the Anthropic and OpenAI API docs). **Adjacent capabilities are PARTIAL:** after-the-fact cache reporting exists and has become fairly rich in 2026 (Claude Code's `/usage` cache line with a likely cause for the last miss; VS Code's Cache Explorer diffing consecutive requests), and Claude Code asks for confirmation before a few cache-invalidating actions (model switch, effort change, plugin reload). Those confirmations are yes/no warnings without a token or cost figure, and none of them concerns editing context items.

### Cited Findings

**Claude Code: retrospective statistics with cause attribution**

- `/usage` adds a line such as: `Prompt cache (main): 14 requests · 91% of input tokens from cache · 2 misses (last 6m 10s ago, 310.2k tokens re-cached) · 1 expected rebuild (compaction or tool-result clearing) · warm (1h TTL, last activity 40s ago)`. Requires v2.1.251 or later. [fetched] — [Manage costs](https://code.claude.com/docs/en/costs)
- "When Claude Code can identify a likely cause for the last miss, the line names it too, for example `likely cause: tool definitions changed`." Requires v2.1.260 or later. [fetched] — [Manage costs](https://code.claude.com/docs/en/costs)
- Status line scripts can read `cache_creation_input_tokens` and `cache_read_input_tokens` per turn and a `prompt_cache` object; `/usage` also shows per-model input, output, cache read and cache write totals. [fetched] — [Prompt caching](https://code.claude.com/docs/en/prompt-caching), [Manage costs](https://code.claude.com/docs/en/costs)

**Claude Code: warnings before a cache-invalidating action**

- Model switch: "Claude Code asks you to confirm the switch only while the cache is still warm and the new model isn't the one that produced the last response." Before v2.1.238 it asked even after expiry. A `PreModelSwitch` hook can require or skip the confirmation. [fetched] — [Prompt caching](https://code.claude.com/docs/en/prompt-caching)
- Effort change: "While the cache is still warm, Claude Code asks you to confirm the change first." [fetched] — [Prompt caching](https://code.claude.com/docs/en/prompt-caching)
- Plugin reload: "When `/reload-plugins` runs and the reload would trigger a full re-read, Claude Code shows a warning and doesn't apply the reload. Run `/reload-plugins --force` to apply it anyway." [fetched] — [Prompt caching](https://code.claude.com/docs/en/prompt-caching)
- The same page documents, in prose, which actions invalidate the cache (model switch, effort, fast mode, MCP server changes, plugin changes, denying a whole tool, compaction, image accumulation, upgrades) and which keep it (editing files, editing CLAUDE.md, permission mode, output style, skills, `/recap`, `/rewind`, subagents). [fetched] — [Prompt caching](https://code.claude.com/docs/en/prompt-caching)
- On the cost of compaction: while the cache is warm the summarisation request reads the prefix from cache and "costs a fraction of what the context size suggests"; after the cache lifetime it "reprocesses that history as uncached input". This is explained in docs, not shown as a number before running `/compact`. [fetched] — [Prompt caching](https://code.claude.com/docs/en/prompt-caching)

**VS Code (Copilot): Cache Explorer**

- A view in the Agent Debug Logs that compares consecutive model requests in a session, marks where they first diverge in a "prompt signature" (system instructions, tool definitions, messages), offers expandable text diffs per component, and reports a cache percentage and reused input tokens per turn. [fetched] — [Diagnose prompt caching with the Cache Explorer](https://code.visualstudio.com/docs/agents/agent-troubleshooting/cache-explorer)
- It is retrospective, and the page limits its own claims: the diff "helps explain a reported cache metric" but "does not prove how the model provider processed or billed the request". [fetched] — [Cache Explorer](https://code.visualstudio.com/docs/agents/agent-troubleshooting/cache-explorer)
- Background on the VS Code team's prompt-prefix and caching work. [search summary] — [Improving token efficiency in GitHub Copilot (2026-06-17)](https://code.visualstudio.com/blogs/2026/06/17/improving-token-efficiency-in-github-copilot)

**Other products**

- Windsurf: "A new prompt cache timer is integrated into the context window indicator to help you track caching status." (JetBrains plugin v2.12.20, 2026-04-06.) [fetched] — [Windsurf JetBrains plugin changelog](https://docs.devin.ai/windsurf/plugins/changelog)
- Warp: the per-turn usage breakdown lists cache-read and cache-write as token categories; the docs warn that "Switching models mid-conversation can reset prompt caching and reprocess your context." [fetched] — [Warp: use tokens more efficiently](https://docs.warp.dev/guides/configuration/how-to-use-tokens-efficiently-with-ai-coding-agents/)
- Gemini CLI: `/stats` displays "cached token savings (when available)"; cached-token data appears with API-key auth, not OAuth. [search summary] — [Gemini CLI commands](https://geminicli.com/docs/cli/commands)
- Aider: `--cache-prompts` orders the prompt so the system prompt, read-only files, repo map and editable files are cacheable; `--cache-keepalive-pings N` keeps the cache warm; "caching statistics and costs are unavailable during streaming". [fetched] — [Aider prompt caching](https://aider.chat/docs/usage/caching.html)
- OpenCode: optional cache warming ("keeps recently active model sessions warm with periodic transient requests") and `settings.cache.ttl`; the compaction request reuses the normal request's prompt cache "when the provider supports it". No user-facing cache display described. [fetched] — [OpenCode config](https://opencode.ai/docs/config/), [OpenCode compaction](https://opencode.ai/docs/compaction/)
- Cline: summarisation "leverages your existing prompt cache from the conversation, so it costs about the same as any other tool call". [fetched] — [Cline Auto Compact](https://docs.cline.bot/features/auto-compact)
- Codex: a community Windows tool shows prompt cache hit rate for the Codex desktop app, which suggests the app itself did not show it when the tool was written. [third-party] — [codex-context-monitor](https://github.com/Cand1ePower/codex-context-monitor)

**API-level building blocks for a preview**

- Anthropic's token counting endpoint, when called with context-management settings, returns `context_management.original_input_tokens` alongside the post-clearing `input_tokens`. That is a dry-run of how many tokens an edit removes, not of what it costs in cache. [fetched] — [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing)
- The API reports `cache_read_input_tokens` and `cache_creation_input_tokens` per response, split by TTL (`ephemeral_5m_input_tokens`, `ephemeral_1h_input_tokens`). [fetched] — [Prompt caching (Claude Code)](https://code.claude.com/docs/en/prompt-caching)

### Inferences

- A harness can compute the preview itself without any new API: caching is strict prefix matching, so the cost of evicting item k is roughly "all tokens after item k get re-written to cache at the write rate instead of read at the read rate, if the cache is still warm; if the cache has already expired, the eviction is free in cache terms and only saves tokens". Claude Code's warm-versus-cold logic for the model-switch confirmation is the same reasoning applied to a different action.
- The two richest tools found split the problem differently: Claude Code names a likely cause in one line; VS Code shows the raw diff and declines to assert causation. A preview feature would need to take a position on the same question, since the provider's actual billing is only known after the request.
- The honest scope for such a preview is "estimated": VS Code's page explicitly warns that request-structure evidence is not proof of provider behaviour.

### Gaps

- No source found for any product showing a quantitative "this change will cost N tokens of re-caching" preview. Searched: Claude Code prompt-caching and costs pages, VS Code Cache Explorer page, Codex commands reference, Copilot CLI context page, Cursor changelog, Windsurf plugin changelog, Warp token guide, OpenCode config and compaction pages, Aider caching page, Anthropic and OpenAI API pages.
- Cline and Roo Code: I recall the task header showing cache read and write token counts, but I did not find an official source for it in this session. Unverified.
- Cursor, Amp, Zed, Goose, Copilot CLI: no cache display found in the pages read. Not exhaustive.
- When VS Code's Cache Explorer was introduced is not stated on its page (the page itself is dated 2026-11-11).
- OpenAI-side cache reporting in Codex CLI (for example cached input tokens in `/status`) was not checked.

## 5. What do provider APIs offer for server-side context management (context editing, compaction endpoints), and do harnesses expose controls for it?

### Takeaway

Both Anthropic and OpenAI now offer server-side compaction and Anthropic also offers rule-based clearing of tool results and thinking blocks, but both providers' compaction outputs are designed to be passed back unchanged: Anthropic's summary is readable yet signed (editing it returns a 400), and OpenAI's is encrypted and opaque. A harness that wants the user to edit the summary therefore has to run its own summariser. Harness-level controls over these server features are thin: OpenCode exposes a native-versus-local switch; the others either use them invisibly or not at all.

### Cited Findings

**Anthropic: context editing (beta)**

- Strategies `clear_tool_uses_20250919` and `clear_thinking_20251015`, enabled with header `anthropic-beta: context-management-2025-06-27`. "The API replaces each cleared result with placeholder text indicating to Claude that it was removed." [fetched] — [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing)
- Parameters: `trigger` (default 100,000 input tokens, or a tool-use count), `keep` (default 3 most recent tool uses), `clear_at_least`, `exclude_tools` ("List of tool names whose tool uses and results should never be cleared"), `clear_tool_inputs`. [fetched] — [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing)
- Cache interaction: clearing "Invalidates cached prompt prefixes when content is cleared. To account for this, clear enough tokens to make the cache invalidation worthwhile." and "You'll incur cache write costs each time content is cleared." [fetched] — [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing)
- Reporting: responses include `context_management.applied_edits` with `cleared_tool_uses` or `cleared_thinking_turns` and `cleared_input_tokens`. [fetched] — [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing)
- Combines with the memory tool (`memory_20250818`): near the clearing threshold "Claude receives an automatic warning to preserve important information". [fetched] — [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing)
- Selection is by rule (oldest first, by tool name), not by individual item. [fetched] — [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing)

**Anthropic: compaction (beta)**

- Three options compared in one table: compaction on demand (beta header `compact-2026-09-04`, top-level `compaction` parameter), compaction at a token threshold (earlier strategy `compact_20260112`), and "Your own summarizer" on the client. The docs recommend on-demand "wherever it is available". [fetched] — [Compaction overview](https://platform.claude.com/docs/en/build-with-claude/compaction)
- On demand: "the response contains a single `compaction` block. The block holds the summary as text you can read, and a signature. Send it in future requests exactly as it came." [fetched] — [Compaction on demand](https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand)
- Editing is rejected: a 400 `compaction_signature_invalid` or `compaction_content_mismatch` is returned when "The block's `signature` or `content` was changed after the API returned it." [fetched] — [Compaction on demand](https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand)
- Steering is allowed: "A non-blank `instructions` string (up to 16,384 characters) replaces that prompt entirely." [fetched] — [Compaction on demand](https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand)
- Because the on-demand request is separate from the conversation turns, the application decides whether and when to swap the block in; variants keep recent turns verbatim or run in the background. Threshold compaction supports pausing after compaction to reinsert turns. [fetched] — [Compaction overview](https://platform.claude.com/docs/en/build-with-claude/compaction)
- Billing: the summarisation call "is billed and rate-limited like any other request" and reported under `usage.iterations`; `cache_control` on the block places a breakpoint after the summary. [fetched] — [Compaction on demand](https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand)
- The SDK's older client-side `compaction_control` helper is deprecated in TypeScript and Ruby and removed from the Python SDK in v1.0. [fetched] — [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing)

**OpenAI: compaction**

- Server-side: set `context_management` with `compact_threshold` on a Responses request; "When the rendered token count crosses the configured threshold, the server runs server-side compaction." [fetched] — [OpenAI compaction guide](https://developers.openai.com/api/docs/guides/compaction)
- Standalone `/responses/compact` endpoint, "fully stateless and ZDR-friendly"; "The returned window is the canonical next context window, so pass it into your next `/responses` call as-is." [fetched] — [OpenAI compaction guide](https://developers.openai.com/api/docs/guides/compaction)
- The compaction item is encrypted and "opaque and not intended to be human-interpretable". [fetched] — [OpenAI compaction guide](https://developers.openai.com/api/docs/guides/compaction)

**Harness exposure**

- OpenCode: "Local summaries are the default"; native provider compaction is opt-in per provider or model via `settings.compaction` (`native` or `summary`); the native checkpoint is opaque, encrypted, tied to the same provider and model, and supported on OpenAI Responses models. Experimental `background_compaction` writes the summary ahead of time. [fetched] — [OpenCode compaction](https://opencode.ai/docs/compaction/), [OpenCode config](https://opencode.ai/docs/config/)
- Claude Code: runs its own summarisation request ("Claude Code sends a separate request. The request repeats your conversation's system prompt, tools, and the history being summarized. It ends with a summarization instruction.") and clears old tool results itself; user controls are `/compact`, `/autocompact <tokens>`, and the `idleCompaction` setting (v2.1.290 or later). [fetched] — [Prompt caching](https://code.claude.com/docs/en/prompt-caching), [Explore the context window](https://code.claude.com/docs/en/context-window)
- Copilot CLI: auto-compaction starts in the background at about 80% of the window and blocks at about 95% if not finished. [fetched] — [Copilot CLI context management](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/context-management)
- Goose: auto-compaction at 80% of the token limit or 225,000 tokens, whichever comes first; `GOOSE_AUTO_COMPACT_THRESHOLD` adjusts or disables it; the CLI offers summarize, truncate, clear or prompt via `GOOSE_CONTEXT_STRATEGY`. [fetched] — [Goose smart context management](https://goose-docs.ai/docs/guides/sessions/smart-context-management)
- Zed: auto-compaction on by default at 90% of the context window, configurable via `agent.auto_compact`. [search summary for the 90% figure; fetched for the setting] — [Zed Agent Panel](https://zed.dev/docs/ai/agent-panel)
- Amp: automatic compaction at 90% of the context window. [fetched] — [Amp, Rebuilt](https://ampcode.com/news/neo)
- Cline: with non-Claude models "Cline falls back to standard rule-based context truncation" even when Auto Compact is enabled. [fetched] — [Cline Auto Compact](https://docs.cline.bot/features/auto-compact)
- Codex: `model_context_window` and `model_auto_compact_token_limit` config keys. [search summary] — [Codex configuration reference](https://developers.openai.com/codex/config-reference)

### Inferences

- For feature part (3), the provider APIs force a design choice. Server-side compaction on either provider cannot carry a user-edited summary. An editable summary means client-side summarisation: an ordinary request whose output becomes a normal message the harness owns. Anthropic's own comparison table lists this as the third option and notes its cost: thinking blocks in kept turns fail the prefix check.
- For feature part (1), Anthropic's context editing is the only provider feature that removes individual tool results, and it chooses them by age and tool name. User-selected eviction of a specific tool result is something a harness would do itself by rewriting the messages array it sends; `exclude_tools` is the closest thing to a pin and it works per tool name, not per item.
- Anthropic's on-demand compaction does make a "show the summary, then let the user accept or discard it" flow possible, since the summary is readable and the swap is the client's decision. Only the "edit" step is blocked.

### Gaps

- Google Gemini API server-side context management was not researched.
- Whether Codex CLI uses OpenAI's opaque compaction or a readable local summary for `/compact` was not established from official docs; third-party blog posts disagree on Codex's default auto-compact threshold (figures of about 80%, about 95%, and a 90% cap all appear), so no number is reported here.
- Whether Claude Code uses the server-side `compaction` parameter or a purely client-built summarisation request is not stated in those terms; the prompt-caching page describes "a separate request" ending in a summarisation instruction.
- The Anthropic threshold-compaction page (`pause_after_compaction` details, its beta header) was not read directly; only the overview's description of it was.
- The context-editing page was read up to 100,000 of 107,803 characters; the last part was not read.
