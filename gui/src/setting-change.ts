import { SETTING_NAMES, type SettingName } from "../../src/core/settings.ts";
import type { SettingEdits } from "./settings.ts";

/** A change of the settings file the sheet asks for (ADR-0049). */
export type SettingsChange = {
  readonly set?: Partial<Record<SettingName, string>>;
  readonly clear?: readonly SettingName[];
  readonly keep?: readonly SettingName[];
};

/**
 * What is still typed once the agent took a change. A Save sends every field
 * that changed, so nothing typed is left. Clear and Keep act on one setting
 * at once, so only that setting's field gives up what was typed in it; the
 * others keep theirs until Save.
 */
export function editsAfter(edits: SettingEdits, change: SettingsChange): SettingEdits {
  if (change.set !== undefined) return {};
  const done = new Set<SettingName>([...(change.clear ?? []), ...(change.keep ?? [])]);
  const left: Partial<Record<SettingName, string>> = {};
  for (const name of SETTING_NAMES) {
    const typed = edits[name];
    if (typed !== undefined && !done.has(name)) left[name] = typed;
  }
  return left;
}
