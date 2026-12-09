/**
 * The desktop window (ADR-0033): Electron around the agent as it is. It finds
 * the folder the agent works in, the owner's choice and remembered, starts
 * the agent there, waits until it answers, and opens a window on its page,
 * which is one more client of the local protocol. Closing the window stops
 * the agent. The page gets no Node and cannot leave the agent's address.
 */

import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, session, type WebContents } from "electron";
import { agentSpec, failureOf, findBun, type RunningAgent, startAgent } from "./agent.ts";
import { APP_ID, windowIconOf } from "./entry.ts";
import { staysOnAgent } from "./navigation.ts";
import { startingPage, stoppedPage, stoppedText } from "./pages.ts";
import { readSettings, writeSettings } from "./settings.ts";
import { shortcutOf } from "./shortcuts.ts";

/** The repository this shell sits in: `desktop/dist/main.js` is two folders down. */
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const LOOPBACK = "127.0.0.1";
/** The bridge the page gets, built beside this file; Electron runs a sandboxed one only as CommonJS. */
const PRELOAD = join(dirname(fileURLToPath(import.meta.url)), "preload.cjs");
/** The window's icon on Windows, whose taskbar shows Electron's without it; Linux takes the entry's. */
const ICON = windowIconOf(process.platform, REPO);

app.setPath("userData", join(app.getPath("appData"), "transparentty"));
// The window's application ID, which the desktop matches to the app-menu entry (increment 4): on Wayland its
// desktop name, on Windows the ID the taskbar groups by (ADR-0058). Each call is the one system's alone.
if (process.platform === "linux") app.setDesktopName(APP_ID);
if (process.platform === "win32") app.setAppUserModelId(APP_ID);
const SETTINGS = join(app.getPath("userData"), "desktop.json");

let agent: RunningAgent | undefined;
let window: BrowserWindow | undefined;

/** Whether nothing listens on `port` on loopback yet. */
function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, LOOPBACK, () => server.close(() => resolve(true)));
  });
}

/** A port the system says is free now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, LOOPBACK, () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address !== null ? resolve(address.port) : reject(),
      );
    });
  });
}

async function askFolder(): Promise<string | undefined> {
  const chosen = await dialog.showOpenDialog({
    title: "Which folder should the agent work in?",
    properties: ["openDirectory", "createDirectory"],
  });
  return chosen.canceled ? undefined : chosen.filePaths[0];
}

/**
 * The window, with no title bar of the system's (increment 3b): the page's bar
 * moves it and draws its buttons, which reach the shell through the bridge.
 * Its page stays on the agent at `address`: scheme, host and port.
 */
function openWindow(address: string): BrowserWindow {
  const opened = new BrowserWindow({
    width: 1400,
    height: 900,
    frame: false,
    autoHideMenuBar: true,
    ...(ICON === undefined ? {} : { icon: ICON }),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: PRELOAD,
    },
  });
  // The title names the folder, whatever the page calls itself; the taskbar and Alt+Tab show it.
  opened.on("page-title-updated", (event) => event.preventDefault());
  opened.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  opened.webContents.on("will-navigate", (event, url) => {
    if (!staysOnAgent(url, address)) event.preventDefault();
  });
  opened.webContents.on("before-input-event", (event, input) => {
    const wanted = shortcutOf(input);
    if (wanted === undefined) return;
    event.preventDefault();
    if (wanted === "reload") opened.webContents.reload();
    else opened.webContents.toggleDevTools();
  });
  const tell = (): void => opened.webContents.send("window:maximized", opened.isMaximized());
  opened.on("maximize", tell);
  opened.on("unmaximize", tell);
  opened.on("closed", () => {
    window = undefined;
  });
  return opened;
}

/** The window a message came from, when it is ours; any other sender is not answered. */
function windowOf(event: { readonly sender: WebContents }): BrowserWindow | undefined {
  return window !== undefined && event.sender === window.webContents ? window : undefined;
}

ipcMain.on("window:minimize", (event) => windowOf(event)?.minimize());
ipcMain.on("window:close", (event) => windowOf(event)?.close());
// The Session panel's Change…: the system's folder dialog, its answer handed back to the page,
// which sends it to the harness as a command the log records.
ipcMain.handle("window:choose-folder", (event) =>
  windowOf(event) === undefined ? undefined : askFolder(),
);
ipcMain.on("window:toggle-maximize", (event) => {
  const shown = windowOf(event);
  if (shown?.isMaximized()) shown.unmaximize();
  else shown?.maximize();
});
ipcMain.on("window:ask-maximized", (event) => {
  const shown = windowOf(event);
  shown?.webContents.send("window:maximized", shown.isMaximized());
});

/**
 * Starts the harness, on the remembered port when it is free, and shows its
 * page once it answers. It starts in the user's home folder: each session
 * has its own folder, chosen in its Session panel (ADR-0034), and a new one
 * takes the folder of the session used last.
 */
async function run(): Promise<void> {
  const folder = homedir();
  const settings = readSettings(SETTINGS);
  const port =
    settings.port !== undefined && (await portIsFree(settings.port))
      ? settings.port
      : await freePort();
  try {
    writeSettings(SETTINGS, { port });
  } catch (error) {
    // Saving the port is a convenience: the window opens on it all the same.
    console.error(
      `The window's settings were not saved, so the next start may use another port: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const address = `http://${LOOPBACK}:${port}/`;
  const shown = window ?? openWindow(address);
  window = shown;
  shown.setTitle("transparentty");
  await shown.loadURL(startingPage());

  const bun = findBun(process.env);
  if (bun === undefined) {
    const where = process.platform === "win32" ? "%USERPROFILE%\\.bun\\bin" : "~/.bun/bin";
    await shown.loadURL(stoppedPage(`Bun was not found on the PATH or in ${where}.`, []));
    return;
  }
  const token = randomBytes(32).toString("base64url");
  // Each try has its own limit, and why the last one failed is kept for the page that says so.
  let lastTry: string | undefined;
  const started = startAgent(
    agentSpec({ repo: REPO, folder, port, token, bun, env: process.env }),
    () =>
      fetch(address, { signal: AbortSignal.timeout(2000) }).then(
        () => true,
        (error: unknown) => {
          lastTry = failureOf(error);
          return false;
        },
      ),
  );
  agent = started;
  const readiness = await started.ready;
  if (readiness === "timeout") await started.stop();
  if (readiness === "ready") await shown.loadURL(`${address}#token=${token}`);
  const ended = await started.ended;
  // A harness stopped on purpose, to quit, says nothing.
  if (agent === started && window !== undefined && !window.isDestroyed()) {
    await window.loadURL(stoppedPage(stoppedText(readiness, ended, lastTry), started.lines()));
  }
}

app.whenReady().then(async () => {
  // Only clipboard writes are granted, which the Rules panel's Copy needs.
  session.defaultSession.setPermissionRequestHandler((_contents, permission, grant) =>
    grant(permission === "clipboard-sanitized-write"),
  );
  // A window without a frame shows no menu bar on Linux; what it held is kept as keys (`shortcuts.ts`).
  Menu.setApplicationMenu(null);
  await run();
});

app.on("window-all-closed", () => app.quit());

// Quitting waits for the agent to stop, so its session's lock is given back. Ended with
// `exit`: a second `quit` after a signal's quit was cancelled was seen to do nothing.
app.on("will-quit", (event) => {
  const leaving = agent;
  if (leaving === undefined) return;
  event.preventDefault();
  agent = undefined;
  void leaving.stop().finally(() => app.exit(0));
});

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => app.quit());
