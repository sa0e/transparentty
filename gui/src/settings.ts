import type { AgentEvent } from "../../src/core/agent-event.ts";
import type { ListedSetting, SettingName } from "../../src/core/settings.ts";

/** What the reader typed into the sheet, by setting, not yet saved. */
export type SettingEdits = Readonly<Partial<Record<SettingName, string>>>;

/** How many saves of the settings the log records: each one asks the sheet to read them again. */
export function applySettingsSaveEvent(count: number, event: AgentEvent): number {
  return event.kind === "settings_saved" ? count + 1 : count;
}

/** What a setting's field starts with: the file's value; empty when it has none, and always for a secret. */
export function fieldValueOf(setting: ListedSetting): string {
  return setting.secret !== true && setting.source === "file" ? (setting.value ?? "") : "";
}

/**
 * The values to send for what was typed: a field changed from what it
 * started with, an emptied one taking its setting out of the file. A
 * secret's empty field means "leave it", so it is not sent.
 */
export function valuesToSave(
  settings: readonly ListedSetting[],
  edits: SettingEdits,
): Partial<Record<SettingName, string>> {
  const values: Partial<Record<SettingName, string>> = {};
  for (const setting of settings) {
    const typed = edits[setting.name];
    if (typed === undefined || typed.trim() === fieldValueOf(setting)) continue;
    if (setting.secret === true && typed.trim() === "") continue;
    values[setting.name] = typed;
  }
  return values;
}
