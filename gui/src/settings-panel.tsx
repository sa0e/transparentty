import { useEffect, useState } from "react";
import type { ListedSetting, SettingName, SettingsListing } from "../../src/core/settings.ts";
import { fetchSettings, sendCommand } from "./connection.ts";
import { useSession } from "./session.ts";
import {
  applySettingsSaveEvent,
  fieldValueOf,
  type SettingEdits,
  valuesToSave,
} from "./settings.ts";
import {
  ALSO_FILED_TEXT,
  CLEAR_SETTING_TEXT,
  KEEP_SETTING_TEXT,
  PENDING_SETTING_TEXT,
  SAVE_SETTINGS_TEXT,
  SETTING_GROUPS,
  SETTING_LABELS,
  SETTING_SOURCES,
  SETTINGS_LOADING_TEXT,
  SETTINGS_SAVED_TEXT,
  settingsFileText,
  settingTitleText,
  settingValueText,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/** A change of the settings file the sheet asks for (ADR-0049). */
type Change = {
  readonly set?: Partial<Record<SettingName, string>>;
  readonly clear?: readonly SettingName[];
  readonly keep?: readonly SettingName[];
};

/**
 * The Settings sheet (ADR-0049): every setting in its group, its value and
 * where that comes from, a secret only as set or not. Typed values go with
 * Save; Clear and Keep act at once. Each save is a command the agent checks,
 * writes and records; the sheet reads the settings again after every save the
 * log records. In WPF terms, a property grid over the settings file.
 */
export function SettingsPanel() {
  const { store, token } = useSession();
  const saves = useFold(store, applySettingsSaveEvent, 0);
  const [read, setRead] = useState<{ listing?: SettingsListing; problem?: string }>({});
  const [edits, setEdits] = useState<SettingEdits>({});
  const [said, setSaid] = useState<{ problem?: string; saved?: true }>({});
  // Read when the sheet opens, and again after every save the log records.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the count of saves is what asks for a new read.
  useEffect(() => {
    let gone = false;
    void fetchSettings(token).then((result) => {
      if (!gone) setRead(result.ok ? { listing: result.listing } : { problem: result.problem });
    });
    return () => {
      gone = true;
    };
  }, [token, saves]);

  async function send(change: Change): Promise<void> {
    const { set = {}, clear = [], keep = [] } = change;
    const result = await sendCommand(token, { kind: "save_settings", set, clear, keep });
    setSaid(result.ok ? { saved: true } : { problem: result.problem });
    if (result.ok) setEdits({});
  }

  const { listing, problem } = read;
  if (problem !== undefined) return <p className="problem pad">{problem}</p>;
  if (listing === undefined) return <p className="empty pad">{SETTINGS_LOADING_TEXT}</p>;
  const byName = new Map(listing.settings.map((setting) => [setting.name, setting]));
  const toSave = valuesToSave(listing.settings, edits);
  return (
    <div className="settingsheet">
      {SETTING_GROUPS.map(({ heading, note, about, names }) => (
        <section key={heading} aria-label={heading}>
          <h3>
            {heading}
            {note !== undefined && <span className="note"> · {note}</span>}
          </h3>
          {about !== undefined && <p className="note">{about}</p>}
          <dl>
            {names.map((name) => {
              const setting = byName.get(name);
              return setting === undefined ? null : (
                <SettingRow
                  key={name}
                  setting={setting}
                  typed={edits[name]}
                  type={(text) => setEdits({ ...edits, [name]: text })}
                  send={(change) => void send(change)}
                />
              );
            })}
          </dl>
        </section>
      ))}
      <div className="settingsave">
        <button
          type="button"
          className="settingbutton"
          disabled={Object.keys(toSave).length === 0}
          onClick={() => void send({ set: toSave })}
        >
          {SAVE_SETTINGS_TEXT}
        </button>
        {said.problem !== undefined && <p className="problem">{said.problem}</p>}
        {said.saved === true && <p className="note">{SETTINGS_SAVED_TEXT}</p>}
      </div>
      <p className="note">{settingsFileText(listing.file)}</p>
    </div>
  );
}

/**
 * One setting: its label; its field, or its value locked when the
 * environment's stands over the file; where it comes from; and Clear or Keep.
 */
function SettingRow(props: {
  setting: ListedSetting;
  typed: string | undefined;
  type: (text: string) => void;
  send: (change: Change) => void;
}) {
  const { setting, typed, type, send } = props;
  const { name, source } = setting;
  const label = SETTING_LABELS[name];
  const field =
    source === "environment" ? (
      <span className="value">{settingValueText(setting)}</span>
    ) : (
      <input
        type={setting.secret === true ? "password" : "text"}
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        placeholder={settingValueText(setting)}
        value={typed ?? fieldValueOf(setting)}
        onChange={(event) => type(event.target.value)}
      />
    );
  const action =
    source === "environment" ? (
      setting.filed === true ? (
        <span className="source">{ALSO_FILED_TEXT}</span>
      ) : (
        <button type="button" className="settingbutton" onClick={() => send({ keep: [name] })}>
          {KEEP_SETTING_TEXT}
        </button>
      )
    ) : setting.filed === true ? (
      <button type="button" className="settingbutton" onClick={() => send({ clear: [name] })}>
        {CLEAR_SETTING_TEXT}
      </button>
    ) : null;
  return (
    <div className={`setting from-${source}`} title={settingTitleText(setting)}>
      <dt className="settinglabel">{label}</dt>
      <dd className="settingshown">
        {field}
        <span className="source">
          {setting.pending === true ? PENDING_SETTING_TEXT : SETTING_SOURCES[source]}
        </span>
        {action}
      </dd>
    </div>
  );
}
