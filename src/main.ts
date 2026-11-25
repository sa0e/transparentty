// Composition root: the one place where concrete adapters get wired to the core,
// and the only file that touches `process`, but for the command tool, which signals
// the processes a command started (src/tools/run-command.ts).

import { randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
// The program's name and version, for the `user-agent` it sends (ADR-0042).
import program from "../package.json" with { type: "json" };
import {
  deleteAgent,
  listAgents,
  memoryFileOf,
  moveOldProfiles,
  PROJECT_AGENTS,
  PROJECT_OLD_AGENTS,
  readAgent,
  readMemory,
  saveAgent,
  saveMemory,
} from "./agents/agents.ts";
import {
  type Config,
  ConfigError,
  defaultsIn,
  type Environment,
  loadConfig,
  MAX_COMMAND_SECONDS,
  NO_PROVIDER_TEXT,
  type ProviderConfig,
} from "./config/config.ts";
import { checkRules, RULES_FILE, readRulesFile } from "./config/rules-file.ts";
import {
  layered,
  readSettingsFile,
  type Settings,
  settingsFileOf,
  writeSettingsFile,
} from "./config/settings-file.ts";
import type { AccountReader } from "./core/account.ts";
import type { Agent, EventBody, RefusedPart } from "./core/agent-event.ts";
import {
  type AgentEvent,
  describeError,
  type EventId,
  type PromptSource,
} from "./core/agent-event.ts";
import type { CacheLifetime } from "./core/cache.ts";
import type { Command, CommandOutcome } from "./core/command.ts";
import type { RequestReader } from "./core/context.ts";
import { ApiError, NetworkError, SilenceError, StreamProtocolError } from "./core/errors.ts";
import { createEventLog, type EventLog } from "./core/event-log.ts";
import type { SystemPrompt } from "./core/history.ts";
import { maskable, type Secret } from "./core/mask.ts";
import type { ListedModel, Provider } from "./core/provider.ts";
import { DEFAULT_RETRY_POLICY } from "./core/retry.ts";
import type { Rule } from "./core/rules.ts";
import { closeUnfinished, summaryOf } from "./core/session.ts";
import {
  listSettings,
  NEXT_START_SETTINGS,
  SETTING_NAMES,
  type SettingChange,
  type SettingName,
  type SettingsListing,
  secretsIn,
  settingChanges,
} from "./core/settings.ts";
import {
  CHAT_PROMPT,
  DEFAULT_PROMPT,
  dateText,
  fillPlaceholders,
  OUTPUT_LIMIT_PROMPT,
  RATION_PROMPT,
  RELIEF_PROMPT,
  RELIEF_START_PROMPT,
  renamedPrompt,
  SUMMARY_PROMPT,
} from "./core/system-prompt.ts";
import { listingOf, type Tool } from "./core/tool.ts";
import { createTurns, providersAvailable, type TurnEnd, type Turns } from "./core/turn.ts";
import { createWireRecorder } from "./core/wire-recorder.ts";
import {
  AGENTS_FILE,
  deletePrompt,
  ensureChatPrompt,
  ensureCodePrompt,
  ensureOutputLimitPrompt,
  ensureRationPrompt,
  ensureReliefPrompt,
  ensureReliefStartPrompt,
  ensureSummaryPrompt,
  listPrompts,
  moveOldDefaultPrompt,
  type ProjectFence,
  readAgentsFile,
  readPrompt,
  savePrompt,
} from "./prompts/prompts.ts";
import { AnthropicAccountReader } from "./providers/anthropic/account.ts";
import { outlineMessagesRequest } from "./providers/anthropic/outline.ts";
import { AnthropicSdkProvider } from "./providers/anthropic/provider.ts";
import { MalformedResponseError } from "./providers/anthropic/wire.ts";
import { GeminiClient } from "./providers/gemini/client.ts";
import { outlineInteractionsRequest } from "./providers/gemini/outline.ts";
import { GeminiProvider } from "./providers/gemini/provider.ts";
import { MalformedEventError } from "./providers/gemini/stream.ts";
import { OpenAiCompatibleClient } from "./providers/openai-compatible/client.ts";
import { outlineChatRequest } from "./providers/openai-compatible/outline.ts";
import { OpenAiCompatibleProvider } from "./providers/openai-compatible/provider.ts";
import { MalformedChunkError } from "./providers/openai-compatible/stream.ts";
import { UnsendableRequestError } from "./providers/unsendable.ts";
import { LOOPBACK } from "./server/handler.ts";
import { startProtocolServer } from "./server/listener.ts";
import { loadPages } from "./server/pages.ts";
import {
  createSessionFile,
  newSessionId,
  projectFolderName,
  type SessionFile,
  sessionsFolderOf,
} from "./session/session-file.ts";
import {
  archiveSession,
  deleteClosedSession,
  listEveryClosedSession,
  listEverySession,
  loadSession,
  lockedElsewhere,
  lockSession,
  nameSession,
  placeOfSession,
  sessionFileOf,
  sessionNameOf,
  trySessions,
  unarchiveSession,
} from "./session/sessions.ts";
import { openAddress } from "./system/browser.ts";
import { runAttempt, showFile, showFolder } from "./system/file-manager.ts";
import { commandShell } from "./system/shell.ts";
import { type Folder, isDenied, openFolder } from "./tools/folder.ts";
import { createTools } from "./tools/tools.ts";
import { formatOpenAddress } from "./ui/server-notes.ts";
import { createTerminalView } from "./ui/terminal-view.ts";

const USAGE = `Usage: bun run start [--wire] <prompt>
       bun run start [--wire] --serve [<prompt>]

  --wire   print the raw HTTP request and response to stderr as they happen;
           the reply is then shown once the response has ended
  --serve  also listen on a loopback port and serve the graphical interface
           there. The address to open is printed to stderr. Runs until
           interrupted
  --until-stdin-ends
           end, as SIGTERM would, when stdin is closed: how the desktop
           window asks, on every system

  Ctrl-C stops a reply that is arriving. With no reply to stop, it ends the
  program.
`;

/**
 * Exit codes: 0 success, 1 the request failed, 2 the invocation or
 * configuration was wrong, 130 interrupted, which is what a shell reports for
 * a program ended by Ctrl-C, and 143 ended by SIGTERM.
 */
const EXIT_FAILED = 1;
const EXIT_USAGE = 2;
const EXIT_INTERRUPTED = 130;
/** What a shell reports for a program ended by SIGTERM. */
const EXIT_TERMINATED = 143;
/** How long a provider has to give its list of models before it is recorded as giving none (ADR-0029). */
const LIST_SECONDS = 15;
/** How long a list read before a request may take; past it, the request goes out on the list as it was (ADR-0044). */
const REREAD_SECONDS = 5;

/** Where `bun run gui:build` puts the graphical interface's files. */
const GUI_DIRECTORY = fileURLToPath(new URL("../gui/dist/", import.meta.url));

const stdout = (text: string): void => {
  process.stdout.write(text);
};
const stderr = (text: string): void => {
  process.stderr.write(text);
};

async function main(argv: string[], env: Environment): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      wire: { type: "boolean", default: false },
      serve: { type: "boolean", default: false },
      "until-stdin-ends": { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  const prompt = positionals.join(" ").trim();
  if (prompt === "" && !values.serve) {
    stderr(USAGE);
    return EXIT_USAGE;
  }

  // The settings file, with the environment over it (ADR-0049). A command still gets the environment alone.
  const settingsFile = settingsFileOf(env);
  const settings = settingsFile === undefined ? {} : await readSettingsFile(settingsFile);
  const layers = layered(settings, env);
  const config = loadConfig(layers.env);
  // What the file holds now: saves from the page change it (ADR-0049).
  let filed: Settings = settings;
  // What is in effect: what the run started with, and each provider or limit saved since.
  let inEffect: Readonly<Record<string, string | undefined>> = layers.env;
  // Keys saved from the page, masked from then on beside the ones the run started with.
  const savedKeys: Secret[] = [];
  /** What the page is told of the settings: the file now under the environment, a secret only as set or not. */
  const settingsNow = (): SettingsListing => {
    const now = layered(filed, env);
    return listSettings({
      values: now.env,
      sources: now.sources,
      defaults: defaultsIn(config),
      filed,
      inEffect,
      ...(settingsFile === undefined ? {} : { file: settingsFile }),
    });
  };
  // Without a provider the harness serves, so one can be set up from the page; a prompt given here could not be
  // answered, and here no list is waited for, so an endpoint needs its model in the environment (ADR-0050).
  if (prompt !== "" && config.providers.every(({ model }) => model === undefined)) {
    throw new ConfigError(NO_PROVIDER_TEXT);
  }
  // Sessions are saved; without a folder for them, the program does not start (ADR-0027).
  if (config.sessionsRoot === undefined) {
    throw new ConfigError(
      "There is no folder for sessions: set TRANSPARENTTY_SESSIONS_DIR, or XDG_DATA_HOME, or LOCALAPPDATA on Windows, or HOME.",
    );
  }
  const root: string = config.sessionsRoot;
  // Everything that happens is appended to the open session's log, and the
  // terminal prints from the log alone. The answer goes to stdout so it can be
  // piped; everything else goes to stderr. `--wire` changes what is printed,
  // not what is recorded.
  const terminal = (past?: readonly AgentEvent[]) =>
    createTerminalView({
      answer: stdout,
      notes: stderr,
      showWire: values.wire,
      ...(past === undefined ? {} : { past }),
    });
  // A timer that a signal ends early, so a request to stop does not wait out a retry or a watch.
  const wait = (ms: number, signal: AbortSignal): Promise<void> => sleep(ms, undefined, { signal });
  /** A provider the configuration sets up, with its model, its limit on silence and the reader of its requests. */
  const choiceOf = (entry: ProviderConfig, model: string, built = build(entry)) => ({
    ...built,
    model,
    ...(entry.silenceLimitMs === undefined
      ? {}
      : { silence: { limitMs: entry.silenceLimitMs, wait, now: Date.now } }),
  });
  type Choice = ReturnType<typeof choiceOf>;
  /** A provider set up without a model of its own, waiting for its list: its first listed model is its default (ADR-0050). */
  type Waiting = { readonly entry: ProviderConfig; readonly built: ReturnType<typeof build> };
  // Every provider set up and able to answer is offered, none when none is; a conversation chooses among them, and
  // the first answers one that names none. Built again when a save changes a provider's settings (ADR-0049, decision 4).
  let choices: Choice[] = [];
  let waiting: Waiting[] = [];
  const setUp = (providers: readonly ProviderConfig[]): void => {
    choices = providers.flatMap((entry) =>
      entry.model === undefined ? [] : [choiceOf(entry, entry.model)],
    );
    waiting = providers.flatMap((entry) =>
      entry.model === undefined ? [{ entry, built: build(entry) }] : [],
    );
  };
  setUp(config.providers);
  const readerOf = (name: string): RequestReader | undefined =>
    choices.find(({ provider }) => provider.name === name)?.reader;
  // The account's reader, from the Admin key as it stands: none without one; made again when a save changes it (ADR-0056).
  let account = accountOf(config);
  // The limits as they stand: a save changes them at once, and the tools are made again with them.
  let limits = limitsOf(config);
  // A command gets the user's environment without the program's own variables (ADR-0025, decision 8).
  const { kept, withheld } = commandEnvironment(env);
  // The shell commands run in: bash, or Git Bash on Windows, named in run_command's description (ADR-0058).
  const shell = commandShell(process.platform, env);
  // A token made here exists only in this process and on the user's terminal. No token is ever appended to the log.
  const token = config.serverToken ?? randomBytes(32).toString("base64url");
  // No result may carry the program's own keys or token: an allowed command can read them, in effect or not.
  const secrets = maskable([
    ...secretsIn(env, settings),
    { name: "TRANSPARENTTY_SERVER_TOKEN", value: token },
  ]);

  /**
   * What the harness works with in one folder (ADR-0034): the file tools,
   * which reach only that folder (ADR-0025, decision 7), and its rules file,
   * checked against them (ADR-0026, decision 6). Made for the folder the
   * harness starts in, and again whenever a session opens in, or chooses,
   * another.
   *
   * @throws when the path is not a folder that can be read, or its rules file does not fit.
   */
  async function workspaceOf(path: string): Promise<Workspace> {
    const folder = await openFolder(path);
    if (!(await stat(folder.root)).isDirectory()) throw new Error(`${folder.root} is not a folder`);
    // A project's profiles, still under their old name, are moved the first time it is worked in.
    const moved = moveOldProfiles(
      join(folder.root, PROJECT_OLD_AGENTS),
      join(folder.root, PROJECT_AGENTS),
    );
    if (moved !== undefined) moves.push({ kind: "profiles_moved", ...moved });
    const now = () => new Date();
    // The profiles a boss may name for a subagent, as they stand now; the list stays for the session (ADR-0039, decision 11).
    const profiles = listAgents(config.agentsRoot, folder.root).flatMap(({ agent, hidden }) =>
      agent === undefined || hidden === true
        ? []
        : [
            {
              name: agent.name,
              description: agent.description,
              ...(agent.provider === undefined ? {} : { provider: agent.provider }),
              ...(agent.model === undefined ? {} : { model: agent.model }),
            },
          ],
    );
    // The tools, with the limits given; made again, with the same profiles, when the limits change.
    const remake = (given: Limits): readonly Tool[] =>
      createTools({
        now,
        wait,
        folder,
        resultChars: given.resultChars,
        searchSeconds: given.searchSeconds,
        commands: {
          env: kept,
          seconds: given.commandSeconds,
          maxSeconds: MAX_COMMAND_SECONDS,
          shell,
        },
        profiles,
      });
    const tools = remake(limits);
    const { found, rules } = await readRulesFile(folder.root, tools);
    return { folder, tools, limits, remake, found, rules };
  }
  /** Folders of profiles, and a prompt, moved from their old names, waiting to be recorded in the log at hand. */
  const moves: EventBody[] = [];
  const recordMoves = (log: EventLog): void => {
    for (const move of moves.splice(0)) log.append(move);
  };
  // The user's own profiles, still under their old name, are moved when the harness starts.
  if (config.oldAgentsRoot !== undefined && config.agentsRoot !== undefined) {
    const moved = moveOldProfiles(config.oldAgentsRoot, config.agentsRoot);
    if (moved !== undefined) moves.push({ kind: "profiles_moved", ...moved });
  }

  // A new session's folder until it chooses another. In the window it is the folder of the session
  // used last, when that folder opens (the owner's choice, G3 increment 3); the terminal works where
  // it is started. A rules file there that does not fit stops the start.
  const lastUsed = values.serve
    ? listEverySession(root, undefined).find(({ folder }) => folder !== undefined)?.folder
    : undefined;
  const started =
    (lastUsed === undefined ? undefined : await workspaceOf(lastUsed).catch(() => undefined)) ??
    (await workspaceOf(process.cwd()));

  /** What a session's log records before anything else this run: what it can ask, then its folder's tools and rules. */
  function recordStart(log: EventLog, workspace: Workspace): void {
    log.append(providersAvailable(choices));
    recordWorkspace(log, workspace);
  }

  /** What a session can do in its folder: recorded when it starts there, and again when it moves. */
  function recordWorkspace(log: EventLog, workspace: Workspace): void {
    const { folder, tools, found, rules } = workspace;
    const { resultChars, searchSeconds, commandSeconds } = workspace.limits;
    log.append({
      kind: "tools_available",
      tools: listingOf(tools),
      folder: folder.root,
      resultChars,
      searchSeconds,
      commandSeconds,
      ...(limits.maxRounds === undefined ? {} : { maxRounds: limits.maxRounds }),
      withheldFromCommands: withheld,
      secretsMasked: secrets.map(({ name }) => name),
    });
    log.append({ kind: "rules_available", file: RULES_FILE, found, rules });
  }

  // The user's prompts, beside the sessions (ADR-0030, decision 3); without a folder for them, the program does not start.
  if (config.promptsRoot === undefined) {
    throw new ConfigError(
      "There is no folder for prompts: set TRANSPARENTTY_PROMPTS_DIR, or XDG_DATA_HOME, or LOCALAPPDATA on Windows, or HOME.",
    );
  }
  const promptsRoot: string = config.promptsRoot;
  // A project's prompt files and AGENTS.md are fenced as a file tool's path is: inside it, off the deny list.
  const fence: ProjectFence = { denied: isDenied };
  /** The fence for one part of what is sent: each file it does not let through is handed to `tell`, as that part. */
  const fenceFor = (
    tell: (refused: RefusedPart) => void,
    part: RefusedPart["part"],
    name: string,
  ): ProjectFence => ({ denied: isDenied, refused: (file) => tell({ part, name, ...file }) });
  // The user's `system-prompt.md`, under the default's old name, is moved when the harness starts (ADR-0054, decision 18).
  const movedPrompt = moveOldDefaultPrompt(promptsRoot);
  if (movedPrompt !== undefined) moves.push({ kind: "prompt_moved", ...movedPrompt });

  /**
   * A conversation's system prompt (ADR-0030), put together as it starts:
   * the prompt named, or `code`, its placeholders filled, then the project's
   * `AGENTS.md` as written. The user's `code.md` is written from the stock
   * template whenever it is missing, and that is recorded in the session's
   * log. A chat, with no folder, starts from `chat` and has no `AGENTS.md`
   * (ADR-0054). The default's old name, `system-prompt`, where no prompt is
   * called it, is read as `code`, and recorded so (decision 18).
   */
  const systemPromptOf =
    (log: EventLog, folder: string | undefined) =>
    (prompt: string | undefined, agent?: Agent): SystemPrompt | undefined => {
      const asked = prompt ?? (folder === undefined ? CHAT_PROMPT : DEFAULT_PROMPT);
      try {
        const written = (folder === undefined ? ensureChatPrompt : ensureCodePrompt)(promptsRoot);
        if (written !== undefined) log.append({ kind: "prompt_file_written", file: written });
      } catch {
        // A folder that cannot be written leaves the prompt to be found, or refused, as it is.
      }
      // The project's files that are there but not read go with it, to be recorded under the conversation.
      const refused: RefusedPart[] = [];
      const tell = (part: RefusedPart) => refused.push(part);
      const byName = readPrompt(promptsRoot, folder, asked, fenceFor(tell, "prompt", asked));
      const name = byName === undefined ? (renamedPrompt(asked) ?? asked) : asked;
      const found =
        name === asked
          ? byName
          : readPrompt(promptsRoot, folder, name, fenceFor(tell, "prompt", name));
      if (found === undefined) return undefined;
      const values = {
        folder,
        date: dateText(Date.now()),
        platform: process.platform,
      };
      const agents =
        folder === undefined
          ? undefined
          : readAgentsFile(folder, fenceFor(tell, "agents_md", AGENTS_FILE));
      // An agent's memory comes last, as written (ADR-0030, decision 13); without a folder for memories it has none.
      const memory =
        agent === undefined || config.memoryRoot === undefined
          ? undefined
          : memoryFileOf(config.memoryRoot, projectFolderOf(folder), agent);
      return {
        prompt: name,
        parts: [
          { kind: "prompt", name, file: found.file, text: fillPlaceholders(found.text, values) },
          ...(agents === undefined
            ? []
            : [
                {
                  kind: "agents_md" as const,
                  name: AGENTS_FILE,
                  file: agents.file,
                  text: agents.text,
                },
              ]),
          ...(memory === undefined
            ? []
            : [
                { kind: "memory" as const, name: "memory", file: memory, text: readMemory(memory) },
              ]),
        ],
        ...(refused.length === 0 ? {} : { refused }),
      };
    };

  /**
   * One of the harness's own prompts, the user's file written from its
   * template when missing and recorded; read from the folder's prompts and
   * yours, or yours alone in a chat. None when the folder is gone.
   */
  const harnessPrompt =
    (log: EventLog, workspace: Workspace | undefined, chat: boolean) =>
    (ensure: (userRoot: string) => string | undefined, name: string): string | undefined => {
      try {
        const written = ensure(promptsRoot);
        if (written !== undefined) log.append({ kind: "prompt_file_written", file: written });
      } catch {
        // A folder that cannot be written leaves the prompt to be found, or not, as it is.
      }
      if (workspace === undefined && !chat) return undefined;
      // A refused one of the project's is recorded at once: these prompts belong to no conversation's start.
      const tell = (part: RefusedPart) => log.append({ kind: "prompt_file_refused", ...part });
      return readPrompt(promptsRoot, workspace?.folder.root, name, fenceFor(tell, "prompt", name))
        ?.text;
    };

  /**
   * The turns of one session's log, in its folder's workspace; with none, its
   * folder is gone and nothing new runs, unless it is a chat, which has no
   * folder, tools or rules and runs (ADR-0054).
   */
  const turnsOf = (log: EventLog, workspace: Workspace | undefined, chat = false): Turns => {
    const prompt = harnessPrompt(log, workspace, chat);
    return createTurns({
      log,
      // Asked each time, as they stand: a save puts providers, tools and the round limit into effect at once.
      providers: () => choices,
      settings: { maxTokens: config.maxTokens },
      // One recorder per model call, so each request is recorded under the call it was sent for.
      observe: (call, provider) => createWireRecorder(log, readerOf(provider), call),
      retry: { policy: DEFAULT_RETRY_POLICY, wait, random: Math.random },
      tools: () => workspace?.tools ?? [],
      secrets: () => [...secrets, ...savedKeys],
      // Only a client of the local server can answer a wait; a run without one denies at once (ADR-0004).
      canAsk: values.serve,
      // Offered every call before it waits; a deny rule first, then an allow rule, then the user.
      rules: workspace?.rules ?? [],
      systemPrompt: chat
        ? systemPromptOf(log, undefined)
        : workspace === undefined
          ? () => undefined
          : systemPromptOf(log, workspace.folder.root),
      // What a rationing call is told: the user's ration.md (ADR-0032).
      rationPrompt: () => prompt(ensureRationPrompt, RATION_PROMPT),
      // What a summarizing call is told: the user's summary.md.
      summaryPrompt: () => prompt(ensureSummaryPrompt, SUMMARY_PROMPT),
      // What a model whose reply reached its output limit is told: the user's output-limit.md (ADR-0043).
      outputLimitPrompt: () => prompt(ensureOutputLimitPrompt, OUTPUT_LIMIT_PROMPT),
      // What a turn whose context nears the window asks for a summary with: the user's relief.md (ADR-0044).
      reliefPrompt: () => prompt(ensureReliefPrompt, RELIEF_PROMPT),
      // What a turn already past its ceiling at its start asks with: the user's relief-start.md (ADR-0044).
      reliefStartPrompt: () => prompt(ensureReliefStartPrompt, RELIEF_START_PROMPT),
      // A provider whose windows change is read again before each request, under its prompt (ADR-0044).
      rereadModels: (provider, under) =>
        askModelsOf(log, provider, "request", REREAD_SECONDS, under).answered,
      agent: (name) => {
        const found = workspace && readAgent(config.agentsRoot, workspace.folder.root, name);
        return found === undefined ? undefined : found.ok ? found.agent : "unusable_agent";
      },
      maxRounds: () => limits.maxRounds,
    });
  };

  // The app opens with no session saved and no conversation (ADR-0028): a log of its own, and an id
  // the stream names, whose file is made only when the first conversation is started.
  const firstLog = createEventLog(Date.now);
  firstLog.subscribe(terminal());
  recordStart(firstLog, started);
  recordMoves(firstLog);
  let open: OpenSession = {
    session: newSessionId(),
    log: firstLog,
    turns: turnsOf(firstLog, started),
    folder: started.folder.root,
    workspace: started,
  };
  // The folder a new session works in: the last one a session worked in, though a chat came between (ADR-0054).
  let lastFolder: Workspace = started;
  // Only the page chooses a model, so only a run that serves it asks for the lists (ADR-0029); and only the page
  // shows the account (ADR-0056).
  if (values.serve) {
    askModels(firstLog, "start");
    askAccount(firstLog, "open");
  }
  process.on("exit", () => open.release?.());
  // Asked to end, the program gives its session's lock back on the way out.
  process.on("SIGTERM", () => process.exit(EXIT_TERMINATED));
  // The window asks by closing stdin, since Windows has no SIGTERM to send; a window that crashes closes it too (ADR-0058).
  if (values["until-stdin-ends"]) {
    process.stdin.on("data", () => {});
    process.stdin.once("end", () => process.exit(EXIT_TERMINATED));
  }

  /**
   * Makes the open session's file, if it has none yet: a session begins with
   * its first conversation. The turns run it once a prompt or a start is
   * taken, before it is recorded, so a refused one begins no session.
   */
  function beginSession(): void {
    if (open.file !== undefined) return;
    const { session, log } = open;
    // A new session's lock is never held; when none can be made there, it goes on without one.
    const lock = lockSession(sessionsFolderOf(root, open.folder), session, process.pid, isRunning);
    const file = startSession(log, root, open.folder, session);
    log.append({ kind: "session_started", session, file: file.file });
    open = { ...open, file, ...(lock.kind === "taken" ? { release: lock.release } : {}) };
  }

  /**
   * Closes the open session and opens a saved one, which goes on where it
   * stopped (ADR-0028), in its own folder (ADR-0034): loaded into a log of its
   * own, its start recorded again with that folder's tools and rules, what its
   * last run left open closed, and its file added to. A session whose folder
   * is gone opens to be read: the log says so, and nothing new runs in it.
   */
  async function openSession(session: string): Promise<CommandOutcome> {
    if (open.turns.busy()) return { refused: "answering" };
    if (session === open.session) return { refused: "already_open" };
    const place = placeOfSession(root, session);
    if (place === undefined) return { refused: "unknown_session" };
    const loaded = loadSession(place, session);
    if (typeof loaded === "string") return { refused: loaded };
    const { folder, chat } = summaryOf(loaded.events);
    if (folder === undefined && chat !== true) return { refused: "unreadable_session" };
    // A chat has no folder to open (ADR-0054).
    const opensAt = chat === true ? undefined : folder;
    // The open session as this command found it; every change to it puts a new one in its place.
    const asked = open;
    let workspace: Workspace | undefined;
    let problem = "";
    try {
      if (opensAt !== undefined) workspace = await workspaceOf(opensAt);
    } catch (error) {
      problem = error instanceof Error && "code" in error ? String(error.code) : String(error);
    }
    // Read while the folder was opened, so the session open may have changed. If it did, this
    // session may have been opened meanwhile and its file read above added to: start again from
    // what is now true, so every check is made again and the file is read again.
    if (open !== asked) return openSession(session);
    // A reply may have begun in the same session, which does not put a new one in its place.
    if (open.turns.busy()) return { refused: "answering" };
    const lock = lockSession(place, session, process.pid, isRunning);
    if (lock.kind === "held") return { refused: "in_use" };
    if (lock.kind === "none") return { refused: "no_lock", detail: lock.why };
    leave(session);
    const log = createEventLog(Date.now, loaded.events);
    log.subscribe(terminal(loaded.events));
    const file = startSession(log, root, opensAt, session, loaded.keep, loaded.events.length);
    log.append(providersAvailable(choices));
    if (opensAt === undefined) log.append({ kind: "chat_opened", session });
    else if (workspace === undefined)
      log.append({ kind: "session_folder_gone", session, folder: opensAt, problem });
    else recordWorkspace(log, workspace);
    recordMoves(log);
    const name = sessionNameOf(place, session);
    const opened = log.append({
      kind: "session_started",
      session,
      file: file.file,
      resumedAfter: loaded.events.length,
      ...(loaded.lostLine ? { lostLine: true as const } : {}),
      ...(name === undefined ? {} : { name }),
    });
    closeUnfinished(log);
    askModels(log, "start");
    askAccount(log, "open");
    if (workspace !== undefined) lastFolder = workspace;
    open = {
      session,
      log,
      turns: turnsOf(log, workspace, opensAt === undefined),
      file,
      release: lock.release,
      ...(opensAt === undefined ? { chat: true as const } : { folder: opensAt }),
      ...(workspace === undefined ? {} : { workspace }),
    };
    return { accepted: opened.id };
  }

  /**
   * Closes the open session and starts a new one, as the app's start does: a
   * log of its own and no file until its first conversation (ADR-0028).
   * Accepted with the last event of the session left, which names the new one.
   */
  function newSession(): CommandOutcome {
    if (open.turns.busy()) return { refused: "answering" };
    if (open.file === undefined && open.chat !== true) return { refused: "already_new" };
    // A new session works where the last one did, or there before it if that folder is gone.
    const workspace = open.workspace ?? lastFolder;
    const session = newSessionId();
    const closed = leave(session);
    const log = createEventLog(Date.now);
    log.subscribe(terminal());
    recordStart(log, workspace);
    askModels(log, "start");
    askAccount(log, "open");
    open = {
      session,
      log,
      turns: turnsOf(log, workspace),
      folder: workspace.folder.root,
      workspace,
    };
    return { accepted: closed };
  }

  /**
   * Closes the open session and opens a new chat (ADR-0054), as a new
   * session is opened, but with no folder: `chat_opened` stands where a
   * folder's tools and rules would. Its file is under `chats/`, made with its
   * first conversation.
   */
  function newChat(): CommandOutcome {
    if (open.turns.busy()) return { refused: "answering" };
    if (open.file === undefined && open.chat === true) return { refused: "already_new" };
    const session = newSessionId();
    const closed = leave(session);
    const log = createEventLog(Date.now);
    log.subscribe(terminal());
    log.append(providersAvailable(choices));
    log.append({ kind: "chat_opened", session });
    askModels(log, "start");
    askAccount(log, "open");
    open = { session, log, turns: turnsOf(log, undefined, true), chat: true };
    return { accepted: closed };
  }

  /**
   * Chooses the folder a new session works in (ADR-0034), until its first
   * conversation fixes it: recorded, then the folder's tools and rules
   * recorded as at a start. Refused once the session has begun, while it
   * answers, and for a path that is not a folder the harness can read.
   */
  async function chooseFolder(path: string): Promise<CommandOutcome> {
    if (open.turns.busy()) return { refused: "answering" };
    if (open.chat === true) return { refused: "in_chat" };
    if (open.file !== undefined) return { refused: "already_begun" };
    if (!isAbsolute(path)) return { refused: "unusable_folder" };
    let workspace: Workspace;
    try {
      workspace = await workspaceOf(path);
    } catch {
      return { refused: "unusable_folder" };
    }
    // Read while the folder was opened, so the open session may have changed since: a reply begun,
    // a chat opened in its place, or the session begun. The checks above are made again.
    if (open.turns.busy()) return { refused: "answering" };
    if (open.chat === true) return { refused: "in_chat" };
    if (open.file !== undefined) return { refused: "already_begun" };
    const { log, session } = open;
    const chosen = log.append({
      kind: "session_folder_set",
      session,
      folder: workspace.folder.root,
    });
    recordWorkspace(log, workspace);
    recordMoves(log);
    lastFolder = workspace;
    open = { ...open, turns: turnsOf(log, workspace), folder: workspace.folder.root, workspace };
    return { accepted: chosen.id };
  }

  /**
   * Takes a saved session off the strip (the owner's choice, 2026-11-16): its
   * file moves into the archived folder. The open session is left for a new
   * one first; one another run has open is refused.
   */
  function closeSession(session: string): CommandOutcome {
    if (session === open.session) {
      const left = newSession();
      if ("refused" in left) return left;
    }
    const place = placeOfSession(root, session);
    if (place === undefined) return { refused: "unknown_session" };
    if (lockedElsewhere(place, session, process.pid, isRunning)) return { refused: "in_use" };
    const file = archiveSession(place, session);
    if (file === undefined) return { refused: "unknown_session" };
    return { accepted: open.log.append({ kind: "session_archived", session, file }).id };
  }

  /**
   * Names a saved session, open or not, or takes its name away (ADR-0057):
   * kept in a file beside its own. One another run has open is refused.
   */
  function renameSession(session: string, name: string): CommandOutcome {
    const place = placeOfSession(root, session);
    if (place === undefined) return { refused: "unknown_session" };
    if (lockedElsewhere(place, session, process.pid, isRunning)) return { refused: "in_use" };
    const named = nameSession(place, session, name);
    if (typeof named === "string") return { refused: named };
    if ("unwritable" in named) return { refused: "unwritable_name", detail: named.unwritable };
    const given = name === "" ? {} : { name };
    const { file } = named;
    return { accepted: open.log.append({ kind: "session_renamed", session, ...given, file }).id };
  }

  /**
   * Shows a session's file in the system's file manager (ADR-0033): the
   * asking is recorded at once, and what came of it under the asking, in the
   * same log, with every program that was run.
   */
  function showSessionFile(session: string): CommandOutcome {
    const place = placeOfSession(root, session);
    const file = place === undefined ? undefined : sessionFileOf(place, session);
    if (file === undefined) return { refused: "unknown_session" };
    const { log } = open;
    const asked = log.append({ kind: "file_show_asked", session, file }).id;
    void showFile(file, process.platform, (attempt) => runAttempt(attempt, kept)).then(
      ({ tries, selected }) =>
        log.append(
          selected === undefined
            ? { kind: "file_not_shown", tries }
            : { kind: "file_shown", selected, tries },
          asked,
        ),
    );
    return { accepted: asked };
  }

  /** Opens a reply's link in the system's browser (ADR-0045): the asking, then what came of it under it. */
  function openLink(address: string): CommandOutcome {
    const { log } = open;
    const asked = log.append({ kind: "link_open_asked", address }).id;
    void openAddress(address, process.platform, (attempt) => runAttempt(attempt, kept)).then(
      ({ opened, tries }) =>
        log.append({ kind: opened ? "link_opened" : "link_not_opened", tries }, asked),
    );
    return { accepted: asked };
  }

  /** Opens the open session's folder in the file manager (ADR-0033, decision 5): the asking, then what came of it under it. */
  function openSessionFolder(): CommandOutcome {
    const { log, session, folder } = open;
    // A chat has no folder to open (ADR-0054).
    if (folder === undefined) return { refused: "in_chat" };
    const asked = log.append({ kind: "folder_open_asked", session, folder }).id;
    void showFolder(folder, process.platform, (attempt) => runAttempt(attempt, kept)).then(
      ({ opened, tries }) =>
        log.append({ kind: opened ? "folder_opened" : "folder_not_opened", tries }, asked),
    );
    return { accepted: asked };
  }

  /** Records the last event of the open session, which also ends the streams that follow its log, and lets its file go. */
  function leave(next: string): EventId {
    const closed = open.log.append({ kind: "session_closed", session: open.session, next });
    open.file?.close();
    open.release?.();
    return closed.id;
  }

  /**
   * Asks every provider which models it offers, in the session's log given
   * (ADR-0029): each asking recorded, its exchange under it, then what came of
   * it. Not awaited: the answers arrive as events. Returns the askings' ids.
   */
  function askModels(log: EventLog, why: "start" | "refresh" | "settings"): EventId[] {
    const providers = [...choices, ...waiting.map(({ built }) => built)];
    return providers.map(({ provider }) => askModelsOf(log, provider, why, LIST_SECONDS).asked);
  }

  /**
   * Asks the account what has been spent this month (ADR-0056), in the log
   * given: the asking recorded, its exchange under it, then what came of it.
   * Not awaited. Nothing is asked, or recorded, without an Admin key.
   */
  function askAccount(log: EventLog, why: "open" | "refresh" | "settings"): EventId | undefined {
    const reader = account;
    if (reader === undefined) return undefined;
    const { provider } = reader;
    const asked = log.append({ kind: "account_read_asked", provider, why }).id;
    void reader
      .readMonth(new Date(), {
        signal: AbortSignal.timeout(LIST_SECONDS * 1000),
        observer: createWireRecorder(log, undefined, asked),
      })
      .then(
        (month) => log.append({ kind: "account_read", provider, ...month }, asked),
        (error: unknown) =>
          log.append({ kind: "account_not_read", provider, error: describeError(error) }, asked),
      );
    return asked;
  }

  /**
   * A waiting provider whose list came: offered from now on, its first listed
   * model its default, recorded as a new `providers_available` (ADR-0050). A
   * list with no model leaves it waiting.
   */
  function adopt(log: EventLog, provider: Provider, models: readonly ListedModel[]): void {
    const found = waiting.find(({ built }) => built.provider === provider);
    const first = models[0]?.id;
    if (found === undefined || first === undefined) return;
    waiting = waiting.filter((each) => each !== found);
    choices = [...choices, choiceOf(found.entry, first, found.built)];
    log.append(providersAvailable(choices));
  }

  /**
   * Asks one provider which models it offers, under the event given when
   * there is one: the asking's id, and a promise that settles once what came
   * of it is in the log.
   */
  function askModelsOf(
    log: EventLog,
    provider: Provider,
    why: "start" | "refresh" | "request" | "settings",
    seconds: number,
    under?: EventId,
  ): { readonly asked: EventId; readonly answered: Promise<void> } {
    const asked = log.append({ kind: "models_asked", provider: provider.name, why }, under).id;
    const answer =
      provider.listModels?.({
        signal: AbortSignal.timeout(seconds * 1000),
        observer: createWireRecorder(log, undefined, asked),
      }) ?? Promise.reject(new Error("This provider has no list of models"));
    const answered = answer.then(
      (models) => {
        log.append({ kind: "models_listed", provider: provider.name, models }, asked);
        adopt(log, provider, models);
      },
      (error: unknown) => {
        log.append(
          { kind: "models_unlisted", provider: provider.name, error: describeError(error) },
          asked,
        );
      },
    );
    return { asked, answered };
  }

  /**
   * Changes the settings file from the page (ADR-0049): the file as it is
   * now, so a hand edit is kept, with the change made; checked as the start
   * checks it; written whole; and recorded, a key only as set or cleared.
   */
  async function saveSettings(
    command: Extract<Command, { kind: "save_settings" }>,
  ): Promise<CommandOutcome> {
    if (settingsFile === undefined) return { refused: "unwritable_settings" };
    const refusal = (error: unknown): CommandOutcome => {
      if (error instanceof ConfigError)
        return { refused: "unusable_settings", detail: error.message };
      throw error;
    };
    let before: Settings;
    try {
      before = await readSettingsFile(settingsFile);
    } catch (error) {
      return refusal(error);
    }
    const after: Partial<Record<SettingName, string>> = { ...before };
    for (const name of SETTING_NAMES) {
      const value = command.set[name]?.trim();
      if (value === "") delete after[name];
      else if (value !== undefined) after[name] = value;
    }
    for (const name of command.clear) delete after[name];
    for (const name of command.keep) {
      const value = env[name]?.trim();
      if (value === undefined || value === "") {
        return { refused: "unusable_settings", detail: `${name} is not set in the environment` };
      }
      after[name] = value;
    }
    const changed = settingChanges(before, after);
    if (changed.length === 0) return { refused: "no_change" };
    let next: Config;
    try {
      // The file's values alone must pass the start's checks, whatever the environment stands over them.
      loadConfig(after);
      next = loadConfig(layered(after, env).env);
    } catch (error) {
      return refusal(error);
    }
    // No provider is taken away while a turn runs: the turn would lose it half way. A provider's name is its kind.
    const staying = new Set<string>(next.providers.map(({ kind }) => kind));
    const gone = choices.map(({ provider }) => provider.name).filter((name) => !staying.has(name));
    if (gone.length > 0 && open.turns.busy()) {
      return { refused: "provider_in_use", detail: gone.join(", ") };
    }
    try {
      await writeSettingsFile(settingsFile, after);
    } catch {
      return { refused: "unwritable_settings" };
    }
    filed = after;
    savedKeys.push(...secretsIn(after));
    const saved = open.log.append({ kind: "settings_saved", file: settingsFile, changed }).id;
    applySaved(next, changed);
    return { accepted: saved };
  }

  /**
   * Puts a save into effect at once (ADR-0049, decision 4): the providers
   * built again when a provider's settings changed, the tools made again when
   * a limit did, each recorded as a start records it. The server's port and
   * token, and the folders, wait for the next start.
   */
  function applySaved(next: Config, changed: readonly SettingChange[]): void {
    const names = new Set(changed.map(({ name }) => name));
    if (PROVIDER_SETTINGS.some((name) => names.has(name))) {
      setUp(next.providers);
      open.log.append(providersAvailable(choices));
      askModels(open.log, "settings");
    }
    if (names.has("ANTHROPIC_ADMIN_KEY") || names.has("ANTHROPIC_BASE_URL")) {
      account = accountOf(next);
      // A key just set is tried at once, so a wrong one is found while Settings is open.
      if (names.has("ANTHROPIC_ADMIN_KEY")) askAccount(open.log, "settings");
    }
    if (LIMIT_SETTINGS.some((name) => names.has(name))) {
      limits = limitsOf(next);
      for (const workspace of new Set([open.workspace, started, lastFolder])) {
        if (workspace === undefined) continue;
        workspace.tools = workspace.remake(limits);
        workspace.limits = limits;
      }
      if (open.workspace !== undefined) recordWorkspace(open.log, open.workspace);
    }
    const now = layered(filed, env).env;
    const applied = [...names].filter((name) => !NEXT_START_SETTINGS.has(name));
    inEffect = { ...inEffect, ...Object.fromEntries(applied.map((name) => [name, now[name]])) };
  }

  /**
   * Writes or deletes one of the user's prompts from the page, the only files
   * the page writes (ADR-0030, decision 14), and records it, the whole text
   * saved, in the open session's log.
   */
  function writePrompt(
    command: Extract<Command, { kind: "save_prompt" | "delete_prompt" }>,
  ): CommandOutcome {
    const { name } = command;
    try {
      if (command.kind === "save_prompt") {
        const file = savePrompt(promptsRoot, name, command.text);
        return {
          accepted: open.log.append({ kind: "prompt_saved", name, file, text: command.text }).id,
        };
      }
      const file = deletePrompt(promptsRoot, name);
      if (file === undefined) return { refused: "unknown_prompt" };
      return { accepted: open.log.append({ kind: "prompt_deleted", name, file }).id };
    } catch {
      return { refused: "unwritable_prompt" };
    }
  }

  /**
   * Writes one of the user's agents or an agent's memory, from the page
   * (ADR-0030, decision 14), and records the write whole. A definition that
   * does not fit is not written. Without a folder for them, nothing is.
   */
  function writeAgent(
    command: Extract<Command, { kind: "save_agent" | "delete_agent" | "save_memory" }>,
  ): CommandOutcome {
    const { agentsRoot, memoryRoot } = config;
    const { name } = command;
    try {
      if (command.kind === "save_memory") {
        if (memoryRoot === undefined) return { refused: "unwritable_agent" };
        if (readAgent(agentsRoot, open.folder, name) === undefined)
          return { refused: "unknown_agent" };
        const file = memoryFileOf(memoryRoot, projectFolderOf(open.folder), command);
        saveMemory(file, command.text);
        return {
          accepted: open.log.append({ kind: "memory_saved", name, file, text: command.text }).id,
        };
      }
      if (agentsRoot === undefined) return { refused: "unwritable_agent" };
      if (command.kind === "delete_agent") {
        const file = deleteAgent(agentsRoot, name);
        if (file === undefined) return { refused: "unknown_agent" };
        return { accepted: open.log.append({ kind: "agent_deleted", name, file }).id };
      }
      const { kind: _, name: __, ...fields } = command;
      const saved = saveAgent(agentsRoot, name, fields);
      if (!saved.ok) return { refused: "unusable_agent" };
      return { accepted: open.log.append({ kind: "agent_saved", agent: saved.agent }).id };
    } catch {
      return { refused: "unwritable_agent" };
    }
  }

  /**
   * A conversation just started or split, given the cache lifetime its
   * command named (ADR-0031); one that names its default, or its origin's,
   * records nothing more.
   */
  function withLifetime<T extends CommandOutcome>(outcome: T, lifetime?: CacheLifetime): T {
    if (lifetime !== undefined && "accepted" in outcome && typeof outcome.accepted === "number") {
      open.turns.setCache(lifetime, outcome.accepted);
    }
    return outcome;
  }

  // Ctrl-C asks the turn to stop, so the stop is on the record like any other.
  // With nothing to stop, or a stop already asked for, it ends the program.
  process.on("SIGINT", () => {
    if ("refused" in open.turns.cancel("interrupt")) process.exit(EXIT_INTERRUPTED);
  });

  if (!values.serve) {
    const submission = open.turns.submit(prompt, "command_line", undefined, beginSession);
    if ("refused" in submission) throw new Error("The first prompt of a run was refused");
    return exitCodeOf(await submission.finished);
  }

  /** Whether the open session's folder is gone, so nothing new runs in it; a chat has none and runs (ADR-0054). */
  const folderGone = (): boolean => open.workspace === undefined && open.chat !== true;

  function take(text: string, source: PromptSource, conversation?: EventId): CommandOutcome {
    if (folderGone()) return { refused: "folder_gone" };
    const submission = open.turns.submit(text, source, conversation, beginSession);
    if ("refused" in submission) return submission;
    // Not awaited: the reply arrives as events. An unexpected failure still ends the program.
    void submission.finished.then(exitCodeOf);
    return { accepted: submission.accepted };
  }

  const pages = await loadPages(GUI_DIRECTORY);
  const server = await startProtocolServer(
    {
      log: () => open.log,
      token,
      session: () => open.session,
      sessions: () => listEverySession(root, open.file === undefined ? undefined : open.session),
      closedSessions: () => listEveryClosedSession(root),
      prompts: () => listPrompts(promptsRoot, open.folder, fence),
      settings: settingsNow,
      agents: () =>
        listAgents(
          config.agentsRoot,
          open.folder,
          config.memoryRoot === undefined
            ? undefined
            : { root: config.memoryRoot, projectFolder: projectFolderOf(open.folder) },
        ),
      // Proposed rules are checked as the rules file is, then tried against every saved call (ADR-0027).
      tryRules(value) {
        // Against the open session's folder's own sessions: a rules file belongs to one folder.
        const checked = checkRules(value, open.workspace?.tools ?? []);
        return checked.ok
          ? { ok: true, tried: trySessions(sessionsFolderOf(root, open.folder), checked.rules) }
          : checked;
      },
      submit(command) {
        const { turns } = open;
        switch (command.kind) {
          case "prompt":
            // From the window a prompt goes to the conversation it names, started in the panel first
            // (ADR-0034, decision 4); the terminal's one-shot prompt still starts one.
            if (command.conversation === undefined) return { refused: "no_conversation_named" };
            return take(command.text, "client", command.conversation);
          case "cancel":
            return turns.cancel("client", command.conversation);
          case "fork":
            if (folderGone()) return { refused: "folder_gone" };
            if (open.chat === true && command.agent !== undefined) return { refused: "in_chat" };
            return withLifetime(
              turns.fork(
                command.after,
                command.conversation,
                command.provider,
                command.model,
                command.prompt,
                command.agent,
                command.effort,
              ),
              command.cache,
            );
          case "start":
            if (folderGone()) return { refused: "folder_gone" };
            if (open.chat === true && command.agent !== undefined) return { refused: "in_chat" };
            return withLifetime(
              open.turns.start(
                command.provider,
                command.model,
                command.prompt,
                command.agent,
                command.effort,
                beginSession,
              ),
              command.cache,
            );
          case "set_cache":
            return turns.setCache(command.lifetime, command.conversation);
          case "set_effort":
            return turns.setEffort(command.effort, command.conversation);
          case "rename_agent":
            return turns.rename(command.conversation, command.name);
          case "close_agent":
            return turns.close(command.conversation);
          case "summarize":
            if (folderGone()) return { refused: "folder_gone" };
            return turns.summarize(command.from, command.to, command.conversation);
          case "accept_summary":
            return turns.acceptSummary(command.proposal, command.text);
          case "undo_summary":
            return turns.undoSummary(command.summary, command.conversation);
          case "edit_relief":
            return turns.editRelief(command.relief, command.text, command.conversation);
          case "undo_relief":
            return turns.undoRelief(command.relief, command.conversation);
          case "pin":
          case "unpin":
            return turns.pin(command.item, command.kind === "pin", command.conversation);
          case "set_rationing":
            return turns.setRationing(
              command.on,
              command.conversation,
              command.provider,
              command.model,
            );
          case "list_models":
            return { accepted: askModels(open.log, "refresh") };
          case "read_account": {
            const asked = askAccount(open.log, "refresh");
            return asked === undefined ? { refused: "no_account_key" } : { accepted: asked };
          }
          case "save_agent":
          case "delete_agent":
          case "save_memory":
            return writeAgent(command);
          case "save_prompt":
          case "delete_prompt":
            return writePrompt(command);
          case "save_settings":
            return saveSettings(command);
          case "remove":
            return turns.remove(command.item, command.conversation);
          case "restore":
            return turns.restore(command.item, command.conversation);
          case "edit":
            return turns.edit(command.item, command.text, command.conversation);
          case "revert":
            return turns.revert(command.item, command.conversation);
          case "allow":
            return turns.allow(command.ask);
          case "deny":
            return turns.deny(command.ask, command.text);
          case "always_allow":
            return turns.alwaysAllow(command.ask, command.command);
          case "answer":
            return turns.answer(command.question, command.answers);
          case "open_session":
            return openSession(command.session);
          case "new_session":
            return newSession();
          case "new_chat":
            return newChat();
          case "close_session":
            return closeSession(command.session);
          case "rename_session":
            return renameSession(command.session, command.name);
          case "choose_folder":
            return chooseFolder(command.folder);
          case "show_in_file_manager":
            return showSessionFile(command.session);
          case "open_link":
            return openLink(command.address);
          case "open_folder":
            return openSessionFolder();
          case "reopen_session":
          case "delete_session": {
            const place = placeOfSession(root, command.session);
            const file =
              place === undefined
                ? undefined
                : command.kind === "reopen_session"
                  ? unarchiveSession(place, command.session)
                  : deleteClosedSession(place, command.session);
            if (file === undefined) return { refused: "unknown_session" };
            const kind =
              command.kind === "reopen_session" ? "session_unarchived" : "session_deleted";
            return { accepted: open.log.append({ kind, session: command.session, file }).id };
          }
        }
      },
      ...(pages === undefined ? {} : { pages }),
    },
    config.serverPort,
  ).catch((error: unknown) => {
    if (!(error instanceof Error && "code" in error && error.code === "EADDRINUSE")) throw error;
    throw new ConfigError(
      `Port ${config.serverPort} on ${LOOPBACK} is already in use. Stop the program that holds it, or change TRANSPARENTTY_SERVER_PORT.`,
    );
  });
  stderr(
    formatOpenAddress(LOOPBACK, server.port, config.serverToken === undefined ? token : undefined),
  );
  if (prompt !== "") take(prompt, "command_line");
  return new Promise<never>(() => {}); // the listener keeps the process alive until it is interrupted
}

/** What the harness works with in one folder (ADR-0034): the folder, its file tools, and its rules file. */
type Workspace = {
  readonly folder: Folder;
  /** Made with `limits`; made again, in place, when a save changes them (ADR-0049). */
  tools: readonly Tool[];
  limits: Limits;
  readonly remake: (limits: Limits) => readonly Tool[];
  readonly found: boolean;
  readonly rules: readonly Rule[];
};

/** The limits a save puts into effect at once: the tools' three, and the rounds a prompt may make. */
type Limits = {
  readonly resultChars: number;
  readonly searchSeconds: number;
  readonly commandSeconds: number;
  readonly maxRounds: number | undefined;
};

/** The account's reader, with the Admin key as its key; none when no key is set (ADR-0056). */
function accountOf({ anthropicAccount }: Config): AccountReader | undefined {
  if (anthropicAccount === undefined) return undefined;
  const { adminKey, baseUrl } = anthropicAccount;
  return new AnthropicAccountReader({
    apiKey: adminKey,
    ...(baseUrl === undefined ? {} : { baseUrl }),
  });
}

function limitsOf(config: Config): Limits {
  const { resultChars, searchSeconds, commandSeconds, maxRounds } = config;
  return { resultChars, searchSeconds, commandSeconds, maxRounds };
}

/** The settings that change a provider: built again when one is saved. */
const PROVIDER_SETTINGS: readonly SettingName[] = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_THINKING",
  "OPENAI_BASE_URL",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GEMINI_BASE_URL",
  "TRANSPARENTTY_SILENCE_SECONDS",
];

/** The limits of the tools and of a turn: the tools made again when one is saved. */
const LIMIT_SETTINGS: readonly SettingName[] = [
  "TRANSPARENTTY_MAX_ROUNDS",
  "TRANSPARENTTY_COMMAND_SECONDS",
  "TRANSPARENTTY_SEARCH_SECONDS",
  "TRANSPARENTTY_RESULT_CHARS",
];

/** The session this run has open: its log and turns, and, once it has begun, its file and its lock. */
type OpenSession = {
  readonly session: string;
  readonly log: EventLog;
  readonly turns: Turns;
  /** The folder it works in (ADR-0034), as its log records it; none for a chat. */
  readonly folder?: string;
  /** It is a chat (ADR-0054): no folder, no tools, no rules. */
  readonly chat?: true;
  /** What the harness works with there; absent when the folder is gone, and nothing new runs. */
  readonly workspace?: Workspace;
  readonly file?: SessionFile;
  readonly release?: () => void;
};

/**
 * Has a session's file follow its log: a new file, or with `keep` a saved
 * one added to after its whole lines, from the event after `after`. A write
 * that fails later is recorded, and the run goes on in memory (the owner's
 * choice, ADR-0027).
 *
 * @throws {ConfigError} when the file cannot be created or opened.
 */
function startSession(
  log: EventLog,
  sessionsRoot: string,
  projectRoot: string | undefined,
  session: string,
  keep?: number,
  after = 0,
): SessionFile {
  let opened: SessionFile;
  try {
    opened = createSessionFile(
      sessionsRoot,
      projectRoot,
      session,
      ({ code, after: last }) => {
        log.append({ kind: "session_write_failed", session, code, after: last });
      },
      keep,
    );
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : String(error);
    throw new ConfigError(
      `The session's file cannot be written under ${sessionsRoot} (${code}). Set TRANSPARENTTY_SESSIONS_DIR to a folder you can write.`,
    );
  }
  opened.follow(log, after);
  return opened;
}

/** The name of a project's place among the sessions and memories; none for a chat (ADR-0054). */
function projectFolderOf(folder: string | undefined): string | undefined {
  return folder === undefined ? undefined : projectFolderName(folder);
}

/** Whether a process of that id is running: the system answers a signal of 0 without sending one. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it runs, as someone else.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/** The provider a configuration describes, and the reader of its requests for the Context panel. */
function build(config: ProviderConfig): { provider: Provider; reader: RequestReader } {
  switch (config.kind) {
    case "anthropic": {
      // Through the official SDK (ADR-0041); the body is still the shared builder's, so the reader is too.
      const { apiKey, baseUrl, thinkingDisplay } = config;
      return {
        provider: new AnthropicSdkProvider(
          { apiKey, ...(baseUrl === undefined ? {} : { baseUrl }) },
          { thinking: thinkingDisplay },
        ),
        reader: outlineMessagesRequest,
      };
    }
    case "openai-compatible": {
      const { baseUrl, apiKey } = config;
      const client = new OpenAiCompatibleClient({
        baseUrl,
        ...(apiKey === undefined ? {} : { apiKey }),
        userAgent: `${program.name}/${program.version}`,
      });
      return { provider: new OpenAiCompatibleProvider(client), reader: outlineChatRequest };
    }
    case "gemini": {
      const { apiKey, baseUrl } = config;
      const client = new GeminiClient({
        apiKey,
        baseUrl,
        userAgent: `${program.name}/${program.version}`,
      });
      return { provider: new GeminiProvider(client), reader: outlineInteractionsRequest };
    }
  }
}

/** What a turn's end means for the process: 0, stopped on request, a failed call, or a bug, which is thrown to be seen in full. */
function exitCodeOf(end: TurnEnd): number {
  if (end.completed) return 0;
  if ("cancelled" in end) return EXIT_INTERRUPTED;
  if (isCallFailure(end.error)) return EXIT_FAILED;
  throw end.error; // a bug
}

/** A failure of the call that is expected to happen sometimes, and that the log has already shown. */
function isCallFailure(error: unknown): boolean {
  return (
    error instanceof NetworkError ||
    error instanceof SilenceError ||
    error instanceof ApiError ||
    error instanceof MalformedResponseError ||
    error instanceof MalformedChunkError ||
    error instanceof MalformedEventError ||
    error instanceof UnsendableRequestError ||
    error instanceof StreamProtocolError
  );
}

/** Turns a wrong invocation or configuration into a message; anything else is a bug and propagates. */
function report(error: unknown): number {
  if (error instanceof ConfigError) {
    stderr(`${error.message}\n`);
    return EXIT_USAGE;
  }
  if (
    error instanceof TypeError &&
    "code" in error &&
    String(error.code).startsWith("ERR_PARSE_ARGS")
  ) {
    stderr(`${error.message}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  throw error;
}

try {
  process.exitCode = await main(process.argv.slice(2), process.env);
} catch (error) {
  process.exitCode = report(error);
}

/**
 * The environment a command runs with, and the names left out of it, sorted:
 * the program's own settings, its keys and its token among them, which no
 * command it runs may see.
 */
function commandEnvironment(env: Environment): {
  readonly kept: Record<string, string>;
  readonly withheld: string[];
} {
  // Here rather than beside the function: `main` runs before the module's later constants exist.
  const WITHHELD = /^(ANTHROPIC_|OPENAI_|GEMINI_|TRANSPARENTTY_)/;
  const kept: Record<string, string> = {};
  const withheld: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (WITHHELD.test(name)) withheld.push(name);
    else kept[name] = value;
  }
  return { kept, withheld: withheld.sort() };
}
