import { useEffect, useState } from "react";
import type { SettingsListing } from "../../src/core/settings.ts";
import { fetchSettings } from "./connection.ts";
import { useSession } from "./session.ts";
import {
  SETTING_GROUPS,
  SETTING_LABELS,
  SETTING_SOURCES,
  SETTINGS_LOADING_TEXT,
  settingsFileText,
  settingTitleText,
  settingValueText,
} from "./text.ts";

/**
 * The Settings sheet (ADR-0049), read only for now: every setting in its
 * group, its value and where that comes from, a secret only as set or not.
 * It shows what the agent started with, read when the sheet opens. In WPF
 * terms, a read-only property grid over the run's configuration.
 */
export function SettingsPanel() {
  const { token } = useSession();
  const [read, setRead] = useState<{ listing?: SettingsListing; problem?: string }>({});
  useEffect(() => {
    let gone = false;
    void fetchSettings(token).then((result) => {
      if (!gone) setRead(result.ok ? { listing: result.listing } : { problem: result.problem });
    });
    return () => {
      gone = true;
    };
  }, [token]);

  const { listing, problem } = read;
  if (problem !== undefined) return <p className="problem pad">{problem}</p>;
  if (listing === undefined) return <p className="empty pad">{SETTINGS_LOADING_TEXT}</p>;
  const byName = new Map(listing.settings.map((setting) => [setting.name, setting]));
  return (
    <div className="settingsheet">
      {SETTING_GROUPS.map(({ heading, names }) => (
        <section key={heading} aria-label={heading}>
          <h3>{heading}</h3>
          <dl>
            {names.map((name) => {
              const setting = byName.get(name);
              if (setting === undefined) return null;
              return (
                <div
                  key={name}
                  className={`setting from-${setting.source}`}
                  title={settingTitleText(setting)}
                >
                  <dt className="settinglabel">{SETTING_LABELS[name]}</dt>
                  <dd className="settingshown">
                    <span className="value">{settingValueText(setting)}</span>
                    <span className="source">{SETTING_SOURCES[setting.source]}</span>
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
      <p className="note">{settingsFileText(listing.file)}</p>
    </div>
  );
}
