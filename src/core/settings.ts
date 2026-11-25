/**
 * The settings a user can set (ADR-0049), and how the page is told of them.
 * The settings file and the environment are read outside the core; this
 * names what they may hold and decides what of it the page may see.
 */

import type { Secret } from "./mask.ts";

/**
 * Every setting the settings file may hold, by the environment's names, in
 * the page's groups: providers, limits and folders. The profiles folder's old
 * name, `TRANSPARENTTY_AGENTS_DIR`, is read from the environment alone, and
 * so are `ANTHROPIC_MODEL`, `OPENAI_MODEL` and `GEMINI_MODEL`, since a model
 * is chosen in the Session panel from its provider's list (ADR-0050), and the
 * local server's `TRANSPARENTTY_SERVER_PORT` and `TRANSPARENTTY_SERVER_TOKEN`,
 * which the window sets at each start (ADR-0049, decision 3, as amended).
 */
export const SETTING_NAMES = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_THINKING",
  "ANTHROPIC_ADMIN_KEY",
  "OPENAI_BASE_URL",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GEMINI_BASE_URL",
  "TRANSPARENTTY_MAX_ROUNDS",
  "TRANSPARENTTY_SILENCE_SECONDS",
  "TRANSPARENTTY_COMMAND_SECONDS",
  "TRANSPARENTTY_SEARCH_SECONDS",
  "TRANSPARENTTY_RESULT_CHARS",
  "TRANSPARENTTY_SESSIONS_DIR",
  "TRANSPARENTTY_PROMPTS_DIR",
  "TRANSPARENTTY_PROFILES_DIR",
  "TRANSPARENTTY_MEMORY_DIR",
] as const;

export type SettingName = (typeof SETTING_NAMES)[number];

/** The settings whose value is a secret: never sent to the page, never in the log (ADR-0049, decision 9). */
export const SECRET_SETTINGS: ReadonlySet<SettingName> = new Set([
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_ADMIN_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
]);

/**
 * Every secret setting's value in each of these, the environment and the
 * settings file, under its name: masked in every result whether it is in
 * effect or not, since a command may read the file, or a `.env`, whose key
 * the environment stands over (ADR-0049, decision 9).
 */
export function secretsIn(
  ...layers: readonly Readonly<Record<string, string | undefined>>[]
): Secret[] {
  return layers.flatMap((values) =>
    [...SECRET_SETTINGS].flatMap((name) => {
      const value = values[name]?.trim();
      return value === undefined || value === "" ? [] : [{ name, value }];
    }),
  );
}

/**
 * The settings a save does not put into effect at once (ADR-0049, decision
 * 5): open sessions hold files in the folders. They count from the next start.
 */
export const NEXT_START_SETTINGS: ReadonlySet<SettingName> = new Set([
  "TRANSPARENTTY_SESSIONS_DIR",
  "TRANSPARENTTY_PROMPTS_DIR",
  "TRANSPARENTTY_PROFILES_DIR",
  "TRANSPARENTTY_MEMORY_DIR",
]);

/** A key this long or longer shows its last four characters; four of a shorter one would give too much away. */
const SHOWS_ENDS_FROM = 16;

/** Where a setting's value comes from: the environment over the file, or neither. */
export type SettingSource = "environment" | "file" | "default";

/** One setting as the page is told of it. */
export type ListedSetting = {
  readonly name: SettingName;
  readonly source: SettingSource;
  /** Its value as set, or else its default when that is one value. Never a secret's. */
  readonly value?: string;
  /** Present for a secret, whose value is never sent. */
  readonly secret?: true;
  /** A secret's last four characters, when it is set and long enough. */
  readonly ends?: string;
  /** The settings file holds a value for it, which the environment's may stand over. */
  readonly filed?: true;
  /** Saved since the agent started, and not in effect until it starts again. */
  readonly pending?: true;
};

/** One setting a save changed, as the log keeps it: a secret only as set or cleared (ADR-0049, decision 9). */
export type SettingChange =
  | { readonly name: SettingName; readonly value: string }
  | { readonly name: SettingName; readonly cleared: true }
  | { readonly name: SettingName; readonly secret: "set" | "cleared" };

/** What the file held before a save and holds after it, setting by setting, in the page's order. */
export function settingChanges(
  before: Readonly<Partial<Record<SettingName, string>>>,
  after: Readonly<Partial<Record<SettingName, string>>>,
): readonly SettingChange[] {
  return SETTING_NAMES.flatMap((name): SettingChange[] => {
    const value = after[name];
    if (before[name] === value) return [];
    if (SECRET_SETTINGS.has(name))
      return [{ name, secret: value === undefined ? "cleared" : "set" }];
    return [value === undefined ? { name, cleared: true } : { name, value }];
  });
}

/** What `GET /settings` answers: the file the settings are kept in, and every setting in the page's order. */
export type SettingsListing = {
  readonly file?: string;
  readonly settings: readonly ListedSetting[];
};

/**
 * Every setting as the page may see it: each one's value where it is set
 * or has a default of one value, and where it comes from. A secret is told
 * only as set or not, with its last four characters when it is long enough.
 */
export function listSettings(given: {
  /** The environment with the settings file under it, as it stands now. */
  readonly values: Readonly<Record<string, string | undefined>>;
  readonly sources: ReadonlyMap<SettingName, "environment" | "file">;
  readonly defaults: Readonly<Partial<Record<SettingName, string>>>;
  readonly file?: string;
  /** What the file holds now. Without it, nothing is marked as in the file. */
  readonly filed?: Readonly<Partial<Record<SettingName, string>>>;
  /** The values the agent started with. Without it, nothing is marked as waiting for a start. */
  readonly inEffect?: Readonly<Record<string, string | undefined>>;
}): SettingsListing {
  const settings = SETTING_NAMES.map((name): ListedSetting => {
    const source = given.sources.get(name) ?? "default";
    const set = source === "default" ? undefined : given.values[name]?.trim();
    const marks = {
      ...(given.filed?.[name] === undefined ? {} : { filed: true as const }),
      ...(given.inEffect !== undefined && unlessBlank(given.inEffect[name]) !== set
        ? { pending: true as const }
        : {}),
    };
    if (SECRET_SETTINGS.has(name)) {
      const ends = set !== undefined && set.length >= SHOWS_ENDS_FROM ? set.slice(-4) : undefined;
      return { name, source, secret: true, ...(ends === undefined ? {} : { ends }), ...marks };
    }
    const value = set ?? given.defaults[name];
    return { name, source, ...(value === undefined ? {} : { value }), ...marks };
  });
  return { ...(given.file === undefined ? {} : { file: given.file }), settings };
}

/** A value, with a blank one counted as none, as the configuration reads it. */
function unlessBlank(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === "" ? undefined : trimmed;
}
