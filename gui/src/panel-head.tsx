import { useId, useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import {
  LIMIT_CHOICES,
  type Limit,
  type ListPanelId,
  type RecordingPanelId,
  savedLimit,
  savedRecording,
  saveLimit,
  saveRecording,
} from "./panel-prefs.ts";
import { type Recording, recordingFrom, startRecording, stopRecording } from "./recording.ts";
import { useSession } from "./session.ts";
import {
  LIMIT_LABEL,
  limitText,
  RECORDING_OFF_TEXT,
  RECORDING_OFF_TITLE,
  RECORDING_ON_TEXT,
  RECORDING_ON_TITLE,
} from "./text.ts";

/**
 * A panel's recording (ADR-0051): on or off as the window kept it, and what it
 * recorded since it opened. `toggle` stops recording after `upTo`, the last
 * event the panel drew, keeping `current`, what it holds now; or records again
 * from the log's last event.
 */
export function useRecording<Entry>(panel: RecordingPanelId): {
  readonly recording: Recording<Entry>;
  readonly toggle: (upTo: EventId, current: readonly Entry[]) => void;
} {
  const { store, preferences } = useSession();
  const [recording, setRecording] = useState(() =>
    recordingFrom<Entry>(savedRecording(preferences, panel)),
  );
  const toggle = (upTo: EventId, current: readonly Entry[]): void => {
    const next = recording.on
      ? stopRecording(recording, upTo, current)
      : startRecording(recording, store.lastId());
    setRecording(next);
    saveRecording(preferences, panel, next.on);
  };
  return { recording, toggle };
}

/** How many of a list's newest rows are drawn, as the window kept it. */
export function useLimit(panel: ListPanelId): [Limit, (limit: Limit) => void] {
  const { preferences } = useSession();
  const [limit, setLimit] = useState(() => savedLimit(preferences, panel));
  return [
    limit,
    (chosen) => {
      setLimit(chosen);
      saveLimit(preferences, panel, chosen);
    },
  ];
}

/** The switch: pressed while the panel records. */
export function RecordingSwitch({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className={on ? "toggle recording" : "toggle recording off"}
      aria-pressed={on}
      title={on ? RECORDING_ON_TITLE : RECORDING_OFF_TITLE}
      onClick={onToggle}
    >
      {on ? RECORDING_ON_TEXT : RECORDING_OFF_TEXT}
    </button>
  );
}

/** "Show newest 1,000 ▾", with the choices the list offers. */
export function LimitPicker(props: {
  panel: ListPanelId;
  limit: Limit;
  choose: (limit: Limit) => void;
}) {
  const id = useId();
  const choices = LIMIT_CHOICES[props.panel];
  return (
    <span className="limit">
      <label htmlFor={id}>{LIMIT_LABEL}</label>
      <select
        id={id}
        value={String(props.limit)}
        onChange={(event) => {
          const chosen = choices.find((choice) => String(choice) === event.target.value);
          if (chosen !== undefined) props.choose(chosen);
        }}
      >
        {choices.map((choice) => (
          <option key={String(choice)} value={String(choice)}>
            {limitText(choice)}
          </option>
        ))}
      </select>
    </span>
  );
}
