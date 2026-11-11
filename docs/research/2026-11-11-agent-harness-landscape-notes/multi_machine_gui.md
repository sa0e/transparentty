# UI/agent separation and "one cockpit, several machines" in AI coding-agent products (state as of 2026-11-11)

Reading notes for the report writer:

- "Fetched" means the page itself was read in this pass. "Search summary" means the claim comes from a search-result digest of that URL and was not read in full; treat those as lower confidence.
- Third-party sources are marked "(third-party)".
- OpenAI's Codex docs at developers.openai.com now 308-redirect to learn.chatgpt.com; the learn.chatgpt.com URLs are the ones actually read.

## Q1. For each product: is the UI a separate process from the agent, over what protocol, and is that protocol documented and open to third-party clients?

### Takeaway

By late 2026 nearly every product runs the agent as a process separate from its UI, but they split into three protocol camps: vendor-specific but documented protocols (Codex app-server JSON-RPC, OpenCode HTTP/OpenAPI, VS Code's Agent Host Protocol), the shared Agent Client Protocol (ACP: Zed, Goose, Gemini CLI, Copilot CLI, Devin Desktop, many others), and undocumented vendor relays (Claude Code Remote Control, Copilot remote control, Cursor, Amp, Warp). The most open "server with many clients" designs are OpenCode (OpenAPI 3.1), Codex app-server (schema generation from the CLI) and VS Code's Agent Host Protocol (published spec); ACP is open but still officially stdio-first, with remote transports only in draft.

### Cited Findings

#### Claude Code (CLI, desktop app, web)

- The Desktop app "runs the same underlying engine with a graphical interface"; in a local session the Code tab "runs its own copy of Claude Code" which the app downloads and updates separately from the terminal `claude` binary. So UI and agent are separate processes. — [Claude Code Desktop docs (fetched)](https://code.claude.com/docs/en/desktop.md)
- In SSH sessions "Claude Code runs as a process on the remote machine, under a background helper that Desktop installs there" (helpers under `~/.claude/remote/`). — [Claude Code Desktop docs (fetched)](https://code.claude.com/docs/en/desktop.md)
- Remote Control: the web/mobile UI is "a window into that local session"; the session can be started from the CLI, the Desktop app or the VS Code extension. The wire protocol between client and local session is not published as a third-party client protocol; it is described only as registration with the Anthropic API plus polling and a streaming connection. — [Remote Control docs (fetched)](https://code.claude.com/docs/en/remote-control.md)
- `claude remote-control` is an explicit "server mode": the process waits for remote connections, can create sessions on demand (`--spawn same-dir|worktree|session`), default capacity 32 concurrent sessions. — [Remote Control docs (fetched)](https://code.claude.com/docs/en/remote-control.md)
- The docs mention "the VS Code extension or another app built on the Agent SDK" as session hosts, and list `--print` / Agent SDK as the scripting surface (not available in Desktop). — [Remote Control docs (fetched)](https://code.claude.com/docs/en/remote-control.md); [Desktop docs (fetched)](https://code.claude.com/docs/en/desktop.md)
- Cloud sessions (Claude Code on the web) run on "Anthropic-managed infrastructure by default" and use the same claude.ai/code interface as Remote Control. — [Remote Control docs (fetched)](https://code.claude.com/docs/en/remote-control.md)

#### OpenAI Codex (CLI, app, cloud)

- "Codex app-server is the interface Codex uses to power rich clients (for example, the Codex VS Code extension)"; bidirectional JSON-RPC 2.0 (the `"jsonrpc":"2.0"` header omitted on the wire); implementation is open source in openai/codex. — [Codex app-server docs (fetched)](https://learn.chatgpt.com/docs/app-server)
- Transports: stdio (default, JSONL), WebSocket (`--listen ws://IP:PORT`), Unix socket, or off. "WebSocket transport is experimental and unsupported." The CLI can attach to a remote app-server with `codex --remote`. — [Codex app-server docs (fetched)](https://learn.chatgpt.com/docs/app-server)
- Open to third parties: described as the way to build "a deep integration inside your own product"; schemas can be generated with `codex app-server generate-ts` / `generate-json-schema` (each output matches the Codex version that generated it); enterprise integrators are asked to contact OpenAI to be added to a known-clients list. — [Codex app-server docs (fetched)](https://learn.chatgpt.com/docs/app-server)
- "Remote connections use SSH to start and manage the remote Codex app server." — [Codex remote connections docs (fetched)](https://learn.chatgpt.com/docs/remote-connections.md)

#### GitHub Copilot (CLI, VS Code agent mode, cloud agent, Copilot app)

- VS Code: the Agent Host is "a dedicated process that runs agent harnesses and manages their sessions"; it owns sessions independently of the windows that display them. Adapters for Copilot, Claude and Codex run inside it. — [VS Code Agent Host architecture docs (fetched)](https://code.visualstudio.com/docs/agents/concepts/agent-host)
- The Agent Host Protocol (AHP) is "an open, agent-agnostic protocol between a host and its clients": JSON-RPC, clients subscribe to URI-addressed channels, get a snapshot then ordered actions, and can resync after a dropped connection. Local transport is a message port; "AHP JSON-RPC over WebSocket for remote connections". Spec at microsoft.github.io/agent-host-protocol. — [VS Code Agent Host architecture docs (fetched)](https://code.visualstudio.com/docs/agents/concepts/agent-host)
- Timeline: dedicated Agent Host introduced in VS Code 1.129 (July 2026); formal architecture blog post 26 Aug 2026; client libraries reported for Rust, TypeScript, Kotlin, Go, Swift. — [VS Code blog (search summary)](https://code.visualstudio.com/blogs/2026/08/26/agent-host-architecture); [Visual Studio Magazine (third-party, search summary)](https://visualstudiomagazine.com/articles/2026/07/23/vs-code-1-130-expands-agent-host-and-review-tools.aspx)
- "The Copilot harness, built on the Microsoft Copilot SDK, is now the default for new sessions" in the editor and Agents window (Oct 2026); the older Local harness runs in the extension host and is deprecated, removal planned February 2027. — [GitHub changelog 2026-10-28 (fetched)](https://github.blog/changelog/2026-10-28-github-copilot-in-vs-code-universe-releases); [VS Code Agents window docs (fetched)](https://code.visualstudio.com/docs/agents/agents-window)
- Copilot CLI has an ACP server mode (`--acp`), public preview since 28 Jan 2026; transports stdio or TCP (`--port`), NDJSON; TCP listens on 127.0.0.1 by default and each socket connection becomes its own agent connection. — [GitHub Docs ACP server reference (search summary)](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server); [GitHub changelog 2026-01-28 (search summary)](https://github.blog/changelog/2026-01-28-acp-support-in-copilot-cli-is-now-in-public-preview/)
- A "GitHub Copilot app" exists as a named client alongside VS Code, GitHub Mobile, github.com and Copilot CLI. — [GitHub changelog 2026-10-28 (fetched)](https://github.blog/changelog/2026-10-28-github-copilot-in-vs-code-universe-releases)

#### Cursor

- The Agents Window is "a unified workspace to build with agents across repos and environments", GA with Cursor 3 on 2 April 2026; it can run alongside the editor window. — [Cursor Agents Window docs (fetched)](https://cursor.com/docs/agent/agents-window)
- For self-hosted "My Machines" workers: "The agent loop runs in Cursor's cloud," while "terminal commands, file edits, browser actions, and other tool calls execute on your machine." Worker is started with `agent worker start`. — [Cursor My Machines docs (fetched)](https://cursor.com/docs/cloud-agent/my-machines)
- Zed's external-agent list includes "Cursor" as an ACP agent, so Cursor's agent is reachable over ACP from a third-party client. — [Zed external agents docs (fetched)](https://zed.dev/docs/ai/external-agents)

#### Windsurf (now Devin Desktop)

- "Devin Desktop is the new name for Windsurf" (effective 2 June 2026); same IDE, VS Code-derived user-data layout. — [Devin Desktop FAQ (fetched)](https://docs.devin.ai/desktop/devin-desktop-faq.md)
- Over SSH or dev containers "the desktop application downloads the Remote Extension Host (REH) and CLI binaries to the remote machine" (the VS Code remote model). — [Devin Desktop FAQ (fetched)](https://docs.devin.ai/desktop/devin-desktop-faq.md)
- The FAQ recommends "switching to Devin over ACP" for JetBrains and lists `api.devin.ai` as needed for "the ACP live WebSocket". — [Devin Desktop FAQ (fetched)](https://docs.devin.ai/desktop/devin-desktop-faq.md)
- Cascade (the original Windsurf agent) retired 1 July 2026, leaving Devin Local as the on-machine harness; ACP lets third-party agents (Codex, Claude Agent) be added. — [dev.to write-up (third-party, search summary)](https://dev.to/creeta/windsurf-is-devin-desktop-now-cascade-has-27-days-left-34kj)

#### Cline

- Cline Core is a standalone Node process with a gRPC API; the UI is a gRPC client, and Core calls back into a "Host Provider Layer" for editor-specific services. The team called the gRPC API open and said full documentation was "coming soon". Source is from October 2025: flag as older material. — [Cline blog (search summary, Oct 2025)](https://cline.bot/blog/cline-cli-my-undying-love-of-cline-core)
- Later third-party descriptions mention a hub daemon with clients attaching over WebSocket and a remote host for cloud sessions; not confirmed from official Cline docs. — [pyshine.com (third-party, search summary)](https://pyshine.com/cline/)

#### Roo Code

- Roo Code (VS Code extension, Roo Cloud, Roo Router) shut down on 15 May 2026; the team moved to Roomote, a Slack-first cloud agent. It is no longer a shipping product to compare against. — [The New Stack (third-party, search summary)](https://thenewstack.io/roo-code-cloud-ides-ai-coding/?p=22820574)

#### OpenCode

- "When you run `opencode` it starts a TUI and a server. Where the TUI is the client that talks to the server." `opencode serve` "runs a headless HTTP server that exposes an OpenAPI endpoint that an opencode client can use." — [OpenCode server docs (fetched)](https://opencode.ai/docs/server/)
- "The server publishes an OpenAPI 3.1 spec" at `/doc`, used to generate the SDK; IDE plugins drive the TUI through `/tui` endpoints. — [OpenCode server docs (fetched)](https://opencode.ai/docs/server/)
- `opencode attach http://host:4096` attaches a TUI to an already running server started by `serve` or `web`. — [Mintlify mirror of OpenCode docs (third-party mirror, search summary)](https://www.mintlify.com/anomalyco/opencode/cli/attach)
- OpenCode is also listed as an ACP external agent in Zed. — [Zed external agents docs (fetched)](https://zed.dev/docs/ai/external-agents)

#### Goose

- Old design: desktop app spawned `goosed`, "a custom REST + SSE server", while the CLI ran the agent in-process. New design: "ACP gives us one protocol and one goose server for every client — terminal, desktop, IDE plugins". Phase 3 (Tauri client on ACP replacing Electron) was "in progress" and Phase 4 (remove `goosed`) "planned" as of April 2026. — [goose blog 2026-04-08 (search summary)](https://goose-docs.ai/blog/2026/04/08/goose-acp-and-new-tui)
- Current remote-server guide uses `goose serve` with an `/acp` endpoint (HTTP+SSE or WebSocket upgrade) and a `/status` endpoint. — [goose remote server guide (fetched)](https://goose-docs.ai/docs/guides/remote-goose-server)
- "`goose acp` starts goose as an ACP server over stdio, letting editors like JetBrains and Zed connect to it directly"; goose can also act as an ACP client to other agents. — [goose architecture docs (fetched)](https://goose-docs.ai/docs/goose-architecture/)

#### Gemini CLI

- ACP mode (`--acp`) is JSON-RPC over stdio for IDE and tool integrations; implementation lives in `packages/cli/src/acp/`. — [Gemini CLI ACP mode docs (search summary)](https://geminicli.com/docs/cli/acp-mode/)
- Separately, Gemini CLI can call remote subagents over the Agent-to-Agent (A2A) protocol (experimental); that is agent-to-agent, not UI-to-agent. — [Gemini CLI remote subagents docs (search summary)](https://geminicli.com/docs/core/remote-agents/)

#### Amp

- "The same thread opens in the web app, the CLI, and the Amp apps for macOS, Windows, Linux, iOS, and Android." "Where the agent runs is separate from where you look at it: a thread can run in an orb, on a runner, or in a local CLI session." — [Amp threads docs (fetched)](https://ampcode.com/docs/threads)
- The manual lists an SDK, a "Streaming JSON" CLI page and an API reference; the client-server protocol itself is not described on the pages read. — [Amp manual (fetched)](https://ampcode.com/manual)
- Amp spun out of Sourcegraph in late 2025, rebuilt its CLI ("Neo", May 2026) to be remote-controllable, and retired its editor extension. — [third-party overview (search summary)](https://rywalker.com/research/amp-sourcegraph)

#### Zed's agent

- "External Agents run as separate processes that communicate with Zed over ACP." Installed from the ACP Registry; listed agents include Claude, Codex, OpenCode, Copilot, Cursor, Pi, Gemini CLI. `dev: open acp logs` shows the messages. — [Zed external agents docs (fetched)](https://zed.dev/docs/ai/external-agents)
- Zed remote development: local Zed runs the UI and "talks to language models"; a headless Zed server on the remote runs source, language servers, tasks, terminal; "The two communicate over SSH." — [Zed remote development docs (fetched)](https://zed.dev/docs/remote-development)

#### Warp

- Warp's client is open source (github.com/warpdotdev/warp, about 98% Rust) since April 2026; it runs its own agent (Oz) and hosts third-party CLI agents (Claude Code, Codex, Gemini CLI, OpenCode) inside terminal sessions. — [Warp blog (search summary)](https://www.warp.dev/blog/warp-is-now-open-source); [Warp GitHub org (search summary)](https://github.com/warpdotdev)
- Cloud agent runs are viewed through "the shared session for that run" (Warp session sharing), not via SSH. — [Warp managing cloud agents docs (fetched)](https://docs.warp.dev/agent-platform/cloud-agents/managing-cloud-agents/)

#### Agent Client Protocol (ACP) itself

- ACP homepage states that full support for remote agents is a work in progress. — [agentclientprotocol.com (search summary)](https://agentclientprotocol.com/)
- A Transports Working Group was announced 22 April 2026 "to stabilize new transport formats"; a Draft RFD covers "both via WebSockets and HTTP"; leads from the core maintainers (JetBrains), Block/Goose and Zed. — [ACP announcement (fetched)](https://agentclientprotocol.com/announcements/transports-working-group.md)
- The draft RFD requires clients supporting remote ACP over HTTP to support both Streamable HTTP and WebSocket. The Rust SDK changelog lists HTTP/WebSocket transport support in 2.0.0 (dated 2026-07-23). — [ACP RFD (search summary)](https://agentclientprotocol.com/rfds/streamable-http-websocket-transport); [Rust SDK changelog (search summary)](https://docs.rs/crate/agent-client-protocol/2.0.0/source/CHANGELOG.md)

### Inferences

- The industry has converged on "agent as a headless, long-lived host; UIs as replaceable clients". The newest example (VS Code Agent Host, July to October 2026) explicitly decouples session lifetime from window lifetime, as OpenCode and Codex app-server did earlier.
- ACP is the lingua franca for "editor embeds an agent as a child process", but it is not yet the standard answer for "one GUI attaches to agents on other machines": its remote transports were still draft/SDK-level in the material found. Products that do remote today use SSH to carry a stdio or local-socket protocol, or their own WebSocket/HTTP protocol.
- Three protocols are realistic study material for a hand-built harness that wants a GUI client: Codex app-server (JSON-RPC, generated schemas), OpenCode (HTTP + OpenAPI + event stream), and AHP (snapshot plus ordered actions plus resync, which is designed for reconnecting clients).

### Gaps

- No published wire-protocol specification was found for Claude Code Remote Control, Copilot CLI remote control, Cursor's worker protocol, Amp's thread sync or Warp session sharing. Not found in the vendor docs read; this is not proof none exists.
- Cline's current (2026) official architecture docs were not found; the gRPC description is from October 2025 and the "hub daemon" description is third-party only.
- Whether AHP is declared stable or still draft was not confirmed from the spec site itself.
- Windsurf/Devin Desktop internal UI-to-agent protocol (the language-server process) was not researched from primary sources in this pass.

## Q2. Which products can show sessions from more than one machine in one window, and how (SSH, relay, cloud)? Peer-to-peer or through the vendor's cloud? Verdict on "one cockpit, several machines".

### Takeaway

VERDICT: EXISTS, in two shipping forms. (a) SSH-based, direct between the user's machines: Claude Code Desktop (SSH environments next to local sessions in one sidebar), OpenAI Codex app (SSH hosts under Settings > Connections), Cursor Agents Window (remote SSH), VS Code Agents window (remote Agent Hosts over SSH or dev tunnels), Zed (remote folders in the Threads Sidebar). (b) Vendor-relay or vendor-cloud based: Claude Code Remote Control, Codex "Control other devices", Copilot CLI remote control, Cursor My Machines, Amp runners, Warp. What is PARTIAL is the specific variant "a desktop GUI attaches over an open, documented network protocol directly to agent servers on several of the user's own machines and shows them side by side": the closest are VS Code's Agent Host (open AHP over WebSocket with a connection token), OpenCode (`serve` plus `attach`), Codex app-server over WebSocket (officially experimental) and the open-source Paseo (one daemon per machine); for each of these, simultaneous multi-host display in one window was not explicitly confirmed in the docs read.

### Cited Findings

#### SSH-based (direct, no vendor relay for the session traffic)

- Claude Code Desktop: session environments are Local, Cloud, SSH ("runs on a remote machine you connect to over SSH, such as your own servers, cloud VMs, or dev containers") and WSL. Desktop "installs Claude Code on the remote machine automatically the first time you connect". Requirements: x86_64 or arm64, SSH server with SFTP, about 1 GB in home. — [Claude Code Desktop docs (fetched)](https://code.claude.com/docs/en/desktop.md)
- Claude Code Desktop: "The sidebar lists your sessions and lets you run several in parallel"; a session's details panel "shows the host that it runs on"; "Find the machine's sessions in the sidebar." Sessions the app runs itself are "local, SSH, and WSL sessions in the Code tab". Sessions can be opened in split view or their own window. — [Claude Code Desktop docs (fetched)](https://code.claude.com/docs/en/desktop.md)
- Claude Code Desktop limits on SSH sessions: file pane is view-only in cloud, SSH and WSL sessions; "You can't move a session that runs over SSH or in WSL" to the cloud; the Linux desktop app is labelled beta. — [Claude Code Desktop docs (fetched)](https://code.claude.com/docs/en/desktop.md)
- Codex app: add SSH host aliases from `~/.ssh/config`, install and sign in to Codex on the remote host, add the host under Settings > Connections, choose a remote project folder. "Remote connections use SSH to start and manage the remote Codex app server." Users can "Switch between connected hosts and chats". — [Codex remote connections docs (fetched)](https://learn.chatgpt.com/docs/remote-connections.md)
- Codex CLI manual route: `codex app-server --listen ws://127.0.0.1:4500` on the remote, `ssh -L 4500:127.0.0.1:4500`, then `codex --remote ws://127.0.0.1:4500` locally. Native remote SSH in the app reported as alpha in app v26.415 (April 2026). — [third-party Codex blog (search summary)](https://codex.danielvaughan.com/2026/04/21/codex-cli-remote-connections-ssh-websocket-secure-tunnels/)
- Cursor: the Agents Window lists local, worktrees, cloud and remote SSH as environments and offers "work with agents across all your projects from one place". — [Cursor Agents Window docs (fetched)](https://cursor.com/docs/agent/agents-window)
- Cursor: a forum report says that when one SSH session dropped, recovery required reloading the window, which also disconnected the other healthy remotes and their running agents; staff said per-workspace reconnect was being worked on. This confirms several SSH remotes in one Agents Window, with a reliability caveat. — [Cursor forum thread (third-party/user report, search summary)](https://forum.cursor.com/t/durable-agent-runtime-on-remote-ssh-cloud-workstations/159513)
- VS Code: the Agents window "can connect to a host on the same machine or on a connected SSH, Tunnel, or WSL host"; environment picker offers SSH or Dev Tunnels. "The remote machine and its Agent Host must remain running", and the agent can keep running after the client disconnects. — [VS Code Agent Host docs (fetched)](https://code.visualstudio.com/docs/agents/concepts/agent-host); [GitHub changelog 2026-10-28 (fetched)](https://github.blog/changelog/2026-10-28-github-copilot-in-vs-code-universe-releases)
- VS Code: `code agent host` starts a standalone host, by default "a server on localhost protected by a connection token"; `--tunnel` exposes it through a dev tunnel; `code agent host --github-environment` makes the dev machine controllable from GitHub Mobile. — [VS Code Agent Host docs (fetched)](https://code.visualstudio.com/docs/agents/concepts/agent-host); [GitHub changelog 2026-10-28 (fetched)](https://github.blog/changelog/2026-10-28-github-copilot-in-vs-code-universe-releases)
- Zed: "The Threads Sidebar can hold multiple projects at once", with an "Add Remote Folder" button; "AI features work in remote sessions, including the Agent Panel". Zed's own relay mode for remoting was removed in v0.157; it is now direct SSH. — [Zed parallel agents docs (fetched)](https://zed.dev/docs/ai/parallel-agents.html); [Zed remote development docs (fetched)](https://zed.dev/docs/remote-development)
- OpenCode: TUI can attach to a remote `opencode serve`/`opencode web`; a changelog entry mentions fixing "switching between remote servers" in the desktop app (stale project data, sidebar showing wrong projects), implying the desktop app can hold several server connections but shows one at a time. — [OpenCode server docs (fetched)](https://opencode.ai/docs/server/); [OpenCode changelog (search summary)](https://opencode.ai/pl/changelog)
- Goose: Desktop has a single "Use external server" setting (URL, secret key, optional certificate fingerprint); "goose Desktop will route all backend requests to the remote `goose serve` process." One server at a time. — [goose remote server guide (fetched)](https://goose-docs.ai/docs/guides/remote-goose-server)

#### Vendor relay (agent on the user's machine, traffic through the vendor)

- Claude Code Remote Control: "Your local Claude Code session makes outbound HTTPS requests only and never opens inbound ports"; "All traffic travels through the Anthropic API over TLS"; while connected, "the session transcript ... is stored on Anthropic servers". Clients: claude.ai/code and the Claude iOS/Android apps; sessions appear "in the Claude apps on devices signed in to your claude.ai account". — [Remote Control docs (fetched)](https://code.claude.com/docs/en/remote-control.md); [Desktop docs (fetched)](https://code.claude.com/docs/en/desktop.md)
- Claude Code: auto-generated session names include the hostname (`myhost-graceful-unicorn`), and "the same connection carries messages between your own sessions on different machines" (cross-session messaging). Trusted Devices names "claude.ai, the Claude mobile apps, or Claude Desktop" as places to view or steer Remote Control sessions. — [Remote Control docs (fetched)](https://code.claude.com/docs/en/remote-control.md)
- Codex: ChatGPT mobile connects to a desktop host after QR pairing; desktop-to-desktop exists under Settings > Connections > "Control other devices"; "A device can allow remote access and control another device at the same time." "A secure relay layer keeps trusted machines reachable across your authorized ChatGPT devices." Hosts are only the desktop app on macOS and Windows; "Pair every phone or supported desktop app device with every host you want it to control." — [Codex remote connections docs (fetched)](https://learn.chatgpt.com/docs/remote-connections.md)
- Copilot CLI remote control (`copilot --remote`, `/remote on`): public preview 13 April 2026, GA 18 May 2026 on github.com and GitHub Mobile, extended to VS Code and JetBrains. Session events "are sent from your local machine to GitHub"; "Remote commands are polled by Copilot CLI from GitHub and injected into your local session." "The CLI continues to run locally." — [GitHub Docs about remote control (fetched)](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/about-remote-control); [GitHub changelog 2026-05-18 (search summary)](https://github.blog/changelog/2026-05-18-remote-control-for-copilot-cli-sessions-now-generally-available-on-mobile-web-and-vs-code/)
- Cursor My Machines: worker opens an outbound connection; "No inbound ports or firewall changes are required"; agent loop in Cursor's cloud, tool calls on the user's machine; several machines distinguished by `--name` and selected in the "where the agent runs" menu at cursor.com/agents. — [Cursor My Machines docs (fetched)](https://cursor.com/docs/cloud-agent/my-machines)
- Cursor: a later changelog reportedly added a "Run on" picker with Cloud, This Computer, or Remote Machines (own machines, team pools, remote workspaces in one searchable menu). Not confirmed on the changelog page that was fetched (3.7, 17 June 2026, which covers cloud setup and local/cloud handoff only). — [third-party summary (search summary)](https://www.spotdev.co.uk/blog/cursor-agents-window-cli-cloud-agents); [Cursor changelog 3.7 (fetched)](https://cursor.com/changelog/cloud-in-agents-window)
- Amp: threads are server-side; "A thread you started in the CLI stays open on the web too" and can be messaged from ampcode.com; runners let threads be started from ampcode.com on any machine running `amp`; for orb or runner threads "the Changes, Portals, Files, and Terminal panes open into that machine". Lists are organized by project/status/author, not by machine. — [Amp threads docs (fetched)](https://ampcode.com/docs/threads); [Amp runners docs (search summary)](https://ampcode.com/docs/cli/runners)
- Warp: the Agent Management Panel shows local interactive agents and cloud agent runs together; same view in the Oz web app; cloud runs open as shared sessions. Nothing found about the user's other machines appearing there. — [Warp managing cloud agents docs (fetched)](https://docs.warp.dev/agent-platform/cloud-agents/managing-cloud-agents/)

#### Cloud agents shown next to local ones, and hand-off

- Claude Code: a local Desktop session can be continued "as a cloud session, with your conversation carried over as a summary"; `/teleport` pulls a cloud session into the terminal; `/desktop` or `claude --desktop --resume <id>` moves a CLI session into Desktop on the same computer. — [Desktop docs (fetched)](https://code.claude.com/docs/en/desktop.md); [Remote Control docs (fetched)](https://code.claude.com/docs/en/remote-control.md)
- Codex: chat hand-off between hosts "requires a matching saved project for the same Git repository on the destination host". — [Codex remote connections docs (fetched)](https://learn.chatgpt.com/docs/remote-connections.md)
- Cursor 3.7: "Move agent sessions more reliably between your local computer and the cloud." — [Cursor changelog 3.7 (fetched)](https://cursor.com/changelog/cloud-in-agents-window)
- Copilot: cloud sessions can be found and continued "in VS Code, the GitHub Copilot app, GitHub Mobile, github.com, or Copilot CLI"; the Agent Sessions view unified local, background and cloud sessions from late 2025. — [GitHub changelog 2026-10-28 (fetched)](https://github.blog/changelog/2026-10-28-github-copilot-in-vs-code-universe-releases); [VS Code blog 2026-02-05 (search summary)](https://code.visualstudio.com/blogs/2026/02/05/multi-agent-development)
- Devin Desktop (Windsurf): Agent Command Center (Windsurf 2.0, April 2026) groups local sessions and cloud Devin sessions by status in a Kanban-style view; it is the default view since the June 2026 rename. — [Devin Desktop FAQ (fetched)](https://docs.devin.ai/desktop/devin-desktop-faq.md); [testingcatalog (third-party, search summary)](https://testingcatalog.com/windsurf-2-0-adds-devin-and-agent-command-center/)

#### Open-source multi-agent / multi-session front ends

- Paseo (Apache-2.0): "runs an independent daemon on your laptop, workstation, VM, home lab, or cloud machine"; clients on desktop, mobile, web, CLI (`paseo run --host devbox:6767`); drives Claude Code, Codex, OpenCode and any ACP agent; connects directly (LAN, Tailscale, VPN) or via an optional relay that is "end-to-end encrypted" and needs no account. Source is the project's own comparison page (vendor marketing). — [paseo.sh (fetched)](https://paseo.sh/alternatives/codex-app)
- Happy (slopus/happy, MIT): mobile/web client plus CLI wrapper for Claude Code and Codex; keys generated on devices, server "only stores and syncs encrypted blobs"; QR pairing; self-hostable relay. — [GitHub slopus/happy (search summary)](https://github.com/slopus/happy)
- T3 Code (MIT): open-source GUI front end for coding agents, Codex first; no remote-machine support found. Conductor: proprietary macOS app for parallel Claude Code/Codex agents in worktrees. Vibe Kanban (Apache-2.0): reported as no longer maintained as a product (last commit April 2026). Crystal is now Nimbalyst. — [codeagentswarm guide (third-party, search summary)](https://www.codeagentswarm.com/en/guides/best-tools-to-run-multiple-ai-coding-agents); [betterstack T3 Code guide (third-party, search summary)](https://betterstack.com/community/guides/ai/t3-code/)
- OpenCode community clients (OpenChamber, CodeNomad, OpenWork) exist; one describes adding a remote `opencode serve` URL in settings. — [GitHub NeuralNomadsAI/CodeNomad (search summary)](https://github.com/NeuralNomadsAI/CodeNomad)

### Inferences

- For the example "Linux PC and a Mac in one window": Claude Code Desktop over SSH, Codex app over SSH, Cursor Agents Window over SSH and VS Code Agents window over SSH/tunnel all cover it today, provided the "other" machine runs an SSH server (or a tunnel/worker). None of these requires the vendor cloud for the session transport, but all still need the vendor for model inference and sign-in.
- The SSH pattern is the same everywhere: the GUI uses SSH to install/start a headless agent server on the remote and speaks its normal protocol through the SSH channel. The "protocol" a third party would need to reimplement is therefore the product's local protocol (app-server, AHP, Zed's remote protocol), not anything SSH-specific.
- Relay-based remote control is consistently outbound-only from the agent machine (Claude Code, Copilot CLI, Cursor workers), which avoids opening a listening port but routes transcripts through the vendor. Only community projects (Paseo, Happy) advertise end-to-end encryption through the relay; no first-party vendor doc read here claims E2E encryption (third-party blogs claim a "Noise-encrypted relay" for Codex, unverified).
- A genuinely unoccupied niche, on the evidence found: a first-party desktop GUI that attaches directly (no SSH, no vendor relay) to agent servers on several machines via an open protocol with pairing, and shows them simultaneously. VS Code's `code agent host` plus AHP is the nearest first-party design; Paseo is the nearest open-source product.

### Gaps

- Not confirmed whether the Claude Desktop sidebar also lists Remote Control sessions that run on a different computer (docs confirm they appear at claude.ai/code and "in the Claude apps", and Trusted Devices mentions viewing from Claude Desktop, but no sidebar description was found).
- Not confirmed whether the VS Code Agents window, the Codex app or the OpenCode desktop app show sessions from several hosts at the same time or only after switching host. Docs read say "connect to" / "switch between" without specifying.
- Cursor's "Run on: Cloud / This Computer / Remote Machines" picker was only seen in third-party summaries.
- Codex relay encryption details and the `codex remote-control pair` command were only seen in third-party blogs.
- Zed: where an external ACP agent process runs for an SSH project (local or remote) is not stated in the docs read; older docs said Gemini CLI and Claude Code did not work in SSH projects.
- Warp "remote control" for third-party CLI agents is mentioned in a Warp blog summary but was not read in detail.

## Q3. What security model do local agent servers use (loopback, tokens, pairing)? Documented vulnerabilities or advisories?

### Takeaway

The common baseline is loopback binding plus a bearer/connection token, with SSH or TLS for anything remote; relay designs avoid listening ports entirely and lean on account sign-in plus device pairing. The class of bug "local agent server reachable from any web page" is real and repeatedly documented: OpenCode (CVE-2026-22812, unauthenticated HTTP server with permissive CORS), Claude Code IDE extensions (CVE-2025-52882, WebSocket without origin validation), Cline's kanban server (May 2026, WebSocket with no origin check or token), and several adjacent agent tools.

### Cited Findings

#### Security models as documented

- Codex app-server: plain WebSocket only for localhost or SSH port-forwarding; "Non-loopback WebSocket listeners currently allow unauthenticated connections by default during rollout"; auth options `--ws-auth capability-token` (token file or SHA-256) or `--ws-auth signed-bearer-token` (shared secret, issuer, audience, clock skew); the server enforces auth before JSON-RPC `initialize`. — [Codex app-server docs (fetched)](https://learn.chatgpt.com/docs/app-server)
- Codex remote connections: "Don't expose app-server transports directly on a shared or public network"; use a VPN or mesh network for access from outside; pairing per phone/desktop per host; MFA/SSO/passkey steps apply; signing out "doesn't remove your existing device pairings". — [Codex remote connections docs (fetched)](https://learn.chatgpt.com/docs/remote-connections.md)
- OpenCode: default bind 127.0.0.1:4096; "Set `OPENCODE_SERVER_PASSWORD` to protect the server with HTTP basic auth" (username defaults to `opencode`); mDNS off by default; `--cors` adds allowed origins (default none). — [OpenCode server docs (fetched)](https://opencode.ai/docs/server/)
- VS Code Agent Host: standalone host runs "a server on localhost protected by a connection token"; remote access via SSH or dev tunnel. — [VS Code Agent Host docs (fetched)](https://code.visualstudio.com/docs/agents/concepts/agent-host)
- Copilot CLI ACP TCP mode listens on 127.0.0.1 by default. — [GitHub Docs ACP server reference (search summary)](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server)
- Goose: `/acp` requests authenticate with an `X-Secret-Key` header (`GOOSE_SERVER__SECRET_KEY`, "Treat it like a password"); `--tls` generates a self-signed certificate; Desktop pins the SHA-256 fingerprint or uses trust-on-first-use; binding to `0.0.0.0` accepts other machines; secrets are not synchronized automatically on rotation. — [goose remote server guide (fetched)](https://goose-docs.ai/docs/guides/remote-goose-server)
- Claude Code Remote Control: outbound HTTPS only, no inbound ports; "multiple short-lived credentials, each scoped to a single purpose and expiring independently"; optional Trusted Devices requires an enrolled device and recent authentication to view or steer sessions; a checked-in project setting cannot turn Remote Control on (a `true` in project settings is ignored). — [Remote Control docs (fetched)](https://code.claude.com/docs/en/remote-control.md)
- Claude Code Desktop SSH: host-key verification with a "Review new key" flow; docs say to compare the fingerprint with the machine's own before trusting. — [Desktop docs (fetched)](https://code.claude.com/docs/en/desktop.md)
- Copilot CLI remote control: "only available to the person signed in to GitHub with the same account that started the CLI session"; org policy must allow it; enterprise `remoteControl` managed setting can require SSO or disable it per device. — [GitHub Docs about remote control (fetched)](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/about-remote-control)
- Cursor My Machines: outbound connection only; "My Machines workers require a personal credential"; team admin or organization API keys cannot start workers. — [Cursor My Machines docs (fetched)](https://cursor.com/docs/cloud-agent/my-machines)
- Zed remote: key-based SSH auth recommended ("we do not support writing a password to your settings file"); forwarded ports "bound to localhost" by default. — [Zed remote development docs (fetched)](https://zed.dev/docs/remote-development)

#### Advisories and vulnerabilities

- OpenCode CVE-2026-22812 / GHSA-vxw4-wv6m-9hhh (published 12 Jan 2026, CVSS 3.1 8.8 High, affected < 1.0.216): "OpenCode automatically starts an unauthenticated HTTP server" on port 4096+; endpoints included `POST /session/:id/shell`, `POST /pty`, `GET /file/content?path=`; default `Access-Control-Allow-Origin: *`; "Any website can execute commands on visitors who have OpenCode running." With `--mdns` the server binds to 0.0.0.0. Weaknesses CWE-306, CWE-749, CWE-942. — [GitHub Advisory GHSA-vxw4-wv6m-9hhh (fetched)](https://github.com/advisories/GHSA-vxw4-wv6m-9hhh)
- OpenCode fix timeline per the reporter: reported 17 Nov 2025 with no response; v1.0.216 (30 Dec 2025) restricted CORS ("Partial fix", `*.opencode.ai` origins still allowed); v1.1.10 (9 Jan 2026) disabled the server by default; at the time of writing (12 Jan 2026) "the server remains completely unauthenticated" when enabled. The current docs do describe `OPENCODE_SERVER_PASSWORD` basic auth, so optional auth was added afterwards. — [reporter's write-up (third-party, fetched)](http://cy.md/opencode-rce/); [OpenCode server docs (fetched)](https://opencode.ai/docs/server/)
- OpenCode CVE-2026-22813: the web UI's markdown renderer did not sanitize HTML in LLM responses, allowing script execution in the UI at localhost:4096. — [Endor Labs / advisory mirrors (search summary)](https://www.endorlabs.com/vulnerability/cve-2026-22812)
- Claude Code IDE extensions CVE-2025-52882 / GHSA-9f65-56v6-gxw7 (June 2025, CVSS 8.8): the extension's localhost WebSocket accepted connections from arbitrary origins, so a malicious web page could connect, read files and reach IDE data; fixed in later versions. Older material (2025). — [NVD (search summary)](https://nvd.nist.gov/vuln/detail/CVE-2025-52882); [Datadog Security Labs (third-party, search summary)](https://securitylabs.datadoghq.com/articles/claude-mcp-cve-2025-52882/)
- Cline kanban server (Oasis Security, published 7 May 2026, CVSS 9.7): local WebSocket with "no origin check, no authentication token, and no verification that the connecting client is actually the Kanban UI"; a web page could read workspace data and chat history and inject input into the agent's terminal; fixed in 0.1.66. No CVE ID given on the page. — [Oasis Security (third-party, fetched)](https://www.oasis.security/blog/cline-kanban-websocket-hijack)
- Adjacent tools show the same pattern: Hermes Agent CVE-2026-53869 (DNS rebinding; HTTP middleware not applied to WebSocket upgrades), OpenClaw "ClawJacked" CVE-2026-25253, Coder AgentAPI CVE-2025-59956 (Host/Origin validation on a localhost HTTP server). The Cloud Security Alliance calls the root cause, local AI servers "without Host header validation, origin enforcement, or authentication", widespread. — [Cloud Security Alliance research note (third-party, search summary)](https://labs.cloudsecurityalliance.org/research/csa-research-note-clawjacked-websocket-local-agent-hijack-20/); [SentinelOne CVE-2026-53869 (third-party, search summary)](https://www.sentinelone.com/vulnerability-database/cve-2026-53869/)

### Inferences

- Loopback binding alone is not a security boundary: browsers can reach localhost HTTP and WebSocket endpoints, and WebSockets are not covered by CORS. Every advisory above is a variant of "loopback server without a secret and without Origin/Host checks".
- The defensible minimum for a hand-built local agent server, as practised by the products that have not had such an advisory in the material found: bind to loopback (or a Unix socket), require an unguessable token checked before any protocol message (Codex checks before `initialize`; VS Code uses a connection token), validate Origin and Host on HTTP and on WebSocket upgrade, start no listener unless asked, and show the user when a listener is running. For other machines: SSH tunnel, or TLS with certificate pinning plus a shared secret (Goose), or pairing.
- Relay architectures trade the local-listener attack surface for trust in the vendor (transcripts stored server-side) and in account security, hence features like Trusted Devices and per-host pairing.

### Gaps

- No advisories were found in this pass for local servers of Codex, Cursor, Goose, Gemini CLI, Zed, Warp or Amp. That is "not found in one targeted search", not evidence of absence; each project's GitHub security advisories were not individually checked.
- Exact date and version when OpenCode added `OPENCODE_SERVER_PASSWORD` was not established.
- Whether Codex's "secure relay layer" is end-to-end encrypted is not stated in the official doc read.
- Cline's own advisory for the kanban issue was not located; details come from the reporting firm only.

## Q4. Which desktop agent apps have user-arrangeable panels, how free is the arrangement, and what are they built with?

### Takeaway

Free-form panel workspaces are now common but vary in freedom: Claude Code Desktop is the most explicit about a pane workspace (drag to reposition, resize, minimize to a floating corner, pop out to a separate window, split view of sessions); VS Code's Agents window and Zed offer dockable sidebars/panels with side-by-side or grid session layouts; the Codex app and Amp have a fixed set of toggleable side/bottom panes. On technology, confirmed facts in this pass are: OpenCode desktop moved from Tauri to Electron (May 2026), Goose is moving from Electron to Tauri, Warp is Rust with its own GPU UI framework, and Devin Desktop/Windsurf is VS Code-derived; the frameworks of Claude Desktop, the Codex app and Cursor were not confirmed from sources read here.

### Cited Findings

#### Panel sets and freedom of arrangement

- Claude Code Desktop: panes are chat, diff (Changes), browser/preview, terminal, file, plan, tasks (Background tasks), subagent, and on macOS the iOS Simulator. "Drag a pane by its header to reposition it, or drag a pane edge to resize it." A pane can be minimized (it sits in the session details panel or floats in a corner of the chat), closed (Cmd/Ctrl+\), and "pop a pane such as the diff or terminal out into its own window, and dock it back when you're done." — [Claude Code Desktop docs (fetched)](https://code.claude.com/docs/en/desktop.md)
- Claude Code Desktop: sessions can open in split view (Option/Alt-click) or their own window (Cmd/Ctrl-click). "The session details panel is a set of cards beside the chat that show where the session runs, what it changed, what it's running, and its context usage" (Environment, Changes and Context cards). Docs position Desktop for when you want to "arrange panes side by side". — [Claude Code Desktop docs (fetched)](https://code.claude.com/docs/en/desktop.md)
- VS Code Agents window: Primary Side Bar (sessions list, Automations, Customizations); session area where "multiple sessions can be arranged side by side or in a grid"; Secondary Side Bar with Files, Changes, Search, Browser, Canvases; terminal from the session activity bar; chats can open in separate windows (preview) arranged side by side or stacked; the window "opens alongside your main editor window". — [VS Code Agents window docs (fetched)](https://code.visualstudio.com/docs/agents/agents-window)
- Zed: two layout presets, "Agentic" (Agent Panel and Threads Sidebar on the left, Project/Git panels on the right) and "Classic"; individual panels can be rearranged by right-clicking a panel icon; Threads Sidebar position and default width are settings. — [Zed parallel agents docs (fetched)](https://zed.dev/docs/ai/parallel-agents.html)
- Codex app: diff pane (toggle Cmd+Option+B), per-thread terminal (Cmd+J), in-app browser; "Use one Codex app window to run tasks across projects"; worktrees for parallel tasks. — [Codex app features docs (search summary)](https://developers.openai.com/codex/app/features.md)
- Codex app: a setting chooses whether terminal tabs open in the bottom panel or the right panel when the bottom panel is enabled. — [changelog aggregator (third-party, search summary)](https://www.gradually.ai/en/changelogs/codex-app/)
- Cursor Agents Window: has a "New diffs view" and file search; the docs point users to the editor for "flexible screen splitting to see many files at once", i.e. the Agents Window itself is the less flexible surface. — [Cursor Agents Window docs (fetched)](https://cursor.com/docs/agent/agents-window)
- Amp (web and apps): per-thread panes Changes, Portals, Files and Terminal that "open into that machine" for orb or runner threads; sidebar of threads grouped by project. — [Amp threads docs (fetched)](https://ampcode.com/docs/threads)
- Devin Desktop (Windsurf): Agent Command Center, a Kanban-style multi-agent view, is the primary view with the classic editor still available. — [Devin Desktop FAQ (fetched)](https://docs.devin.ai/desktop/devin-desktop-faq.md); [testingcatalog (third-party, search summary)](https://testingcatalog.com/windsurf-2-0-adds-devin-and-agent-command-center/)
- Warp: Agent Management Panel listing interactive and cloud agents with filters (source, day, creator, status); Warp markets vertical tabs, notifications, native code review and rich input for hosted CLI agents. — [Warp managing cloud agents docs (fetched)](https://docs.warp.dev/agent-platform/cloud-agents/managing-cloud-agents/); [Warp blog (search summary)](https://www.warp.dev/blog/warp-is-now-open-source)
- Paseo (open source): plugins can add "workspace panels, sidebar items, composer attachments"; built-in diff review, terminals and in-app browser. — [paseo.sh (fetched)](https://paseo.sh/alternatives/codex-app)

#### UI technology (where publicly confirmed in this pass)

- OpenCode desktop: originally Tauri (default CORS origins include `tauri://localhost`); rebuilt on Electron in 2026 ("we've rebuilt OpenCode Desktop on top of Electron and will soon stop releasing the Tauri version"; consolidating PR dated 5 May 2026). Reasons reported second-hand: WebKit rendering inconsistencies on macOS/Linux versus Chromium. — [maintainer post on dev.to (search summary)](https://dev.to/brendonovich/moving-opencode-desktop-to-electron-4hip); [Mintlify mirror of server docs (third-party mirror, search summary)](https://mintlify.com/anomalyco/opencode/server)
- Goose: desktop was Electron; roadmap Phase 3 replaces it with a Tauri client speaking ACP ("in progress" as of April 2026). — [goose blog 2026-04-08 (search summary)](https://goose-docs.ai/blog/2026/04/08/goose-acp-and-new-tui)
- Warp: Rust (repo about 98% Rust), GPU-accelerated, custom UI framework; client open-sourced April 2026 (licence reported as AGPL for the client with an MIT UI framework; sources differ on details). — [Warp GitHub org (search summary)](https://github.com/warpdotdev); [aicatchup (third-party, search summary)](https://aicatchup.com/news/warp-open-source-agpl-settings-toml)
- Devin Desktop / Windsurf: VS Code-derived ("This is the VS Code-derived user data directory"; caches described as "Chromium/Electron"). — [Devin Desktop FAQ (fetched)](https://docs.devin.ai/desktop/devin-desktop-faq.md)
- VS Code Agents window: part of VS Code itself, also available as a browser-based window for reaching remote sessions from another device. — [VS Code Agents window docs (fetched)](https://code.visualstudio.com/docs/agents/agents-window)
- Happy: app built with Expo (mobile and web). — [GitHub slopus/happy (search summary)](https://github.com/slopus/happy)
- OpenChamber (OpenCode community GUI) added an Electron runtime in April 2026 alongside Tauri, with Electron planned as default. — [OpenChamber changelog (third-party, search summary)](https://openchamber.dev/uk/changelog/1.9.7)

### Inferences

- The richest documented "panel workspace" among first-party agent apps is Claude Code Desktop: draggable, resizable, minimizable, pop-out panes plus session split view and multi-window. Its panel list (chat, diff, terminal, files, plan, tasks, subagent, browser, context card) closely matches the candidate list in the brief; an "inspector" of raw requests/events is not among the panes documented by any product read here.
- Two 2026 moves away from or towards Tauri point in opposite directions (OpenCode Tauri to Electron; Goose Electron to Tauri), so there is no consensus; OpenCode's stated pain was WebKit rendering differences across platforms, which matters for a Linux-first GUI.
- IDE-derived products (Cursor, Devin Desktop, VS Code) inherit VS Code's docking model for the editor window but ship a separate, more constrained "agents window" for multi-agent work; the trend is a second, simpler window rather than more docking freedom.

### Gaps

- UI framework not confirmed from a source read in this pass for: Claude Desktop, the Codex app, Cursor, VS Code (all widely reported to be Electron-based), Zed (widely reported to use its own GPU-accelerated Rust framework, GPUI), Amp's desktop apps, Paseo, Conductor. Treat these as unverified here.
- Whether the Codex app supports pop-out panes or multiple windows was not found.
- Cursor Agents Window pane layout details (tiles, tabs, drag-rearrange) were not described on the docs page read.
- No product was found that documents a dedicated "inspector" panel for raw model requests/responses or permission-decision events; this was not searched for exhaustively.
- Copilot app (desktop) layout and technology were not researched beyond its existence as a client.
