/**
 * `bun run desktop:install` (ADR-0033, increment 4, the owner's choice of a
 * one-time command): adds transparentty to the app menu, starting the window
 * from this checkout, and says which two files it wrote. Run it again after
 * moving the checkout; delete those two files to take the entry away.
 */

import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dataHomeOf, installEntry } from "./entry.ts";

const repo = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const dataHome = dataHomeOf(process.env);
if (dataHome === undefined) {
  console.error(
    "Neither XDG_DATA_HOME nor HOME is set, so there is no data folder to add the entry to.",
  );
  process.exit(1);
}
// Bun runs this script, so its own path is the one the entry names.
const files = installEntry(dataHome, {
  repo,
  bun: process.execPath,
  iconSource: join(repo, "desktop", "icon.svg"),
});
// The desktop notices a new entry by itself; where this tool exists, it notices at once.
// It reads every entry in the folder, so a named pipe among them would hold it: it gets a limit.
spawnSync("update-desktop-database", [join(dataHome, "applications")], {
  stdio: "ignore",
  timeout: 10_000,
});
console.log(
  `Added transparentty to the app menu, starting the window from ${repo}:\n  ${files.entry}\n  ${files.icon}\nTo take it away, delete those two files.`,
);
