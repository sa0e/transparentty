# Permission scoping, permission auditing and undo in AI coding-agent harnesses (state as of 2026-11-11)

Method note for the report writer: every page below was fetched or searched on 2026-11-11. Pages were read through a summarising fetch tool, so quoted sentences are as that tool returned them and should be treated as close paraphrase unless re-verified. Items marked **[third-party]** or **[older]** did not come from current official documentation. Product naming has shifted in 2026 and matters for the report:

- OpenAI Codex docs now live at `learn.chatgpt.com` (old `developers.openai.com/codex/...` URLs 308-redirect there).
- Windsurf docs now 307-redirect to `docs.devin.ai/desktop/...`; the product is presented as "Devin Desktop", and the page says Cascade "was the local agent in Devin Desktop before Devin Local" and that "Devin Desktop no longer starts new Cascade conversations" — [Devin Desktop Cascade docs](https://docs.devin.ai/desktop/cascade/cascade).
- Roo Code: extension, cloud and router were reported shut down on 2026-05-15 and the repository archived **[third-party]** — [Morph](https://www.morphllm.com/roo-code), [The New Stack](https://thenewstack.io/roo-code-cloud-ides-ai-coding/). Docs remain hosted at `roocodeinc.github.io/Roo-Code` ("Last updated on May 15, 2026").
- Gemini CLI docs carry a banner that for unpaid-tier and Google One users "Gemini CLI was replaced by Antigravity CLI on June 18th, 2026" — [Gemini CLI checkpointing docs](https://geminicli.com/docs/cli/checkpointing/). Gemini CLI docs are still published and are what is described here; Antigravity CLI was not researched.

## For each product: what is its permission model called, what can be scoped (directories, tools, commands, network), and is the active scope visible in the UI?

### Takeaway

Every product has some combination of (a) a coarse autonomy "mode", (b) allow/ask/deny rules over tools or commands, and (c) increasingly an OS sandbox with filesystem and network limits; the pieces are configured separately. What the UI shows is almost always the autonomy mode or profile name, not the effective scope (directories + tools + rules) as one object.

### Cited Findings

**Claude Code (CLI)**

- Model: "permission modes" plus allow/ask/deny "permission rules" plus optional OS sandbox. Modes are `default` (labelled Manual), `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions` — [Claude Code permissions](https://code.claude.com/docs/en/permissions).
- Rule evaluation: "Rules are evaluated in order: deny, then ask, then allow. The first match in that order determines the outcome, and rule specificity doesn't change the order." Rules can scope tools (bare name), Bash command patterns, Read/Edit path patterns, WebFetch domains, MCP tools and subagents — [Claude Code permissions](https://code.claude.com/docs/en/permissions).
- Directories: access defaults to the launch directory; it is widened by `--add-dir`, `/add-dir`, or `additionalDirectories` in settings. "Adding a directory extends where Claude can read and edit files. It doesn't make that directory a full configuration root" — [Claude Code permissions](https://code.claude.com/docs/en/permissions).
- Network and filesystem for shell commands: sandbox writes default to "The working directory, a per-user temp directory, and directories you've added"; network has "No direct route out. Connections go through a proxy on your machine that checks each host against your allowed domains, which start empty." Claude's file tools, MCP servers and hooks run outside the sandbox — [Claude Code sandboxing](https://code.claude.com/docs/en/sandboxing).
- UI visibility: the status bar shows the active mode ("`⏸ manual mode on`", "`⏵⏵ accept edits on`", "`⏸ plan mode on`", "`⏵⏵ auto mode on`", …); Shift+Tab cycles modes — [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes). `/permissions` "lists all permission rules and the `settings.json` file each rule comes from" — [Claude Code permissions](https://code.claude.com/docs/en/permissions).
- Trust step: project `permissions.allow` rules and `additionalDirectories` apply only after the workspace trust dialog, which "lists the rules and directories the folder would grant so you can review them first" — [Claude Code permissions](https://code.claude.com/docs/en/permissions).
- Model-initiated widening: directory access is user-decided ("The first time Claude uses the Read, Grep, or Glob tool on a path outside them, Claude Code asks whether to allow that read"); the page does not describe the model switching modes itself — [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes). A sandboxed command that fails can be retried by Claude with `dangerouslyDisableSandbox`, which in Manual and acceptEdits modes produces a prompt titled "Bash command (unsandboxed)" — [Claude Code sandboxing](https://code.claude.com/docs/en/sandboxing).

**Claude Code (desktop app)**

- Before the first message the user chooses "the environment, project folder, permission mode, and model in the row under the prompt box"; the mode can be changed mid-session; folders are added by the user via "+ → Add folder" or in a saved environment ("the environment already holds its folders"). The fetched part of the page describes no mechanism for Claude to request another folder — [Claude Code desktop](https://code.claude.com/docs/en/desktop).
- "A mode you pick in the mode selector in a local session is remembered per folder and outranks a `defaultMode` in the project's `.claude/` settings" — [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes).

**OpenAI Codex CLI and Codex app**

- Model: sandbox mode + approval policy, now also named "permission profiles". Sandbox modes `read-only`, `workspace-write`, `danger-full-access`; approval policies `on-request`, `never`, `granular` (`untrusted` is retired); approval reviewer `user` or `auto_review` — [Codex agent approvals and security](https://learn.chatgpt.com/codex/agent-approvals-security).
- User-facing modes in app/IDE/CLI: "Ask for approval", "Approve for me", "Full access", "Custom (config.toml)". The picker sits "below the composer" in the desktop app and IDE extension; in the CLI it is `/permissions` — [Codex permission modes](https://learn.chatgpt.com/codex/permission-modes).
- Directories: "The workspace includes the current directory and temporary directories like `/tmp`." "Use the `/status` command to see which directories are in the workspace." `.git`, `.agents`, `.codex`, `.aws` are protected read-only inside writable roots — [Codex agent approvals and security](https://learn.chatgpt.com/codex/agent-approvals-security). `--add-dir`: "Grant additional directories write access alongside the main workspace" — [Codex CLI reference](https://learn.chatgpt.com/codex/cli/slash-commands).
- Network: "By default, the agent runs with network access turned off"; a `network_proxy` feature enforces a domain allow/deny policy where "`deny` always wins over `allow`"; it covers only command subprocesses — [Codex agent approvals and security](https://learn.chatgpt.com/codex/agent-approvals-security).
- Commands: "rules" (`prefix_rule()` with `pattern`, `decision` = allow / prompt / forbidden, optional `justification`, `match` / `not_match` examples) "control which commands Codex can run outside the sandbox"; "Rules are experimental and may change" — [Codex rules](https://learn.chatgpt.com/docs/agent-configuration/rules).
- Named permission profiles (beta): "A profile is a named policy that combines filesystem rules" and network rules. Built-ins `:read-only`, `:workspace`, `:danger-full-access`; custom ones under `[permissions.<name>]` with `extends`; selected by `default_permissions`; admins can restrict with `allowed_permission_profiles`. "Permission profiles do not compose with the older sandbox settings." "Beta. Permission profiles are under active development and may change." — [Codex permission profiles](https://learn.chatgpt.com/codex/permissions).
- Model-initiated widening: the official approvals page lists `request_permissions` as one of the categories a `granular` approval policy can keep interactive — [Codex agent approvals and security](https://learn.chatgpt.com/codex/agent-approvals-security). A release aggregator reports rust-v0.113.0 "Added a built-in request_permissions tool so running turns can request additional permissions at runtime" **[third-party]** — [havoptic release mirror](https://www.havoptic.com/r/openai-codex-rust-v0.113.0); a blog describes the client returning "an approved subset of the requested permission profile" **[third-party]** — [Daniel Vaughan, Codex CLI approval framework](https://codex.danielvaughan.com/2026/04/08/codex-cli-approval-framework).

**GitHub Copilot CLI**

- Model: "trusted directories" + tool approvals + path permissions + URL permissions. "Trusted directories control where Copilot CLI can read, modify, and execute files"; GitHub warns "Scoping of permissions is heuristic and GitHub does not guarantee that all files outside trusted directories will be protected" — [About Copilot CLI](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/about-copilot-cli).
- Tools/commands: `--allow-tool`, `--deny-tool` (which "takes precedence over the `--allow-all-tools` and `--allow-tool` options"), `--available-tools`; specifiers `shell(COMMAND)`, `write`, `MCP_SERVER_NAME(tool_name)` — [About Copilot CLI](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/about-copilot-cli).
- Paths and URLs: "By default, Copilot CLI can access the current working directory, its subdirectories, and the system temp directory"; `--allow-all-paths`, `--disallow-temp-dir`; `--allow-url`, `--deny-url`, `--allow-all-urls` — [Configure Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/configure-copilot-cli).
- Modes: `/permissions manual`, `/permissions assisted` (a language model approves requests it judges safe; "Existing permissions and enterprise rules still apply"), `/permissions allow-all` (aliases `/allow-all`, `/yolo`). No command in the article lists the rules in effect — [Configure Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/configure-copilot-cli).

**GitHub Copilot agent mode in VS Code**

- Model: "permission levels" chosen from "the permissions dropdown in the chat input": Manual permissions (default), Assisted permissions, Allow all; Autopilot is described as "an agent mode, not a permission level" — [VS Code: Manage approvals and permissions](https://code.visualstudio.com/docs/agents/run/approvals).
- Commands: `chat.tools.terminal.autoApprove` maps command or `/regex/` to `true`/`false`; "A `false` rule requires approval. It does not block the command." URLs: `chat.tools.urls.autoApprove` with separate request and response approval. Approvals can be scoped to session, workspace or user — [VS Code: Manage approvals and permissions](https://code.visualstudio.com/docs/agents/run/approvals).
- Sandbox: "restricts the file system and network resources that agent terminal commands can access", independent of permission level; Preview on macOS/Linux/WSL2, Experimental on Windows — [VS Code: Manage approvals and permissions](https://code.visualstudio.com/docs/agents/run/approvals).
- Tools: custom agents carry a tools list ("specify tools in a custom agent"); "User-defined tool sets are deprecated" — [VS Code: agent tools](https://code.visualstudio.com/docs/copilot/agents/agent-tools). Sensitive files: `chat.tools.edits.autoApprove` glob patterns — [VS Code: AI security](https://code.visualstudio.com/docs/agents/run/security).

**GitHub Copilot coding agent (cloud agent)**

- Scope is an ephemeral environment plus a network firewall: "By default, Copilot's access to the internet is limited by a firewall", with a recommended allowlist and org/repo custom allowlists. The firewall applies only to processes started through the agent's Bash tool, not MCP servers or setup steps, and "should not be considered a comprehensive security solution" — [Customize the agent firewall](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-firewall).

**Cursor**

- Model: "Run Modes" set at Settings > Agents > Approvals & Execution: Auto-review (recommended), Allowlist, Run Everything. "Ask Every Time" was deprecated in 3.5 — [Cursor run modes](https://cursor.com/docs/agent/security/run-modes).
- Sandbox: read/write inside the workspace, protected paths (`.git/config`, `.git/hooks`, `.vscode`, `.cursorignore`), network blocked by default and opened per network mode; read access outside the workspace is "System" (no approval) or "Workspace" (ask, with a Read Allowlist). Protections for browser, file deletion and external files can still require approval — [Cursor run modes](https://cursor.com/docs/agent/security/run-modes).
- Classifier: non-allowlisted, non-sandboxable calls go to a backend classifier; "Auto-review is not a security boundary" — [Cursor run modes](https://cursor.com/docs/agent/security/run-modes).
- Cursor CLI: `permissions.allow` / `permissions.deny` in `~/.cursor/cli-config.json` or `<project>/.cursor/cli.json` with tokens `Shell()`, `Read()`, `Write()`, `WebFetch()`, `Mcp()`; "Deny rules take precedence over allow rules" — [Cursor CLI permissions](https://cursor.com/docs/cli/reference/permissions).
- Users report on the Cursor forum that `permissions.json` allowlists force Allowlist mode and disable Auto-review, contradicting the docs **[third-party, unresolved]** — [Cursor forum thread](https://forum.cursor.com/t/permissions-json-allowlists-disable-auto-review-with-sandbox-contradicts-docs/165722).

**Windsurf (now Devin Desktop)**

- Model: four terminal auto-execution levels (Disabled, Allowlist Only, Auto, Turbo) with a user allow list and deny list; admins can cap the maximum level and add team lists (from search-result summary of the page, not a full fetch) — [Devin Desktop terminal docs](https://docs.devin.ai/desktop/terminal). Cascade modes on the current page are Code and Chat — [Devin Desktop Cascade docs](https://docs.devin.ai/desktop/cascade/cascade).

**Cline**

- Model: "Auto-approve" toggles: read project files / read all files, edit project files / edit all files, execute safe commands / execute all commands, browser, MCP. The "all files" variants cover paths outside the workspace. Commands are not rule-matched: the model sets a `requires_approval` flag ("Cline treats commands as either safe or requiring approval"). YOLO mode "disables all safety checks" — [Cline auto-approve](https://docs.cline.bot/features/auto-approve).

**Roo Code** (shut down May 2026, see note at top)

- Model: "modes" (Code, Architect, Ask, Debug, custom). A custom mode has `slug`, `name`, `roleDefinition`, `groups` (tool groups `read`, `edit`, `command`, `mcp`, with optional `fileRegex` on `edit`), `customInstructions`, `whenToUse`; stored globally or per project in `.roomodes`, where "the `.roomodes` version completely overrides the global one" — [Roo Code custom modes](https://roocodeinc.github.io/Roo-Code/features/custom-modes).
- Model-initiated switch: the `switch_mode` tool "Requires user approval for all mode changes" and "Displays the mode switch and reasoning in the UI" — [Roo Code switch_mode](https://roocodeinc.github.io/Roo-Code/advanced-usage/available-tools/switch-mode).

**Aider**

- No rule-based permission system found. Relevant options: `--yes-always` ("Always say yes to every confirmation"), `--suggest-shell-commands`, `--subtree-only` ("Only consider files in the current subtree of the git repository"), `--read` (read-only file), `--aiderignore`, `--dry-run` ("Perform a dry run without modifying files") — [Aider options reference](https://aider.chat/docs/config/options.html).

**OpenCode**

- Model: a top-level `permissions` array of rules with `action`, `resource`, `effect` (allow / ask / deny). Actions include `read`, `edit`, `glob`, `grep`, `shell`, `webfetch`, `websearch`, `skill`, `subagent`, `external_directory`, MCP tools. "The last matching rule wins." "If no rule matches, OpenCode uses `ask`." Per-agent rules under `agents.<id>.permissions` are appended after global rules. V2 renames `bash` to `shell` — [OpenCode permissions](https://opencode.ai/docs/permissions/).
- Built-in agents: Build ("Tools and access outside the workspace are allowed by default") and Plan ("Explores and plans without editing normal project files") — [OpenCode agents](https://opencode.ai/docs/agents/).

**Goose**

- Model: four "permission modes": Completely Autonomous, Manual Approval, Smart Approval, Chat Only. "Autonomous Mode is applied by default." Switched with `/mode auto|smart_approve|approve|chat`, in desktop settings, or `goose configure`. Scoping described is by tool type only; read/write classification is best-effort and "interpreted by your LLM provider" — [goose permission modes](https://goose-docs.ai/docs/guides/managing-tools/goose-permissions).

**Gemini CLI**

- Model: "policy engine" + "approval modes" (`default`, `autoEdit`, `plan`, `yolo`). TOML rules with `toolName`, `commandPrefix`, `commandRegex`, `argsPattern`, `decision` (allow / deny / ask_user), `priority`, `modes`, `mcpName`, `denyMessage`. Five tiers (Default, Extension, Workspace, User, Admin); the Workspace tier "is currently non-functional". Persistent approvals are scoped by mode — [Gemini CLI policy engine](https://geminicli.com/docs/reference/policy-engine/).
- Trusted folders are disabled by default and stored in `~/.gemini/trustedFolders.json` (from search-result summary) — [Gemini CLI trusted folders](https://geminicli.com/docs/cli/trusted-folders.md).

**Amp**

- Current docs: "By default, Amp does not ask for approval before running tools." "Use a custom plugin to control tool use." — [Amp legacy permissions rules page](https://ampcode.com/manual/appendix/legacy-permissions-rules.txt).
- Legacy rule system (announced 2025-08-07 **[older]**): `amp.permissions` list of `{tool, matches, action}` with actions allow, reject, ask, delegate (delegate hands the decision to a helper program on `$PATH`); rules are checked in order — [Amp: Tool-Level Permissions](https://ampcode.com/news/tool-level-permissions), [Amp: How We Think About Permissions](https://ampcode.com/permissions).

**Zed agent**

- Model: "tool permissions" (`agent.tool_permissions`) plus "agent profiles". Per-tool regex lists `always_allow`, `always_deny`, `always_confirm` with defaults; precedence is built-in security rules > `always_deny` > `always_confirm` > `always_allow` > tool default > global default. Patterns match the command string, file path, URL or query depending on tool; MCP tools only get a tool-level default. The only hardcoded rule blocks `rm -rf` of `/`, `~`, `.`, `..` — [Zed tool permissions](https://zed.dev/docs/ai/tool-permissions).
- Profiles: built-ins Write, Ask, Minimal; "A profile can set a default model and choose which built-in tools and MCP tools are available." "Profiles do not decide whether a tool call is allowed automatically." Stored under `agent.profiles`; selected in the Agent Panel profile selector — [Zed agent profiles](https://zed.dev/docs/ai/agent-profiles).

**Warp**

- Model: "Agent Profiles" with per-action autonomy (apply code diffs, read files, create plans, execute commands, interact with running commands, ask questions) at levels Agent Decides / Always ask / Always allow / Never; MCP allowlist/denylist; command allowlist (regex, "empty by default") and command denylist (defaults include `curl`, `wget`, `rm`, `eval`) which "takes precedence over your other permission settings". Profiles are edited in Settings > Agents > Profiles. "Run until completion" can bypass the denylist by default — [Warp agent profiles and permissions](https://docs.warp.dev/agents/capabilities/agent-profiles-permissions.md).

### Inferences

- Three layers recur and are configured in different places in every product: autonomy mode (how often to ask), rule lists (what to ask about), and an OS sandbox (what is physically possible). No product presents them to the user as one composed "effective scope".
- "Active scope visible in the UI" in practice means "active mode or profile name visible". Claude Code's status-bar mode indicator and Codex/VS Code/Claude desktop pickers under the composer are the clearest examples; directories and rules need a separate command (`/permissions`, `/status`).
- Directory scope is almost always implicit (the launch directory or opened workspace) and widened by flags or user commands, not by a named object.
- Codex is the product moving furthest toward named policy objects (permission profiles), but it is beta and covers filesystem and network only.

### Gaps

- Whether Codex `/status` shows the active sandbox mode and approval policy: the official page only says it shows workspace directories. The dedicated slash-commands page was not readable in full (truncated).
- Warp: one search summary mentions a "directory allowlist" in profiles; the fetched official page does not, so it is unconfirmed. How the active Warp profile is displayed during a session is not stated on the page.
- Goose: whether the current mode is shown in the UI and whether per-directory scoping (for example `.gooseignore`) exists were not on the fetched page. The per-tool permissions page (`.../managing-tools/tool-permissions`) was not fetched.
- OpenCode: the agents page does not say how the active agent is shown or switched in the TUI.
- Windsurf/Devin Desktop terminal levels come from a search summary of the official page, not a direct read. Whether "Devin Local" (the successor to Cascade) uses the same model was not researched.
- Cline CLI command-permission patterns (an environment-variable allow/deny list) were not confirmed from official docs.
- Copilot cloud agent branch and repository write restrictions were not on the fetched page.

## Does any product show, at decision time or afterwards, which specific rule allowed or denied a tool call?

### Takeaway

**Verdict for Feature B part 1: PARTIAL.** A few products attribute a decision to a rule or setting in narrow cases (VS Code auto-approval messages, Codex rule `justification` text and `execpolicy check`, Amp's legacy `permissions test`, Copilot cloud agent firewall warnings), but no product was found that names the deciding rule for every permission decision; Claude Code's telemetry documentation states outright that it does not.

### Cited Findings

- **VS Code agent mode (closest at decision time):** "When a tool or terminal command is automatically approved, VS Code shows an information message and a link to the configuration setting that enabled it." — [VS Code: AI security](https://code.visualstudio.com/docs/agents/run/security). A user reports the in-chat text as "Auto approved by setting chat.tools.global.autoApprove" **[third-party, Hacker News comment]** — [HN mirror](https://hn.svelte.dev/item/45228369). The approvals page itself does not say whether the specific terminal rule is named — [VS Code: Manage approvals and permissions](https://code.visualstudio.com/docs/agents/run/approvals).
- **Codex:** a rule's optional `justification` is a human-readable reason that Codex "may show … in approval prompts or rejection messages". The offline checker `codex execpolicy check --pretty --rules <file> -- <command>` "emits JSON showing the strictest decision and any matching rules, including any `justification` values from matched rules." — [Codex rules](https://learn.chatgpt.com/docs/agent-configuration/rules).
- **Codex telemetry:** opt-in OpenTelemetry event `codex.tool_decision` records "approved/denied, source: configuration vs. user"; the page does not say it names the matching rule. Auto-review items in the desktop app show a status (Reviewing, Approved, Denied, Aborted, Timed out) and can include a risk level — [Codex agent approvals and security](https://learn.chatgpt.com/codex/agent-approvals-security).
- **Claude Code, listing rules:** `/permissions` "lists all permission rules and the `settings.json` file each rule comes from" — [Claude Code permissions](https://code.claude.com/docs/en/permissions).
- **Claude Code, auto mode blocks:** "A blocked action: Claude Code shows a notification and lists the action in `/permissions` under the **Recently blocked** tab". "If the classifier blocks, Claude receives the reason. In most sessions the reason names the rule the classifier matched, such as `[Data Exfiltration]`". Some blocks happen "without the notification or the **Recently blocked** entry" — [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes).
- **Claude Code, telemetry (explicit negative):** the `claude_code.tool_decision` event has `decision` and `source` (`config`, `hook`, `user_permanent`, `user_temporary`, `user_abort`, `user_reject`), and the docs state: "The `source` value doesn't indicate which of these sources matched. … No `tool_decision` attribute names the permission rule or setting that refused the call." A `classifier_category` attribute names a built-in classifier rule only when `OTEL_LOG_TOOL_DETAILS=1` and the verdict is block — [Claude Code monitoring](https://code.claude.com/docs/en/monitoring-usage).
- **Claude Code prompt wording:** the documented Bash prompt shows the command and the line "This command requires approval"; no rule is named in that example — [Claude Code permissions](https://code.claude.com/docs/en/permissions).
- **Amp (legacy):** `amp permissions test Read --path "$HOME/.bashrc"` reports the tool, arguments, resulting action, and "matched-rule: 0 source: user"; `amp permissions list` shows user rules and `--builtin` the defaults. This comes from a search-index summary of Amp's legacy permissions page; the live page now only says Amp does not ask for approval by default **[older, could not re-verify on live page]** — [Amp legacy permissions rules](https://ampcode.com/docs/legacy-permissions-rules.txt).
- **Copilot cloud agent:** for firewall blocks, "The warning shows the blocked address and the command that tried to make the request", added to the pull request body or as a comment — [Customize the agent firewall](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-firewall).
- **Cursor:** approval cards for out-of-workspace reads "show the full path and why Cursor is asking"; Cursor "will indicate when a command runs outside the sandbox and ask for your approval". The page does not say auto-run calls display a reason — [Cursor run modes](https://cursor.com/docs/agent/security/run-modes).
- **Roo Code:** a model-requested mode switch "Displays the mode switch and reasoning in the UI" (the model's stated reason, not a rule) — [Roo Code switch_mode](https://roocodeinc.github.io/Roo-Code/advanced-usage/available-tools/switch-mode).
- **Docs silent:** Gemini CLI's policy-engine page (rules have a `denyMessage` field but nothing on showing the matched rule) — [Gemini CLI policy engine](https://geminicli.com/docs/reference/policy-engine/); OpenCode — [OpenCode permissions](https://opencode.ai/docs/permissions/); Zed — [Zed tool permissions](https://zed.dev/docs/ai/tool-permissions); Copilot CLI — [Configure Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/configure-copilot-cli).

### Inferences

- The common pattern is "source class" attribution (config vs user vs hook vs classifier), not "this rule, from this file, at this line". Rule identity is available only in offline testers (Codex, legacy Amp) or for one decision type (VS Code auto-approvals).
- Allow decisions are the least explained everywhere: when something runs silently because a rule matched, only VS Code documents telling the user which setting did it.
- A harness that attaches a rule identifier and source to every allow, ask and deny event would be doing something no surveyed product documents as a general capability.

### Gaps

- NOT FOUND for Windsurf/Devin Desktop, Cline, Goose, Aider, Warp: their permission pages were read (or summarised) and say nothing about naming a matched rule; several have no rule system to attribute to (Cline uses a model-set flag, Goose a mode, Aider confirmations).
- The Claude Agent SDK `canUseTool` callback is reported to receive optional `decisionReason` and `blockedPath` fields, but this came only from third-party mirrors — [Tessl mirror](https://tessl.io/registry/tessl/npm-anthropic-ai--claude-agent-sdk/files/docs/apis/permissions.md); the official SDK reference was not checked.
- The exact text VS Code shows for a terminal rule match (versus the global setting) was not confirmed from official docs. A GitHub issue reports auto-approve rules not being honoured in some modes — [microsoft/vscode#324059](https://github.com/microsoft/vscode/issues/324059).
- Whether Gemini CLI, OpenCode or Zed surface the matched rule in their actual UI (as opposed to their docs) is unknown; only documentation was examined.

## Does any product let a user test or simulate a permission rule against historical sessions or logs?

### Takeaway

**Verdict for Feature B part 2: NOT FOUND in any of the fourteen products.** What exists is single-call rule testing (Codex `execpolicy check` and inline `match`/`not_match` examples; Amp's legacy `permissions test`) and the inverse direction (Claude Code mining past transcripts to propose allow rules). Replay of a proposed policy over recorded sessions was found only in small third-party tools.

### Cited Findings

- **Codex, single command:** `codex execpolicy check --pretty --rules ~/.codex/rules/default.rules -- gh pr view 7888 --json title,body,comments` tests one command against rule files; the page documents only single-command testing, not replay of history — [Codex rules](https://learn.chatgpt.com/docs/agent-configuration/rules).
- **Codex, rule unit tests:** `match` and `not_match` are inline examples "that Codex validates when it loads your rules" — [Codex rules](https://learn.chatgpt.com/docs/agent-configuration/rules).
- **Amp (legacy), single call:** `amp permissions test` lets you check rules "without actually running any tools or hoping that the agent will generate the right parameters" (search-index summary of the legacy page) **[older]** — [Amp legacy permissions rules](https://ampcode.com/docs/legacy-permissions-rules.txt).
- **Claude Code, inverse direction:** a built-in `/fewer-permission-prompts` skill scans past session transcripts for commonly used read-only commands and proposes an allowlist for `.claude/settings.json`; one write-up reports it scanning the 50 most recent sessions and says it first shipped as `/less-permission-prompts` in 2.1.111 (2026-04-16) **[third-party]** — [Classmethod write-up](https://dev.classmethod.jp/en/articles/claude-code-fewer-permission-prompts/), [agentpatterns.ai](https://agentpatterns.ai/security/transcript-driven-permission-allowlist/).
- **Gemini CLI:** the policy-engine page mentions no testing or dry-run facility — [Gemini CLI policy engine](https://geminicli.com/docs/reference/policy-engine/).
- **Aider:** `--dry-run` means "Perform a dry run without modifying files"; it is unrelated to permission rules — [Aider options reference](https://aider.chat/docs/config/options.html).
- **Third-party tool that does the full thing:** `agentctl` records each gated decision to `~/.agentctl/traces.jsonl` as "an append-only, hash-chained record" and can re-evaluate a recorded session with `agentctl replay demo-1 --policy ./stricter-policy.yaml`. It attaches to Claude Code (PreToolUse hook) and Codex. It is a small project (13 stars, 66 commits at time of reading), described as "a focused v1 control layer for coding agents" **[third-party]** — [chocks/agentctl](https://github.com/chocks/agentctl).
- **Other third-party evidence:** the Rust crate `clash` ships a replay module that re-evaluates tool invocations against the current policy **[third-party, from search summary]** — [clash source on docs.rs](https://docs.rs/crate/clash/0.7.1/source/src/debug/replay.rs). A pattern write-up proposes replaying tool-call rules over recorded runs before enforcing them **[third-party]** — [agentpatterns.ai: behavioral preflight](https://agentpatterns.ai/verification/behavioral-preflight-rule-replay/).

### Inferences

- The raw material for replay exists in several products (Claude Code and Codex keep session transcripts; OpenCode keeps durable session history), but no vendor documents a "what would this rule have done" command over it.
- The two official testers (Codex, legacy Amp) evaluate one hypothetical call at a time; Codex's inline `match`/`not_match` is the nearest thing to regression tests for rules.
- Claude Code's transcript-mining skill shows vendors already treat past sessions as input for permission configuration, but it generates rules rather than evaluating a proposed one.

### Gaps

- NOT FOUND, places looked: official permission/approval/rules docs for Claude Code, Codex, Copilot CLI, VS Code, Cursor, Gemini CLI, OpenCode, Zed, Warp, Goose, Cline, Roo Code, Amp; plus one general web search for replay/simulate/dry-run of agent permission rules. Changelogs were not read exhaustively, so a recently shipped or experimental feature could have been missed.
- No official Anthropic documentation URL for `/fewer-permission-prompts` was retrieved; the description rests on third-party write-ups.
- The current state of Amp's `amp permissions test` (still shipped or removed with the move to plugins) could not be confirmed.

## Which products checkpoint files before edits and allow rewind? What exactly is restored (files only, conversation too)? What are the documented limits (for example changes made by shell commands not tracked)?

### Takeaway

**Verdict for Feature B part 3: EXISTS** in Claude Code, Copilot CLI, VS Code agent mode, Cursor, Windsurf/Devin Desktop, Cline, Roo Code, Aider (via git commits), OpenCode, Gemini CLI, Amp and Zed; NOT FOUND for Goose and Warp; Codex CLI's per-turn undo appears to have been built and then withdrawn. No product claims to undo shell-command side effects beyond files: the best cases snapshot the whole workspace (Cline, OpenCode, Gemini CLI checkpointing, Aider) so file changes made by commands are caught incidentally.

### Cited Findings

**Claude Code (CLI)**

- "Checkpointing automatically captures the state of your code before each prompt you send that starts a turn." It keeps "file snapshots for the 100 most recent checkpoints in a session", saves them with the conversation (usable after resume), and deletes them in a retention sweep "by default about 30 days after the session last saved one" — [Claude Code checkpointing](https://code.claude.com/docs/en/checkpointing).
- Rewind menu (`/rewind` or Esc twice): "Restore code and conversation", "Restore conversation", "Restore code", "Summarize from here", "Summarize up to here" — [Claude Code checkpointing](https://code.claude.com/docs/en/checkpointing).
- Shell limit: "Once Claude has edited a file with its file editing tools in your conversation, `/rewind` undoes changes that Bash commands make to that file afterward. A file that only Bash commands changed isn't tracked and stays as it is." — [Claude Code checkpointing](https://code.claude.com/docs/en/checkpointing).
- Other limits: subagent edits usually not captured; external and concurrent-session edits not tracked; messages typed mid-turn have no checkpoint of their own; symlinked and hard-linked paths are skipped; "Checkpoints are designed for quick, session-level recovery" and are not a replacement for version control — [Claude Code checkpointing](https://code.claude.com/docs/en/checkpointing).

**Claude Code (desktop app)**

- The fetched portion of the desktop page describes a diff view ("review modifications file by file before creating a pull request") and, in Manual mode, "You see a diff and can accept or reject each change", but no rewind or checkpoint control — [Claude Code desktop](https://code.claude.com/docs/en/desktop).

**OpenAI Codex**

- The official approvals page mentions no undo and advises: "Commit frequently so you can roll back in small increments." — [Codex agent approvals and security](https://learn.chatgpt.com/codex/agent-approvals-security).
- A per-turn "ghost commit" undo was added in September 2025 ("feat: git tooling for undo (#3914)") and later dropped from the docs ("chore: drop undo from the docs (#8431)") **[third-party mirror of the repository]** — [mirror: #3914](https://forge.lthn.ai/core/core-agent-ide/commit/e0fbc112c772f87c9386cb2de992fbf8cdcb07d7), [mirror: #8431](https://forge.lthn.ai/core/core-agent-ide/commit/45727b9ed38e2eee78de8613c2ca25e3bdbc823b).
- A blog states that as of v0.125 "Codex CLI does not ship a production-ready built-in undo mechanism" and that an experimental `/undo` "was removed" **[third-party]** — [Daniel Vaughan, error recovery patterns](https://codex.danielvaughan.com/2026/04/25/codex-cli-error-recovery-rollback-patterns-git-safety-nets/). A community forum thread asks for `/undo` to be re-introduced **[third-party]** — [OpenAI community forum](https://community.openai.com/t/undo-and-conversation-pollution-in-codex/1387225).
- Session forking exists: `codex fork` will "Fork a previous interactive session into a new chat, preserving the original transcript." — [Codex CLI reference](https://learn.chatgpt.com/codex/cli/slash-commands).

**GitHub Copilot CLI**

- `/undo` (alias `/rewind`) or Esc twice while idle opens a rewind picker; the user chooses "Conversation only" or "Conversation + files", with a per-file preview before restoring. It "works in any directory, including folders that aren't Git repositories." — [Copilot CLI: roll back changes](https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli/roll-back-changes).
- Restored: only files Copilot changed, to their state before the selected prompt; a file whose contents no longer match what Copilot last wrote is skipped. Limits: files over 10 MB not captured; a turn changing more than 500 files is not captured; unavailable for remote-backed sessions. "Rewinding cannot be undone. Once you roll back, later session history is permanently removed." — [Copilot CLI: roll back changes](https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli/roll-back-changes).
- Conflict: a search summary of the companion concept page says a Git-based rewind "reverts all changes made after that point, including manual edits and changes from shell commands", which contradicts the how-to page above; the concept page was not read directly — [Copilot CLI: cancel and roll back](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/cancel-and-roll-back).

**GitHub Copilot agent mode in VS Code**

- "Checkpoints are enabled by default for supported chat sessions." "Before processing each request, VS Code creates a snapshot of affected workspace files." Restoring "removes subsequent requests from the conversation history" and restores files. Setting: `chat.checkpoints.enabled` — [VS Code chat checkpoints](https://code.visualstudio.com/docs/copilot/chat/chat-checkpoints).
- Documented limit: a restore does not reverse completed terminal commands, network requests, deployments, or changes tools made to external services — [VS Code chat checkpoints](https://code.visualstudio.com/docs/copilot/chat/chat-checkpoints).

**GitHub Copilot coding agent (cloud)**

- No checkpoint feature was found; its work lands as a pull request, and firewall warnings are posted there — [Customize the agent firewall](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-firewall).

**Cursor**

- Agent "automatically creates them before making significant changes, capturing the state of all modified files." "Restoring a checkpoint reverts files only; it does not remove messages from the conversation." "Checkpoints are stored locally and separate from Git." — [Cursor checkpoints](https://cursor.com/docs/agent/chat/checkpoints).
- Forum replies say restore only undoes edits made with the agent's file-editing tools, while terminal-made and subagent-made changes stay **[third-party, forum]** — [Cursor forum](https://forum.cursor.com/t/the-changes-are-not-rolled-back-after-clicking-the-restore-checkpoint-button/176899/5).

**Windsurf (Devin Desktop, Cascade)**

- A revert will "revert all code changes back to the state of your codebase at the desired step"; "Reverts are currently irreversible, so be careful!"; users can also create a "named snapshot/checkpoint of the current state of your project" — [Devin Desktop Cascade docs](https://docs.devin.ai/desktop/cascade/cascade).

**Cline**

- "Cline maintains a shadow Git repository separate from your project's actual Git history." "After each tool use (file edits, commands, etc.), Cline commits the current state of your files to this shadow repo." Restore options: Restore Files, Restore Task Only, Restore Files & Task. Limit: "For very large repositories, checkpoints may use significant storage and slow down Cline" — [Cline checkpoints](https://docs.cline.bot/features/checkpoints).

**Roo Code** (shut down May 2026)

- Shadow git repository; checkpoints are created when a task begins and before file modifications; "They are not automatically created before command execution." Restore options: Restore Files Only, or Restore Files & Task ("cannot be undone"). Limits: git must be installed, nested git repositories disable checkpoints, changes made outside Roo tasks are not included — [Roo Code checkpoints](https://roocodeinc.github.io/Roo-Code/features/checkpoints).

**Aider**

- "Whenever aider edits a file, it commits those changes with a descriptive commit message." Before editing dirty files, "Aider will first commit any preexisting changes". "`/undo` will undo and discard the last change." Disabling with `--no-auto-commits`, `--no-dirty-commits`, `--no-git` — [Aider git integration](https://aider.chat/docs/git.html).

**OpenCode**

- "OpenCode stores snapshots locally in a separate internal Git object database under its data directory." It "attempts a snapshot immediately before the model call" and again after the step; "The assistant message records which paths changed between those snapshots." `/undo` restores affected files and returns the prompt to the composer; `/redo` reverses it — [OpenCode snapshots](https://opencode.ai/docs/snapshots/), [OpenCode TUI](https://opencode.ai/docs/tui/).
- Limits: "Snapshots cover the session's active directory inside a Git worktree"; git-ignored files excluded; untracked files only up to 2 MiB each; "require a Git repository"; "Capture is best effort."; "Current edits to an affected path can be overwritten". On shell: "Shell commands can change services, processes, network resources, databases, Git state", and restoring a snapshot does not reverse those effects — [OpenCode snapshots](https://opencode.ai/docs/snapshots/).

**Goose**

- No built-in undo, checkpoint or rewind was found. The permissions page does not mention one — [goose permission modes](https://goose-docs.ai/docs/guides/managing-tools/goose-permissions); a goose docs blog post frames undoing unwanted edits as a version-control workflow (search summary) — [goose blog, 2025-12-10](https://goose-docs.ai/blog/2025/12/10/stop-ai-agent-unwanted-changes).

**Gemini CLI**

- Checkpointing (off by default, enabled via `general.checkpointing.enabled`): before an approved file-modifying tool runs, "A commit is made in a special, shadow Git repository located in your home directory" (`~/.gemini/history/<project_hash>`), plus the conversation and the pending tool call. `/restore` reverts project files, restores the conversation and re-proposes the tool call — [Gemini CLI checkpointing](https://geminicli.com/docs/cli/checkpointing/).
- `/rewind` (or Esc twice; announced in v0.27.0 on 2026-02-03 per a search summary): options are rewind conversation and revert code, rewind conversation only, revert code only. "Rewinding only affects file changes made by the AI's edit tools." "It does **not** undo manual edits you've made or changes triggered by the shell tool (`!`)." — [Gemini CLI rewind](https://geminicli.com/docs/cli/rewind/).

**Amp**

- In the CLI, Tab selects a previous message, then `e` edits, `r` restores the thread to that point, `f` forks (feature note dated 2025-10-21 **[older]**) — [Amp: Edit, Restore and Fork in the CLI](https://ampcode.com/news/cli-tab-navigation), [Amp context management guide](https://ampcode.com/guides/context-management).
- "Editing a prior message automatically reverts any changes the agent made after that message", and individual file changes can be reverted from the "N files changed" indicator; this wording came from a mirror of the Amp manual, not ampcode.com **[third-party mirror]** — [manual mirror](https://gsmarenas.netlify.app/host-https-ampcode.com/manual).
- Amp's stated philosophy: "Git makes the cost of a wrong edit negligible." — [Amp: How We Think About Permissions](https://ampcode.com/permissions).

**Zed agent**

- A "Restore Checkpoint" option appears each time the agent performs an edit (docs commit of June 2025 **[older, via repository mirror]**) — [mirror of Zed commit #31898](https://git.secluded.site/zed/commit/8c46e290df3b661a4d8f60d989a6455e250b2815). A later commit made git checkpoint operations work in remote and Dev Container sessions, restoring the "Restore from checkpoint" button there **[repository mirror]** — [mirror of Zed commit #48896](https://git.secluded.site/zed/commit/fbdeb934519e955fd33653ff00a9ad29752fed5f).
- The current Agent Panel page documents review instead: "You can accept or reject each individual change hunk, or the whole set of changes made by the agent." It does not mention checkpoints — [Zed agent panel](https://zed.dev/docs/ai/agent-panel).

**Warp**

- No undo, revert, rewind or checkpoint feature is mentioned on the agent profiles and permissions page, and a targeted search returned only conversation-resume docs — [Warp agent profiles and permissions](https://docs.warp.dev/agents/capabilities/agent-profiles-permissions.md), [Warp agent conversations](https://docs.warp.dev/agents/cli/agent-conversations.md).

### Inferences

- Two implementation families exist. (1) Per-file journals of the agent's own edit tools (Claude Code, Copilot CLI, Gemini `/rewind`, Cursor by forum report): cheap, but blind to files touched only by shell commands. (2) Whole-workspace snapshots in a shadow git store (Cline, Roo Code, Gemini checkpointing, OpenCode, Aider's real commits, the withdrawn Codex ghost commits): catch command-made file changes inside the workspace but cost storage and need git.
- Snapshot timing differs and determines what can be undone: per user prompt (Claude Code, VS Code, Copilot CLI), per model step (OpenCode), per tool use (Cline), before each file-modifying tool (Gemini checkpointing, Roo Code).
- "Undo of shell commands" in every product means at most "restore files the command changed". OpenCode and VS Code say explicitly that processes, network calls, databases, deployments and external services are not reversed. No product was found with a compensating-action or transactional model for commands.
- What is restored splits three ways: files only (Cursor), files or conversation or both at the user's choice (Claude Code, Cline, Gemini CLI, Copilot CLI, Roo Code), and files plus conversation together (VS Code, OpenCode, Gemini `/restore`).
- Rewind is commonly destructive of later history (Copilot CLI, Windsurf, Roo "Files & Task"); OpenCode's `/redo` and Claude Code's retained transcript are exceptions.

### Gaps

- Codex: no official statement was found on whether per-turn undo exists in the current CLI or app; the removal is supported only by third-party sources and a repository mirror. The Codex app's review/diff pane and any revert control were not confirmed.
- Claude Code desktop: the desktop page is long and was only partly read; a rewind control may be documented in the unread portion.
- Copilot CLI: the "Git-based rewind" versus "tools-based rewind" distinction and whether shell-made changes are restored is unresolved between two official pages (one read directly, one only via search summary).
- Cursor: the official page does not state whether shell-made changes are covered; only forum reports say they are not.
- Cline: the docs say a checkpoint is committed after commands, but do not state limits for effects outside the workspace.
- Zed: current official wording for checkpoints was not found on the live docs site; evidence is from repository mirrors.
- Warp and Goose: NOT FOUND after reading their permissions pages and one targeted search each; code-review or diff pages were not read, so a revert control may exist there.
- Windsurf/Devin Desktop: whether reverts cover command-made changes, and whether the successor agent ("Devin Local") has checkpoints, was not established.

## Is there anything close to a single named object that bundles directory + tools + rules + instructions?

### Takeaway

**Verdict for Feature A: PARTIAL — no product was found that bundles all four, shows the active bundle at all times, and requires a visible model request to widen it.** The nearest pieces are Codex permission profiles (named filesystem + network policy, with a `request_permissions` tool for runtime widening), Roo Code custom modes and OpenCode agents (named instructions + tools/permissions, model-requested switch with approval in Roo), and Claude Code's `--agent` definitions plus per-directory settings.

### Cited Findings

| Product object                | Named | Root directory               | Tool set                    | Permission rules                | Instructions               | Active one shown | Model can request widening        |
| ----------------------------- | ----- | ---------------------------- | --------------------------- | ------------------------------- | -------------------------- | ---------------- | --------------------------------- |
| Codex permission profile      | yes   | workspace roots + path rules | no                          | filesystem + network only       | no                         | not stated       | `request_permissions` (see below) |
| Roo Code custom mode          | yes   | no (file regex only)         | tool groups                 | edit `fileRegex`                | role + custom instructions | mode selector    | `switch_mode` with approval       |
| OpenCode agent                | yes   | no                           | via permissions             | yes, incl. `external_directory` | system prompt              | not stated       | not found                         |
| Claude Code agent (`--agent`) | yes   | no                           | `tools` / `disallowedTools` | `permissionMode` only           | prompt body                | startup header   | not found                         |
| Zed agent profile             | yes   | no                           | built-in + MCP tools        | no (explicitly separate)        | no                         | profile selector | not found                         |
| Warp agent profile            | yes   | not on fetched page          | MCP allow/deny              | autonomy levels + command lists | no                         | not stated       | not found                         |

- **Codex permission profiles:** "A profile is a named policy that combines filesystem rules" and network rules; `[permissions.<name>.workspace_roots]` adds directories; profiles can `extends` another; the page does not say a profile carries an approval policy, model or instructions, and labels the feature beta — [Codex permission profiles](https://learn.chatgpt.com/codex/permissions).
- **Codex runtime widening:** `request_permissions` is a category the `granular` approval policy can keep interactive — [Codex agent approvals and security](https://learn.chatgpt.com/codex/agent-approvals-security). Third-party sources describe a built-in tool by which "running turns can request additional permissions at runtime" and a client reply granting "an approved subset of the requested permission profile" **[third-party]** — [havoptic release mirror](https://www.havoptic.com/r/openai-codex-rust-v0.113.0), [Daniel Vaughan](https://codex.danielvaughan.com/2026/04/08/codex-cli-approval-framework).
- **Codex "Custom (config.toml)" mode:** the app/IDE/CLI picker has an entry that "Uses permissions defined in config.toml"; the page advises "Check the selected mode for the current chat" — [Codex permission modes](https://learn.chatgpt.com/codex/permission-modes).
- **Roo Code custom modes:** bundle `slug`, `name`, `roleDefinition` ("placed at the beginning of the system prompt"), tool `groups` with optional `fileRegex` ("A regular expression string to control which files the mode can edit"), and `customInstructions`; project-level `.roomodes` overrides global — [Roo Code custom modes](https://roocodeinc.github.io/Roo-Code/features/custom-modes). The model's `switch_mode` "Requires explicit user approval for each mode transition" — [Roo Code switch_mode](https://roocodeinc.github.io/Roo-Code/advanced-usage/available-tools/switch-mode). Product shut down May 2026 **[third-party]** — [Morph](https://www.morphllm.com/roo-code).
- **OpenCode agents:** defined in config or as Markdown at `~/.config/opencode/agents/<name>.md` (global) or `.opencode/agents/<name>.md` (project); fields include description, mode (primary/subagent/all), model, system prompt, and an ordered permissions list; no root-directory field is listed. "A custom subagent uses its own permissions, not a subset of its parent's" — [OpenCode agents](https://opencode.ai/docs/agents/), [OpenCode permissions](https://opencode.ai/docs/permissions/).
- **Claude Code agents:** subagent frontmatter includes `name`, `description`, `tools`, `disallowedTools`, `model`, `permissionMode`, `mcpServers`, `hooks`, `skills`, `isolation`; there is no working-directory field ("A subagent starts in the main conversation's current working directory"). `claude --agent <name>` or the `agent` setting makes "the main thread itself [take] on that subagent's tool restrictions and model", and "The agent name appears as `@<name>` in the startup header so you can confirm it's active." — [Claude Code subagents](https://code.claude.com/docs/en/sub-agents).
- **Claude Code directory-keyed configuration:** permission rules and `additionalDirectories` live in per-project `.claude/settings.json`; `/cd` to another directory swaps in that directory's settings, MCP servers and additional directories, and an untrusted directory's trust prompt lists "the allow rules, additional directories, hooks, and helper commands the directory's settings would activate" — [Claude Code permissions](https://code.claude.com/docs/en/permissions).
- **Claude Code desktop saved environments:** "the environment already holds its folders"; mode choice "is remembered per folder" — [Claude Code desktop](https://code.claude.com/docs/en/desktop), [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes).
- **Zed agent profiles:** "A profile can set a default model and choose which built-in tools and MCP tools are available." "Profiles do not decide whether a tool call is allowed automatically." — [Zed agent profiles](https://zed.dev/docs/ai/agent-profiles).
- **Warp agent profiles:** name, base model, per-action autonomy, MCP allow/deny, command allowlist and denylist; directory binding is not mentioned on the page — [Warp agent profiles and permissions](https://docs.warp.dev/agents/capabilities/agent-profiles-permissions.md).
- **VS Code custom agents:** tool selections are specified in a custom agent ("specify tools in a custom agent"); permission level is a separate picker — [VS Code: agent tools](https://code.visualstudio.com/docs/copilot/agents/agent-tools), [VS Code: Manage approvals and permissions](https://code.visualstudio.com/docs/agents/run/approvals).
- **Gemini CLI:** rules are grouped by tier and can be limited to approval `modes`, but there is no named bundle; the project-level Workspace tier "is currently non-functional" — [Gemini CLI policy engine](https://geminicli.com/docs/reference/policy-engine/).
- **Cursor:** allowlists and classifier instructions can live in `~/.cursor/permissions.json` or a project's `.cursor/` folder; run mode is a global setting — [Cursor run modes](https://cursor.com/docs/agent/security/run-modes).
- **Model self-widening is treated as a threat in at least one product:** Claude Code's auto-mode classifier blocks "Sending keystrokes to Claude Code's own tmux pane to drive its own interface, which the classifier treats as Claude changing its own permissions or oversight" — [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes).

### Inferences

- The industry splits the proposed "scope" into two unrelated named things: an _agent/mode/profile_ (instructions + tools, sometimes model) and a _permission posture_ (sandbox + rules), with the directory left implicit as "wherever the session was started". No surveyed product joins them under one name.
- The directory is the de facto scope identity in Claude Code, Cursor, OpenCode and Gemini CLI: configuration is discovered from the project folder, so "this project" exists as a scope but has no name, no explicit indicator beyond the path, and no first-class "whole machine" sibling.
- Explicit, visible, model-initiated widening exists only in fragments: Codex `request_permissions` (permissions), Roo `switch_mode` (mode), Claude Code's unsandboxed-retry prompt (one command), Cursor's sandbox-escape approval (one command). In most products widening is user-initiated (`/add-dir`, mode picker) or happens through ordinary per-call approval prompts.
- A named-scope object as described in Feature A would therefore be a new composition of existing ideas rather than a copy of a shipping feature; the closest prior art to cite is Codex permission profiles for the policy half and Roo Code modes / OpenCode agents for the instructions-and-tools half.

### Gaps

- Codex: how the active permission profile is displayed, and the official specification of `request_permissions` (granularity, UI rendering, whether grants persist), were not found in official docs; details rest on third-party write-ups.
- Whether Warp profiles can be bound to directories, and whether Cursor, Windsurf/Devin Desktop or Goose have any per-project named profile, was not established.
- Cline (Plan/Act modes and `.clinerules`), Copilot custom agents and Gemini CLI extensions/subagents were not examined in depth as bundle candidates.
- Products outside the requested list (for example Kiro and Kilo Code, which surfaced in searches for checkpoints) were not researched.
- NOT FOUND, places looked: official permission, profile, mode and agent-definition docs of all fourteen products as listed above. This is absence of documentation found in one research pass, not proof of absence.
