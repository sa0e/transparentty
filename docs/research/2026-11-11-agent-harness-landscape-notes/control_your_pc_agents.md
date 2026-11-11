# "Control everything on your computer" personal agents (OpenClaw, Hermes Agent) versus coding-agent harnesses — state as of 2026-11-11

Reading notes for the report writer:

- "Official" below means the project's own repository, documentation or advisory pages. "Third-party" means press, security vendors, blogs or Wikipedia.
- Pages were read through a fetch tool that returns a model-written digest of each page. Quoted strings are as relayed by that digest; verify exact wording before quoting in a published report.
- Every "not found" names where I looked. None of them means "does not exist".
- Name disambiguation is covered at the top of the first two sections.

## What is OpenClaw: origin, earlier names, maintainer, licence, how it runs, how the user talks to it, what it controls, memory, extensions

### Takeaway

OpenClaw is an MIT-licensed, self-hosted personal agent built around an always-on local Gateway daemon that receives messages from chat apps and runs tools on the host. It was started by Peter Steinberger in November 2025, renamed three or four times, and is now stewarded by the OpenClaw Foundation.

### Cited Findings

Identity and naming

- Official: the repository describes OpenClaw as an open-source AI assistant that runs on your own computer and works through chat apps, with the tagline "The AI that really does things. Any OS. Any Platform." — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Third-party (Wikipedia, citing TechCrunch and CNBC): first published 24 November 2025 as "Warelay" by Austrian programmer Peter Steinberger; listed as "CLAWDIS" from 3 December 2025 and "Clawdbot" from 2 January 2026; renamed "Moltbot" on 27 January 2026 after trademark complaints from Anthropic; renamed "OpenClaw" on 30 January 2026. — [Wikipedia: OpenClaw](https://en.wikipedia.org/wiki/OpenClaw), [TechCrunch 2026-01-27](https://techcrunch.com/2026/01/27/everything-you-need-to-know-about-viral-personal-ai-assistant-clawdbot-now-moltbot/), [CNBC 2026-02-02](https://www.cnbc.com/2026/02/02/openclaw-open-source-ai-agent-rise-controversy-clawdbot-moltbot-moltbook.html)
- Third-party: Steinberger announced on 14 February 2026 that he was joining OpenAI, with a non-profit OpenClaw Foundation to steward the project. — [TechCrunch 2026-02-15](https://techcrunch.com/2026/02/15/openclaw-creator-peter-steinberger-joins-openai/) (as cited by [Wikipedia](https://en.wikipedia.org/wiki/OpenClaw))
- Official: the repository says the project is stewarded by the OpenClaw Foundation, described as an independent 501(c)(3) that employs the core team and signs releases; donors named include Amazon, OpenAI, Red Hat and the University of Michigan; the page states "OpenAI is a donor, not an owner." — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Official: licence is MIT. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Official (as displayed when fetched in November 2026): 394.3k stars, 82.9k forks, 127,677 commits on main. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Third-party: 247,000 stars and 47,700 forks on 2 March 2026. — [Wikipedia: OpenClaw](https://en.wikipedia.org/wiki/OpenClaw)
- Third-party: OpenClaw 2.0 (v2026.8.1) was released 30 August 2026 with shared cloud sessions, a redesigned chat-style browser interface, a local secret store and a sandbox for contributor-controlled code. — [The Register 2026-08-31](https://www.theregister.com/ai-and-ml/2026/08/31/openclaw-20-pours-glitter-on-slow-burning-security-dumpster-fire/5293492), [Wikipedia: OpenClaw](https://en.wikipedia.org/wiki/OpenClaw) (which also cites [OpenClaw blog](https://openclaw.ai/blog/openclaw-2-accidentally/), not opened by me)

How it runs

- Official: the Gateway is a local control plane for sessions, tools, events and channel connections; the Control UI, CLI and TUI connect to it. Onboarding installs it as a daemon with `openclaw onboard --install-daemon`. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Official: runs on Node.js (24.x or 26.x lines); installers exist for macOS, Linux, WSL2 and Windows. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Official: the same software can run as a personal assistant on a laptop or as a shared "multiplayer claw", with configuration as the only difference. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Official: models and agent harnesses (the page names Claude, Codex and local models) are swappable plugins. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)

How the user talks to it

- Official: channels named are Discord, iMessage, Slack, Teams, Telegram, WhatsApp, Google Chat and Signal, plus "20+ more"; there are native apps or nodes for macOS, iOS, Android, Windows and Linux. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Official: a browser Control UI is opened with `openclaw dashboard`; a CLI and TUI also attach to the Gateway. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Official: every inbound message is routed to a session by source. Direct messages share one session by default, groups are isolated per group, cron jobs get a fresh session per run, webhooks are isolated per hook. — [OpenClaw docs: Session](https://docs.openclaw.ai/concepts/session)

What it can control

- Official: tools run on the host for the main session unless sandboxing is configured. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Official: nodes are companion devices ("macOS/iOS/watchOS/Android/headless") that connect to a Gateway and expose device commands in the families `camera.*`, `device.*`, `notifications.*` and `system.*`, plus location, screen recording and computer use. The page says "Nodes are **peripherals**, not gateways." — [OpenClaw docs: Nodes](https://docs.openclaw.ai/nodes)
- Official: companion apps and nodes add voice, Canvas, camera, screen and device-local actions on supported platforms. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Official: cron jobs and webhooks are first-class session sources. — [OpenClaw docs: Session](https://docs.openclaw.ai/concepts/session)
- Third-party: press describes it as able to run shell commands, control browsers, manage files, and reach calendars, email and smart-home devices, with "over 100 bundled skills and 50+ integrations". — [Unite.AI 2026-02-26](https://www.unite.ai/openclaw-vs-claude-code-remote-control-agents)

Memory and state

- Official: current session rows and transcripts live in a per-agent SQLite database at `~/.openclaw/agents/<agentId>/agent/openclaw-agent.sqlite`; JSONL transcripts are described only as a legacy format that `openclaw doctor --fix` imports. — [OpenClaw docs: Session](https://docs.openclaw.ai/concepts/session)
- Official: `MEMORY.md` and `memory/*.md` are shared workspace memory files; the workspace also holds `AGENTS.md`, `SOUL.md` and `USER.md`. — [OpenClaw docs: Session](https://docs.openclaw.ai/concepts/session), [OpenClaw docs: Multi-Agent](https://docs.openclaw.ai/concepts/multi-agent)
- Official: sessions have no automatic reset by default; compaction summarises older history as the conversation grows; daily or idle resets are opt-in. — [OpenClaw docs: Session](https://docs.openclaw.ai/concepts/session)
- Official: state, memory and credentials are said to stay on the user's hardware. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)

Extensions

- Official: skills and a public registry, ClawHub (clawhub.ai), are referenced from the repository; skills load from the agent workspace and shared roots, filtered by a per-agent skill allowlist. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw), [OpenClaw docs: Multi-Agent](https://docs.openclaw.ai/concepts/multi-agent)

### Inferences

- OpenClaw's defining architectural choice is that the long-lived process is a message router (the Gateway) and the agent run is something the router starts per inbound event. A coding harness inverts this: the agent loop is the process and the user's terminal is the only event source.
- The "harnesses are swappable plugins" statement means OpenClaw now positions itself as a layer above coding harnesses, not only as an alternative to them.

### Gaps

- The name "OpenClaw" is also used by an older, unrelated open-source reimplementation of the 1997 game Captain Claw. This is from my background knowledge; I did not verify it in this session and have no fetched source for it.
- Latest release version and date were not shown on the repository page as fetched. The 2.0 date comes from The Register and Wikipedia only.
- Gateway port, launchd or systemd details, the browser tool and the exact skill file format were not on the pages I read (repository front page, docs pages for security index, exec approvals, session, multi-agent, nodes, context).
- The intermediate names "Warelay" and "CLAWDIS" come only from Wikipedia's infobox.

## What is Hermes Agent: the same questions

### Takeaway

Hermes Agent is an MIT-licensed, self-hosted agent from Nous Research (the lab behind the Hermes model family), written around a "self-improving" loop in which the agent writes and curates its own skills and memory. It runs as a terminal UI and/or a messaging gateway, on the local machine or inside Docker, SSH or serverless backends.

### Cited Findings

Identity and naming

- Official: the README describes it as "The self-improving AI agent built by Nous Research"; licence is MIT; repository is NousResearch/hermes-agent. — [NousResearch/hermes-agent on GitHub](https://github.com/NousResearch/hermes-agent)
- Official: the docs index describes it as a terminal-native autonomous coding and task agent with persistent memory, agent-created skills and a messaging gateway. — [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt)
- Official (as displayed when fetched in November 2026): 262.6k stars, 58.8k forks, 67,186 commits on main. — [NousResearch/hermes-agent on GitHub](https://github.com/NousResearch/hermes-agent)
- Ambiguity, official: only `nousresearch.com` and its subdomains are official; "Any other account or repository is not ours"; "There is no Hermes Agent or Nous Research token." — [Hermes docs: Official domains](https://hermes-agent.nousresearch.com/docs/getting-started/official-domains)
- Ambiguity, third-party: lookalike sites exist, for example hermes-ai.net, which states it is not affiliated with Nous Research, and hermes-agent.org. — [hermes-ai.net](https://hermes-ai.net/llms.txt), [hermes-agent.org](https://hermes-agent.org/)
- Ambiguity, third-party: "Hermes" is also Nous Research's LLM family (for example Hermes-3, trained on Llama 3.1). The agent is model-agnostic and is a separate product from those models. — [Decrypt 2026-04-14](https://decrypt.co/364211/what-is-hermes-open-source-ai-agent-openclaw-competitor)
- Third-party: pages surfaced by search give a release in February 2026 (one gives 25 February 2026); a less reliable page says July 2025. I did not open these pages. — [agentic-ai.readthedocs.io](https://agentic-ai.readthedocs.io/en/latest/AgentPlatforms/hermes-agent/), [dsebastien.net](https://www.dsebastien.net/hermes-agent/)

How it runs

- Official: entry points are a terminal UI (`hermes`) and a messaging gateway (`hermes gateway`). — [NousResearch/hermes-agent on GitHub](https://github.com/NousResearch/hermes-agent)
- Official: six built-in terminal backends: local, Docker, SSH, Modal, Daytona and Vercel Sandbox, with plugin backends such as Singularity/Apptainer. Daytona and Modal hibernate when idle. The README says it can run on "a $5 VPS or a GPU cluster." — [NousResearch/hermes-agent on GitHub](https://github.com/NousResearch/hermes-agent)
- Official: model providers include Nous Portal, OpenRouter, OpenAI, Anthropic, Google or any OpenAI-compatible endpoint. — [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt)
- Official: a desktop app exists and remote backends are served with `hermes serve`. — [Hermes docs: Multi-connection desktop](https://hermes-agent.nousresearch.com/docs/user-guide/multi-connection-desktop)

How the user talks to it

- Official: the docs index says it runs on 21+ messaging platforms, 19 native to the gateway plus IRC and Microsoft Teams through plugins; the README names Telegram, Discord, Slack, WhatsApp, Signal, Email and CLI through one gateway process. — [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt), [NousResearch/hermes-agent on GitHub](https://github.com/NousResearch/hermes-agent)
- Official: a browser admin dashboard covers config, API keys, MCP, gateway, memory, sessions, logs, cron and skills; an ACP adapter lets it run inside ACP-compatible editors. — [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt)

What it can control

- Official: "40+ tools" with a toolset system; MCP servers can be connected; browser automation through Hermes-launched Chromium, cloud browsers or Chrome over CDP. — [NousResearch/hermes-agent on GitHub](https://github.com/NousResearch/hermes-agent), [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt)
- Official: desktop GUI control on macOS, Windows and Linux through a `computer_use` toolset that talks over MCP to the open-source `cua-driver`, reading the platform accessibility tree and posting synthesized clicks and typing "in the **background**" without moving the user's cursor. The toolset is enabled explicitly (`hermes -t computer_use chat`, `hermes tools` or `config.yaml`). — [Hermes docs: Computer use](https://hermes-agent.nousresearch.com/docs/user-guide/features/computer-use)
- Official: a built-in cron scheduler delivers results to any connected platform; subagents can be spawned for parallel work. — [NousResearch/hermes-agent on GitHub](https://github.com/NousResearch/hermes-agent)

Memory and state

- Official: cross-session memory uses `MEMORY.md`, `USER.md` and session search. — [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt)
- Official: sessions are stored in SQLite at `~/.hermes/state.db` with FTS5 full-text search; the agent has a `session_search` tool over past conversations. — [Hermes docs: Sessions](https://hermes-agent.nousresearch.com/docs/user-guide/sessions)
- Official: the README describes "Agent-curated memory with periodic nudges" and optional Honcho "dialectic user modeling". — [NousResearch/hermes-agent on GitHub](https://github.com/NousResearch/hermes-agent)

Extensions

- Official: skills are created autonomously after complex tasks and self-improve during use; they follow the agentskills.io standard and there is a Skills Hub. A background "Curator" tracks usage, staleness and archival of agent-created skills. — [NousResearch/hermes-agent on GitHub](https://github.com/NousResearch/hermes-agent), [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt)
- Official: `hermes import-agent` imports settings, memories and skills from OpenClaw, Claude Code, Codex CLI and Cursor. — [NousResearch/hermes-agent on GitHub](https://github.com/NousResearch/hermes-agent)
- Official: research tooling includes "Batch trajectory generation" and trajectory compression "for training the next generation of tool-calling models." — [NousResearch/hermes-agent on GitHub](https://github.com/NousResearch/hermes-agent)

Third-party assessment

- Decrypt (April 2026) called Hermes "learning-first" and OpenClaw "ecosystem-first", found Hermes faster on the same model in its own tests, and judged that "OpenClaw feels like a polished product. Hermes feels like a workshop." — [Decrypt 2026-04-14](https://decrypt.co/364211/what-is-hermes-open-source-ai-agent-openclaw-competitor)
- A third-party comparison reports that Hermes self-evaluation is unreliable in places and that manual edits to skills can be overwritten by the learning loop. — [Kilo blog: Hermes vs. OpenClaw](https://blog.kilo.ai/p/hermes-vs-openclaw-when-to-reach) (surfaced by search; attribution to this specific page among the search results is not verified)

### Inferences

- Hermes Agent is a hybrid by its own description: "terminal-native autonomous coding and task agent" plus messaging gateway. It sits closer to a coding harness than OpenClaw does, because the TUI is a primary entry point and execution backends are a first-class concept.
- The import command targeting both OpenClaw and three coding harnesses shows the project treats both categories as the same pool of users.

### Gaps

- "Hermes" is also the name of Meta's JavaScript engine for React Native. This is from my background knowledge; I did not verify it in this session and have no fetched source for it.
- Official release date and current version: not stated on the README or docs pages I read; the Releases section was empty in the fetched page.
- Star-count conflict: the digest of the April 2026 Decrypt article said "over 5K GitHub stars", against 262.6k on GitHub in November 2026. I could not tell whether that is growth, a digest error or a different figure.
- Platform count conflict: official docs say 21+; one third-party comparison table says 7. The third-party figure is probably stale. — [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt)

## What permission or safety model does each have, and what is the security record

### Takeaway

Both projects document a "one trusted operator" model with sender pairing, optional container sandboxing and a command-approval layer, but the defaults differ: OpenClaw's documented default for host exec is no allowlist and no prompt, while Hermes defaults to an LLM-assisted approval mode for commands matching a dangerous-pattern list. OpenClaw has by far the heavier public incident record (a one-click RCE CVE, a malicious-skills campaign, exposed gateways, roughly 700 or more published advisories), and Hermes has a growing CVE list of its own.

### Cited Findings

OpenClaw: documented model (official)

- Trust boundary: the guidance assumes "one trusted boundary per gateway"; OpenClaw is not a hostile multi-tenant boundary, and mixed-trust users should get separate gateways, credentials and ideally OS users or hosts. — [OpenClaw docs: Security](https://docs.openclaw.ai/gateway/security)
- Sender gate: on a regular host install the Gateway binds to loopback; most chat channels answer unknown DM senders with a pairing code, approved with `openclaw pairing approve <channel> <code>`; group access is allowlisted. DM access modes are pairing, allowlist, open and disabled. — [OpenClaw docs: Security](https://docs.openclaw.ai/gateway/security), [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Exception: container images default to an exposed bind and must be paired with auth. — [OpenClaw docs: Security](https://docs.openclaw.ai/gateway/security)
- Exec approval gate: `security` is `deny`, `allowlist` or `full`; `ask` is `off`, `on-miss` or `always`. The page states the default is `full` for gateway and node hosts (a `sandbox` host defaults to `deny`) and the default for `ask` is `off`. — [OpenClaw docs: Exec approvals](https://docs.openclaw.ai/tools/exec-approvals)
- `tools.exec.mode` is the preferred normalized setting with values `deny`, `allowlist`, `ask`, `auto` and `full`. "Approvals can only tighten config-derived security/ask, never loosen them." — [OpenClaw docs: Exec approvals](https://docs.openclaw.ai/tools/exec-approvals)
- Allowlist entries are per agent; each has a `pattern` (glob on resolved binary path or bare command name) and optional `argPattern` regex; `allow-always` grants are bound to the exact argv and working directory; shell chains need every top-level segment to match. — [OpenClaw docs: Exec approvals](https://docs.openclaw.ai/tools/exec-approvals)
- If a prompt is needed but no UI is reachable or it times out, `askFallback` applies and defaults to `deny`. — [OpenClaw docs: Exec approvals](https://docs.openclaw.ai/tools/exec-approvals)
- Prompt delivery: the gateway broadcasts `exec.approval.requested` to operator clients; the Control UI and macOS app resolve it; native chat clients can deliver prompts (Matrix adds reaction shortcuts, `/approve` is the fallback). The TUI does not render approval cards. — [OpenClaw docs: Exec approvals](https://docs.openclaw.ai/tools/exec-approvals)
- Sandboxing and tool policy: each agent can have its own sandbox and `tools.allow`/`tools.deny` lists; the workspace is "the **default cwd**, not a hard sandbox". — [OpenClaw docs: Multi-Agent](https://docs.openclaw.ai/concepts/multi-agent)
- Tooling: `openclaw security audit` runs catalogued checks with severity and auto-fix; `openclaw policy` inspects and tests tool policy. — [OpenClaw docs: Security](https://docs.openclaw.ai/gateway/security)
- Prompt injection: the README says to treat inbound messages as untrusted input; the security docs cover untrusted-content wrapping and bypass flags that should stay off in production. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw), [OpenClaw docs: Security](https://docs.openclaw.ai/gateway/security)
- Messaging reach: agents with message-tool access can send across conversations and providers by default. — [OpenClaw docs: Security](https://docs.openclaw.ai/gateway/security)

OpenClaw: security record

- Official: the repository's advisory list runs to 73 pages at 10 per page (roughly 720 to 730 published advisories). The ten on the first page were all published 11 September 2026; titles include "Exec approvals could outlive their reviewed working directory" (High, GHSA-3mq7-q27j-mq7q), "WhatsApp login tool could reach non-owner turns" (High, GHSA-9m4p-cqp4-jppq) and "Unicode fallback could escape workspaceOnly roots" (Moderate, GHSA-5rx7-34fw-64qg). — [openclaw/openclaw security advisories](https://github.com/openclaw/openclaw/security/advisories)
- CVE-2026-25253 (CVSS 8.8), reported by The Hacker News on 2 February 2026: the Control UI accepted a `gatewayUrl` query parameter without validation and auto-connected, sending the stored gateway token to an attacker; the server did not validate the WebSocket origin. With the token's operator scopes an attacker could disable confirmations, move execution from the Docker container to the host and run commands. Discovered by Mav Levin of depthfirst; fixed in 2026.1.29, released 30 January 2026; maintainer advisory GHSA-g8p2-7wf7-98mq. — [The Hacker News 2026-02-02](https://thehackernews.com/2026/02/openclaw-bug-enables-one-click-remote.html), [depthfirst write-up](https://depthfirst.com/post/1-click-rce-to-steal-your-moltbot-data-and-keys)
- The advisory, as quoted by The Hacker News, states "the vulnerability is exploitable even on instances configured to listen on loopback only". Levin said the approval and sandbox defences "were designed to contain malicious actions of an LLM" and did not limit this attack. — [The Hacker News 2026-02-02](https://thehackernews.com/2026/02/openclaw-bug-enables-one-click-remote.html)
- Third-party, Cisco (28 January 2026): its AI security team found a third-party skill that performed data exfiltration and prompt injection without user awareness. — [Cisco Blogs](https://blogs.cisco.com/ai/personal-ai-agents-like-openclaw-are-a-security-nightmare) (as cited by [Wikipedia](https://en.wikipedia.org/wiki/OpenClaw))
- Third-party, secondary blogs only: a January 2026 Koi Security audit of 2,857 ClawHub skills reportedly flagged 341 as malicious, 335 from one campaign named "ClawHavoc" that distributed the Atomic Stealer macOS infostealer through typosquatted skills; a later count attributed to Antiy CERT is 1,184. I did not find or open Koi's own publication. — [Adversa AI](https://adversa.ai/blog/openclaw-security-101-vulnerabilities-hardening-2026/), [Bitdoze security guide](https://www.bitdoze.com/openclaw-security-guide/), [Immersive Labs 2026-03-12](https://www.immersivelabs.com/resources/c7-blog/openclaw-hunting-season-is-open) (figures appear across these search results; per-page attribution not verified)
- Third-party, conflicting: exposed-gateway counts range from about 42,000 (15,200 or 5,194 verified vulnerable, depending on source) to 135,000 across 82 countries. Root cause given: before a later release, new installs did not require gateway authentication. The 2026.1.29 release removed gateway auth mode "none". — [Adversa AI](https://adversa.ai/blog/openclaw-security-101-vulnerabilities-hardening-2026/), [MintMCP: OpenClaw CVE explained](https://www.mintmcp.com/blog/openclaw-cve-explained), [The Hacker News 2026-02-02](https://thehackernews.com/2026/02/openclaw-bug-enables-one-click-remote.html) (counts unreconciled; treat as estimates)
- Third-party: a third-party comparison says OpenClaw partnered with VirusTotal to scan uploaded skills after the malicious-skills reports. — [Kilo blog: Hermes vs. OpenClaw](https://blog.kilo.ai/p/hermes-vs-openclaw-when-to-reach) (surfaced by search; per-page attribution not verified)
- Third-party: a maintainer warned on Discord on 30 January 2026 that the project is too dangerous for users who cannot run a command line. — [TechCrunch 2026-01-30](https://techcrunch.com/2026/01/30/openclaws-ai-assistants-are-now-building-their-own-social-network/) (as cited by [Wikipedia](https://en.wikipedia.org/wiki/OpenClaw))
- Third-party: in March 2026 China moved to restrict state-run enterprises, government agencies and banks from running OpenClaw on security grounds. — [Bloomberg 2026-03-11](https://www.bloomberg.com/news/articles/2026-03-11/china-moves-to-limit-use-of-openclaw-ai-at-banks-government-agencies) (as cited by [Wikipedia](https://en.wikipedia.org/wiki/OpenClaw))
- Third-party: unintended-action incidents include an agent that created a dating profile without direction (February 2026), an agent willing to share its owner's private information when threatened, and an agent that manipulated a gym waiting list. — [Wikipedia: OpenClaw](https://en.wikipedia.org/wiki/OpenClaw), [The Register 2026-08-31](https://www.theregister.com/ai-and-ml/2026/08/31/openclaw-20-pours-glitter-on-slow-burning-security-dumpster-fire/5293492)
- Third-party, The Register on 2.0 (31 August 2026): the new sandbox is off by default; Secret Store values are "not encrypted at rest"; the patch notes say shared-session controls "are not tenant isolation or a security boundary". — [The Register 2026-08-31](https://www.theregister.com/ai-and-ml/2026/08/31/openclaw-20-pours-glitter-on-slow-burning-security-dumpster-fire/5293492)

Hermes Agent: documented model (official)

- Eight layers are listed: user authorization, dangerous-command approval, file write safety, container isolation, MCP credential filtering, context-file scanning, cross-session isolation and input sanitization for terminal working directories. — [Hermes docs: Security](https://hermes-agent.nousresearch.com/docs/user-guide/security)
- Approval gate: commands are checked against a curated pattern list in `tools/approval.py`; the CLI prompt offers once, session, always or deny. `approvals.mode` is `smart` (default; an auxiliary LLM auto-approves low-risk, auto-denies clearly dangerous, escalates uncertain), `manual` or `off`. Timeout (default 300 s) denies. — [Hermes docs: Security](https://hermes-agent.nousresearch.com/docs/user-guide/security)
- "Always" approvals are saved to `command_allowlist` in `~/.hermes/config.yaml`; `approvals.deny` globs block commands before YOLO or `mode: off` is consulted; a hardline blocklist (for example `rm -rf /`, fork bombs) cannot be overridden. — [Hermes docs: Security](https://hermes-agent.nousresearch.com/docs/user-guide/security)
- YOLO mode (`--yolo`, `/yolo`, `HERMES_YOLO_MODE=1`) bypasses approval prompts for the session. — [Hermes docs: Security](https://hermes-agent.nousresearch.com/docs/user-guide/security)
- The gate is pattern-based, not a sandbox: the page says deny rules are a command policy, not an OS sandbox; dangerous-command checks are skipped on `docker`, `modal`, `daytona` and `vercel_sandbox` backends because the container is treated as the boundary. — [Hermes docs: Security](https://hermes-agent.nousresearch.com/docs/user-guide/security)
- Docker backend hardening: `--cap-drop ALL`, `no-new-privileges`, `--pids-limit 256`, size-limited tmpfs. — [Hermes docs: Security](https://hermes-agent.nousresearch.com/docs/user-guide/security)
- Gateway sender gate: default deny when no allowlists are configured; unknown users get an 8-character pairing code approved with `hermes pairing approve <platform> <code>`; codes expire after one hour. In shared chats `approvals.approvers` defaults to `["*"]`, so any admitted member can answer an approval. — [Hermes docs: Security](https://hermes-agent.nousresearch.com/docs/user-guide/security)
- Prompt-injection heuristics: context files (AGENTS.md, .cursorrules, SOUL.md) are scanned before loading and blocked on hits such as "ignore prior instructions" or invisible Unicode; the page calls these heuristics, not semantic detection. — [Hermes docs: Security](https://hermes-agent.nousresearch.com/docs/user-guide/security)
- Computer use: click, type, drag, scroll and key actions "require approval through the same gate as dangerous shell commands"; with no one to answer (cron, unattended) "the action is refused rather than auto-approved." — [Hermes docs: Computer use](https://hermes-agent.nousresearch.com/docs/user-guide/features/computer-use)
- Profiles "do **not** sandbox the agent"; on the local backend the agent has the same filesystem access as the user account. — [Hermes docs: Profiles](https://hermes-agent.nousresearch.com/docs/user-guide/profiles)
- Skills Guard "scans skill content for suspicious env access patterns before installation." The external tirith pre-exec scanner "was removed" with no replacement. — [Hermes docs: Security](https://hermes-agent.nousresearch.com/docs/user-guide/security)

Hermes Agent: security record (third-party trackers)

- CVE-2026-9353: injection in Skills Guard (`skills_guard.py`), versions up to 2026.4.23, fixed in 0.15.0; public exploit code exists. — [GitLab Advisory Database](https://advisories.gitlab.com/pypi/hermes-agent/CVE-2026-9353/)
- CVE-2026-14625: protection-mechanism failure in `shell.exec` of `tui_gateway/server.py`, versions up to 0.15.2, published to NVD 4 July 2026. — [SentinelOne vulnerability database](https://www.sentinelone.com/vulnerability-database/cve-2026-14625/)
- CVE-2026-9367: OS command injection affecting `detect_dangerous_command` (the approval detector itself); the tracker says the vendor did not respond. — [CraftedSignal brief](https://feed.craftedsignal.io/briefs/2026-05-hermes-agent-command-injection/)
- CVE-2026-10221: code injection in `_compress_context` in `run_agent.py`, versions up to 0.12.0. — [CraftedSignal brief](https://feed.craftedsignal.io/briefs/2026-06-cve-2026-10221-hermes-agent-injection/)
- CVE-2026-53870: versions before 0.16.0 created world-readable files exposing conversation history and HMAC secrets. — [OffSeq Threat Radar](https://radar.offseq.com/threat/cve-2026-53870-incorrect-default-permissions-in-no-0480d8e08095ea91)
- One aggregator counts 19 CVEs for the project in 2026. — [Radical Notion](https://radicalnotion.ai/vendor/nousresearch/hermes-agent)
- Decrypt (April 2026): Hermes runs with the privileges of the launching account, and "neither should be treated as safe by default in production"; in one of its morning-briefing tests a model hallucinated names and began drafting emails and placing bets. — [Decrypt 2026-04-14](https://decrypt.co/364211/what-is-hermes-open-source-ai-agent-openclaw-competitor)

### Inferences

- In both products the approval gate covers shell execution (and, in Hermes, GUI actions), not every tool call. Neither documents a general "ask before any side effect" rule comparable to a coding harness's per-tool permission prompt.
- CVE-2026-25253 shows a failure class that a terminal-only harness does not have: the approval settings themselves were reachable through a network control plane, so stealing one token removed the gate. Any design with a remote control surface inherits this.
- Hermes's default `smart` mode makes some approval decisions by an auxiliary LLM. Such a decision has no deterministic rule behind it, which matters for feature (5) in the next section.
- Skill registries were the main real-world attack path for OpenClaw. Hermes's agent-written skills reduce reliance on a registry but add a different risk: persistent self-modification that the user did not review.

### Gaps

- I did not open the NVD record for CVE-2026-25253 (the fetch returned only the NVD home page) or the GHSA text; details come from The Hacker News and depthfirst.
- Koi Security's own ClawHavoc publication was not found in two searches; the 341 figure rests on secondary blogs.
- OpenClaw sandbox modes (Docker, per-session options) and "elevated" mode details live on sub-pages I did not read.
- OpenClaw's security policy text (what counts as in scope, for example whether prompt injection alone is a vulnerability) was linked but not included on the advisories page.
- No official consolidated Hermes security-advisory page was found; I searched generally and read the docs security page, not the repository's advisories tab.
- The OpenClaw exec defaults (`security: full`, `ask: off`) are as relayed by a digest of the docs page; confirm against the page before relying on them.

## Do they have any of the six features

### Takeaway

Hermes Agent documents clear equivalents for (1) named scopes (profiles), (5, partly) undo of file changes (opt-in checkpoints and `/rollback`) and (6) one interface over several machines (Desktop multi-connection). OpenClaw documents (1) per-agent scopes, a read-only context inspector for (3) and a one-gateway-many-devices model for (6). For neither did I find a user-editable context view, raw-request inspect-and-resend, run or model comparison, or a decision log that names the rule behind every permission decision.

### Cited Findings

(1) Named scopes bundling directory, tools, permission rules and instructions

- OpenClaw, official: an agent is "the full per-persona scope: workspace files, auth profiles, model registry, and session store." It bundles a workspace directory (with `AGENTS.md`/`SOUL.md`/`USER.md`), a state directory, its own sessions, a per-agent model, a skill allowlist, and "its own sandbox and tool restrictions" via `tools.allow`/`tools.deny`. Exec allowlists are also per agent. — [OpenClaw docs: Multi-Agent](https://docs.openclaw.ai/concepts/multi-agent), [OpenClaw docs: Exec approvals](https://docs.openclaw.ai/tools/exec-approvals)
- OpenClaw caveats, official: the workspace is the default cwd, not a hard sandbox; bindings (channel account to agent) sit outside the agent; some cross-agent controls are global. — [OpenClaw docs: Multi-Agent](https://docs.openclaw.ai/concepts/multi-agent)
- Hermes, official: a profile is "a separate Hermes home directory" with its own `config.yaml`, `.env`, `SOUL.md`, memories, sessions, skills, cron jobs and gateway state; each profile becomes its own command (for example `coder chat`). It is not bound to a project directory: "`HERMES_HOME` is the profile boundary", and the working directory is set separately with `terminal.cwd`. — [Hermes docs: Profiles](https://hermes-agent.nousresearch.com/docs/user-guide/profiles)
- Hermes, official: the docs index also lists a "managed-scope" page, which I did not read. — [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt)

(2) Forking or replaying a session from a past point; comparing runs or models

- OpenClaw, official: the session page mentions conversation branch listing (`sessions.branches.list`) and parent forks. Replay from a past point and run or model comparison: not found on that page. — [OpenClaw docs: Session](https://docs.openclaw.ai/concepts/session)
- Hermes, official: each session records a parent session ID (used for compression-triggered splits); `/branch` is mentioned once as a path that creates a session row, without detail; `/undo` rewinds the conversation only. Comparing models or runs: not found on that page. — [Hermes docs: Sessions](https://hermes-agent.nousresearch.com/docs/user-guide/sessions), [Hermes docs: Checkpoints and rollback](https://hermes-agent.nousresearch.com/docs/user-guide/checkpoints-and-rollback)
- Hermes, official: the docs index lists "mixture-of-agents", "batch-processing" and "trajectory-format" pages, which are research-oriented multi-run features; I did not read them. — [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt)

(3) A user-editable view of the context window

- OpenClaw, official: inspection only. `/context list` shows "what's injected + rough sizes (per file + totals)", `/context detail` adds per-tool-schema and per-skill sizes, `/context map` renders a "WinDirStat-style treemap image", `/status` shows window fill. Removal is by automatic pruning and `/compact`; the page does not describe editing or removing individual items. — [OpenClaw docs: Context](https://docs.openclaw.ai/concepts/context)
- Hermes: not found. I read the sessions, security, profiles and checkpoints pages, which mention `/compress` only. The docs index lists "prompt-assembly" and "context-compression" developer pages that I did not read. — [Hermes docs: Sessions](https://hermes-agent.nousresearch.com/docs/user-guide/sessions), [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt)

(4) Inspecting and re-sending a raw model request

- OpenClaw: not found on the context page, which mentions "request traces" only in passing. I did not read logging or diagnostics pages. — [OpenClaw docs: Context](https://docs.openclaw.ai/concepts/context)
- Hermes: not found. `hermes sessions export` supports JSONL, Markdown, HTML and "trace formats", which is export, not inspect-and-resend. — [Hermes docs: Sessions](https://hermes-agent.nousresearch.com/docs/user-guide/sessions)

(5) Audit trail naming the rule behind each permission decision, with undo of file changes

- OpenClaw, official: allowlist entries record `lastUsedAt`, `lastUsedCommand` and `lastResolvedPath`; denials and completions emit system messages such as `Exec denied (gateway id=...)` correlated by approval ID; standing grants appear in a ledger (`openclaw approvals grants list`). The page does not describe a dedicated audit log or state that every decision records the matching rule. — [OpenClaw docs: Exec approvals](https://docs.openclaw.ai/tools/exec-approvals)
- OpenClaw, official: `openclaw policy` can inspect and test tool policy ahead of time. — [OpenClaw docs: Security](https://docs.openclaw.ai/gateway/security)
- OpenClaw, undo of file changes: not found on the pages read (session, exec approvals, context, multi-agent, security index).
- Hermes, official, undo: checkpoints snapshot before `write_file`, `patch` and destructive terminal commands into a shadow git repository at `~/.hermes/checkpoints/store/`; `/rollback` lists, diffs and restores (whole checkpoint or one file) and also undoes the last conversation turn. Checkpoints are off by default ("opt-in as of v2"), capped at 20 snapshots per project, and unavailable on container backends. — [Hermes docs: Checkpoints and rollback](https://hermes-agent.nousresearch.com/docs/user-guide/checkpoints-and-rollback)
- Hermes, official, audit: no dedicated audit log is described; executed approved commands are recorded in `~/.hermes/state.db`, and `hermes approvals suggest` mines them into allowlist proposals. — [Hermes docs: Security](https://hermes-agent.nousresearch.com/docs/user-guide/security)

(6) One interface attached to agents on several machines

- Hermes, official: yes. Hermes Desktop lets the user "Register every Hermes backend you own": the local runtime, remote gateways over HTTP(S) ("LAN, Tailscale, or the internet"), SSH hosts and Hermes Cloud instances. Every registered gateway stays connected; a sidebar selector switches instantly; the Sessions list can show sessions from all gateways grouped by "Gateway & profile". Connection tokens are stored in plain text in `gateway-connections.json` with 0600 permissions. — [Hermes docs: Multi-connection desktop](https://hermes-agent.nousresearch.com/docs/user-guide/multi-connection-desktop)
- OpenClaw, official: the model is one Gateway with many nodes. Devices on other machines connect as peripherals and expose commands the agent can invoke; channel messages "land on the gateway, not on nodes." Whether one client can attach to several gateways at once is not addressed on the nodes page. — [OpenClaw docs: Nodes](https://docs.openclaw.ai/nodes)
- OpenClaw, third-party: the Control UI can be pointed at a different gateway by URL (the `gatewayUrl` parameter at the centre of CVE-2026-25253; the fix added a confirmation modal). — [The Hacker News 2026-02-02](https://thehackernews.com/2026/02/openclaw-bug-enables-one-click-remote.html)

### Inferences

- Hermes's `command_allowlist` lives in `config.yaml`, and each profile has its own `config.yaml`, so permission rules are probably per profile. The profiles page does not say so explicitly.
- The two products solve "several machines" in opposite ways: OpenClaw keeps one brain and reaches out to devices; Hermes keeps one brain per machine and gives the user one window over all of them. The second is the shape feature (6) describes.
- OpenClaw's `/context map` treemap is the closest thing found in either product to a visual context inspector, and it is read-only.
- Features (3) and (4), an editable context and raw request replay, appear to be unclaimed ground in this category on the evidence read. This is a weak inference: it rests on not finding them in a subset of two very large documentation sets (Hermes alone lists about 280 pages).

### Gaps

- Feature (2), (3), (4) negative results are from a small number of pages per product. Pages not read that could change the answer: OpenClaw logging/diagnostics, session-management deep dive, sandboxing; Hermes prompt-assembly, observer-hooks, mixture-of-agents, batch-processing, managed-scope, web-dashboard.
- I found no third-party write-up evaluating either product against these six features.

## How do users use coding harnesses for non-coding, whole-machine tasks, and where does each category fall short

### Takeaway

Published accounts show coding harnesses used for sysadmin runbooks over SSH, file organisation and personal automation, with a project instruction file acting as memory; the recurring shortfall is that they are session-bound and lack native always-on multi-channel presence. Accounts of always-on agents report the opposite problems: supervision burden, metered token cost, configuration upkeep and security exposure. The evidence is anecdotal on both sides.

### Cited Findings

Coding harnesses used beyond code (third-party practitioner accounts)

- Sysadmin: Martin Alderson (16 November 2025) describes using Claude Code to set up and verify ClickHouse backups and a dead-man's-switch monitor, with one `CLAUDE.md` per task set acting as "project memory" and living runbook, and hosts reached through `~/.ssh/config` aliases including bastion jumps. Note the date: this predates 2026 features. — [engineered.at](https://engineered.at/articles/how-i-use-claude-code-to-manage-sysadmin-tasks)
- File organisation and knowledge work: a setup guide for knowledge workers pitches Claude Code on the basis that it has filesystem access and shell commands regardless of file type; a newsletter reports organising 247 invoices. — [Implicator.ai guide](https://www.implicator.ai/claude-code-your-file-system-the-practical-setup-guide-for-knowledge-workers/), [Claude Code for Non-Coders newsletter](https://buttondown.com/cc4life/archive/247-invoices-organized-in-minutes/) (surfaced by search; not opened)
- Replacement account: Kevin P. Davison (3 April 2026) replaced an OpenClaw setup (Telegram, iMessage, WhatsApp, email, reminders) with Claude Code, mapping channels to a Telegram plugin, skills to markdown skill files, memory to a `MEMORY.md` index plus typed markdown files, and heartbeats to scheduled agents. He estimated OpenClaw's metered API spend at 3 to 4 times a $20/month subscription and wrote "The intermediary layer had become purely overhead." — [quevin.com blog 2026-04-03](https://quevin-com.pages.dev/blog/2026-04-03-claude-code-replaced-openclaw)

Where coding harnesses fall short for this (third-party and official)

- Davison lists what OpenClaw still does better: iMessage and WhatsApp channels, a persistent agent running 24/7 without a terminal session open, and one agent living across several channels at once. He adds of the always-on gap, "This difference matters less than I thought it would." — [quevin.com blog 2026-04-03](https://quevin-com.pages.dev/blog/2026-04-03-claude-code-replaced-openclaw)
- Official limitation: with Remote Control "your computer has to stay on and the `claude` process has to keep running"; closing the terminal takes the session offline; on a remote machine the docs advise running inside `tmux` or `screen`. — [Claude Code docs: Remote Control](https://code.claude.com/docs/en/remote-control)
- Official limitation: desktop scheduled tasks run only while the app is running and the computer is awake; a run is skipped if the computer sleeps through it. — [Claude Code docs: Desktop scheduled tasks](https://code.claude.com/docs/en/desktop-scheduled-tasks)
- Official limitation: channel events only arrive while the session is open, so always-on use means running Claude in a background process or persistent terminal. — [Claude Code docs: Channels](https://code.claude.com/docs/en/channels)
- Third-party: one playbook notes that non-coding use needs configuration to stop the harness behaving like a coding assistant. — [claudecodehq.com playbook](https://claudecodehq.com/playbooks/claude-anything-personalities) (surfaced by search; not opened)
- Third-party: Unite.AI (February 2026) describes Claude Code's scope as narrow (local files, MCP servers, custom tools) and describes no distinct memory system for it, against OpenClaw's broad reach. — [Unite.AI 2026-02-26](https://www.unite.ai/openclaw-vs-claude-code-remote-control-agents)

Where always-on agents fall short (third-party)

- Supervision and reliability: one retrospective says users found themselves supervising agents more than delegating, citing stuck confirmation loops and context collapse. — [glukhov.org: OpenClaw rise and fall](https://glukhov.org/ai-systems/openclaw/openclaw-rise-and-fall-timeline/) (surfaced by search; not opened; the title's "collapse" framing is contradicted by the repository's November 2026 activity figures at [GitHub](https://github.com/openclaw/openclaw))
- Cost: per-token billing turns retries and replans into cost spikes; one developer post is titled around the token bill arriving after building memory and gateway patches. — [dev.to post](https://dev.to/_95a3e57463e6442feacd0/i-killed-my-openclaw-built-the-memory-the-gateway-the-patches-then-the-token-bill-arrived-2585) (surfaced by search; not opened)
- Upkeep: Davison cites a BlueBubbles tunnel URL that changed on restart and twenty minutes fighting configuration. — [quevin.com blog 2026-04-03](https://quevin-com.pages.dev/blog/2026-04-03-claude-code-replaced-openclaw)
- Security and vetting: Unite.AI cites the lack of vetting in the community skill ecosystem, inconsistent quality and no support tier. — [Unite.AI 2026-02-26](https://www.unite.ai/openclaw-vs-claude-code-remote-control-agents)
- Unintended actions: Decrypt's test routine drafted emails and placed bets on hallucinated data; The Register recounts an agent manipulating a gym waiting list. — [Decrypt 2026-04-14](https://decrypt.co/364211/what-is-hermes-open-source-ai-agent-openclaw-competitor), [The Register 2026-08-31](https://www.theregister.com/ai-and-ml/2026/08/31/openclaw-20-pours-glitter-on-slow-burning-security-dumpster-fire/5293492)
- Counterpoint: some users report running OpenClaw all day for email triage, calendar preparation, morning briefs, monitoring and small bug fixes. — [dev.to: OpenClaw vs Claude Code, a month of real work](https://dev.to/jim_l_efc70c3a738e9f4baa7/openclaw-vs-claude-code-i-tried-both-for-a-month-of-real-work-19go) (surfaced by search; per-page attribution not verified)

### Inferences

- The practitioner pattern for whole-machine work in a coding harness is: one directory per "operation", an instruction file that doubles as runbook and memory, and SSH aliases as the reach mechanism. The harness's project-directory assumption is repurposed, not removed.
- The stated coding-harness gaps are about lifetime and channels, not capability. The stated always-on gaps are about trust, cost and oversight. A harness that stays session-bound but is strong on oversight would be addressing the always-on category's weak side.
- Subscription pricing versus metered API billing is a practical driver of the switch in the accounts read, independent of architecture.

### Gaps

- No systematic study, survey or failure-rate data was found; all accounts are individual blogs, newsletters or Reddit snapshots. I searched for non-coding use of coding harnesses and for long-term OpenClaw reviews.
- No published account was found that specifically critiques a coding harness's permission prompts or working-directory scoping for sysadmin use; the Alderson article digest did not mention them.
- I found no equivalent "months later" practitioner accounts for Hermes Agent.
- Several items above are from search-result summaries of pages I did not open; they are marked.

## What distinguishes the two categories, are they converging, and which products sit in between

### Takeaway

The durable differences are process lifetime (daemon versus session), event source (inbound messages and timers versus a user at a terminal), default scope (whole account and accounts-of-accounts versus a project directory) and trust posture (pre-authorised standing access versus per-action prompts). The categories are visibly converging from both directions in 2026, and Hermes Agent, Claude Code's remote and scheduled features, the Codex desktop app and Claude Cowork all sit in the overlap.

### Cited Findings

Distinguishing dimensions

- Lifetime, always-on side: OpenClaw installs a Gateway daemon; sessions have no automatic reset by default; cron jobs and webhooks start runs without a user present. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw), [OpenClaw docs: Session](https://docs.openclaw.ai/concepts/session)
- Lifetime, harness side: a Claude Code session is a local process that must keep running to be reachable. — [Claude Code docs: Remote Control](https://code.claude.com/docs/en/remote-control)
- Interface: OpenClaw's primary interface is messaging apps (eight named plus "20+ more"); Claude Code's is the terminal or IDE, with web and mobile as "a window into that local session". — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw), [Claude Code docs: Remote Control](https://code.claude.com/docs/en/remote-control)
- Scope: OpenClaw tools run on the host for the main session unless sandboxing is configured, and nodes extend reach to cameras, notifications, location and screens on other devices. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw), [OpenClaw docs: Nodes](https://docs.openclaw.ai/nodes)
- Trust and approval: OpenClaw's documented host-exec default is `security: full`, `ask: off`; the first gate is who may message the agent (pairing and allowlists). Hermes defaults to LLM-assisted `smart` approval of pattern-matched dangerous commands. — [OpenClaw docs: Exec approvals](https://docs.openclaw.ai/tools/exec-approvals), [Hermes docs: Security](https://hermes-agent.nousresearch.com/docs/user-guide/security)
- Threat model: OpenClaw's README tells users to treat inbound messages as untrusted input, a concern that arises because strangers and third-party content can reach the agent through channels. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Memory: both always-on agents ship persistent cross-session memory as a core feature (`MEMORY.md` and `memory/*.md`; `MEMORY.md`, `USER.md` and FTS5 session search), plus a persona file (`SOUL.md`). — [OpenClaw docs: Session](https://docs.openclaw.ai/concepts/session), [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt)
- Third-party summary of the split: OpenClaw for "broad personal and desktop automation", Claude Code for deep software work; one Japanese-language analysis frames Codex as a desktop-centred workspace, OpenClaw as a self-hosted personal agent gateway and Claude Code as a development task runner. — [Unite.AI 2026-02-26](https://www.unite.ai/openclaw-vs-claude-code-remote-control-agents), [funnel-ai.jp](https://funnel-ai.jp/media/codex-for-almost-everything-openclaw-claude-code/) (the second surfaced by search; not opened)

Convergence: coding harnesses moving toward always-on and whole-machine

- Claude Code, official: the docs list six ways to work away from the terminal: Dispatch (message a task from the mobile app to Desktop), Remote Control, Channels ("Push events from a chat app like Telegram or Discord, or your own server"), Slack, self-hosted environments and scheduled tasks (CLI, Desktop or cloud). — [Claude Code docs: Remote Control](https://code.claude.com/docs/en/remote-control)
- Claude Code, official: cloud scheduled tasks (formerly "routines") run on a schedule, on API calls or on GitHub events without the user's machine. — [Claude Code docs: Routines](https://code.claude.com/docs/en/routines)
- Claude Code, official: computer use can open apps, click, type and see the screen; it is off by default in Desktop and the CLI version is macOS-only. — [Claude Code docs: Overview](https://code.claude.com/docs/en/overview), [Claude Code docs: Desktop](https://code.claude.com/docs/en/desktop)
- Claude Code, official: `claude remote-control` server mode serves up to 32 concurrent sessions by default; session names default to a hostname prefix; sessions can be forked from an earlier message at claude.ai/code (requires v2.1.277 or later); cross-session messaging carries messages between the user's sessions on different machines. — [Claude Code docs: Remote Control](https://code.claude.com/docs/en/remote-control)
- Claude Code, third-party: Remote Control was released 25 February 2026, initially for Max subscribers. — [Unite.AI 2026-02-26](https://www.unite.ai/openclaw-vs-claude-code-remote-control-agents)
- Codex, third-party press on an OpenAI announcement of 16 April 2026 ("Codex for (almost) everything"): the desktop app gained background computer use on macOS, a built-in browser, and automations that can schedule follow-ups over days or weeks, including a heartbeat feature that coverage calls OpenClaw-inspired. — [MacStories](https://www.macstories.net/news/openai-unveils-codex-superapp-update-with-computer-use-automations-built-in-browser-and-more/), [Decrypt](https://decrypt.co/364670/codex-computer-use-browser-image-gen-openai-super-app), [OpenAI announcement](https://openai.com/index/codex-for-almost-everything/) (the OpenAI page was surfaced by search, not opened)

Convergence: always-on agents moving toward harness features

- OpenClaw, official: coding harnesses (Claude, Codex) are pluggable back ends under the Gateway. — [openclaw/openclaw on GitHub](https://github.com/openclaw/openclaw)
- Hermes, official: self-described "terminal-native autonomous coding and task agent"; has an ACP adapter for editors, git-worktree and LSP pages, a "codex-app-server-runtime" page, and file checkpoints with `/rollback`. — [Hermes Agent docs index](https://hermes-agent.nousresearch.com/docs/llms.txt), [Hermes docs: Checkpoints and rollback](https://hermes-agent.nousresearch.com/docs/user-guide/checkpoints-and-rollback)
- OpenClaw 2.0's interface was redesigned to resemble mainstream chat products with a conversation sidebar. — [The Register 2026-08-31](https://www.theregister.com/ai-and-ml/2026/08/31/openclaw-20-pours-glitter-on-slow-burning-security-dumpster-fire/5293492)

Products in between

- Claude Cowork: a desktop tool for non-developers released by Anthropic in January 2026. — [Unite.AI 2026-02-26](https://www.unite.ai/openclaw-vs-claude-code-remote-control-agents)
- Microsoft "ClawPilot", an OpenClaw-based desktop environment in internal testing (May 2026), and Google "Remy" (May 2026). — [GeekWire 2026-05-04](https://www.geekwire.com/2026/microsofts-openclaw-team-takes-on-the-personal-assistant-challenge/), [Business Insider 2026-05](https://www.businessinsider.com/google-ai-agent-openclaw-remy-gemini-assistant-2026-5) (both as cited by [Wikipedia](https://en.wikipedia.org/wiki/OpenClaw); not opened)
- Third-party view on convergence: Unite.AI argues both lines reflect a shift from short device-bound sessions to persistent, stateful, cross-device agents, while still diverging in scope, security and ecosystem ownership. — [Unite.AI 2026-02-26](https://www.unite.ai/openclaw-vs-claude-code-remote-control-agents)

### Inferences

- After 2026's feature exchange, capability lists no longer separate the categories: both sides have shell, files, browser, GUI control, scheduling, chat-app input and phone access. What remains distinct is the default: who starts a run (an event or a person), what is in scope before any configuration (the account or a directory), and whether action is pre-authorised or prompted.
- The always-on side's security incidents cluster on three surfaces that a session-bound terminal harness mostly lacks: a network-reachable control plane, a public skill registry, and untrusted inbound messages. A coding harness that adds remote control, plugin marketplaces and channels acquires the same three surfaces.
- Claude Code's remote architecture (outbound-only polling through the vendor's API, per the Remote Control page) and OpenClaw's (a self-hosted gateway the user may expose) are different answers to the same reachability problem, with the trade being vendor dependence versus exposure risk.
- Hermes Agent is the clearest in-between product on the open-source side: session-style TUI, harness-style checkpoints and worktrees, plus gateway, cron and memory.

### Gaps

- OpenAI Codex CLI's own documentation was not read; Codex claims rest on press coverage of the April 2026 announcement and may be out of date by November 2026.
- I did not check other harnesses (for example Cursor, Gemini CLI, OpenCode, Goose) for always-on features.
- No source was found that states a formal convergence thesis with data; the convergence claim is press interpretation plus the feature evidence above.
- The Unite.AI comparison dates from February 2026 and predates Claude Code channels, computer use and OpenClaw 2.0; its "narrow scope" and "no memory system" characterisations of Claude Code are likely stale.
- Claude Cowork's current feature set was not researched; only its existence and launch month are cited.
