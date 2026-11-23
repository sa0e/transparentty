import { useEffect, useState } from "react";
import type { DesktopBridge } from "./desktop.ts";
import {
  CLOSE_WINDOW_LABEL,
  MAXIMIZE_WINDOW_LABEL,
  MINIMIZE_WINDOW_LABEL,
  RESTORE_WINDOW_LABEL,
} from "./text.ts";

/**
 * The window's own buttons, at the end of the bar in the desktop window
 * (ADR-0033, increment 3b), where the system's title bar had them. Each asks
 * the shell through its bridge; maximize turns into restore while maximized.
 */
export function WindowButtons({ desktop }: { desktop: DesktopBridge }) {
  const [maximized, setMaximized] = useState(false);
  // What onMaximized gives back stops it listening, so the effect's cleanup is that function.
  useEffect(() => desktop.onMaximized(setMaximized), [desktop]);
  const middle = maximized ? RESTORE_WINDOW_LABEL : MAXIMIZE_WINDOW_LABEL;
  return (
    <div className="window-buttons">
      <button
        type="button"
        aria-label={MINIMIZE_WINDOW_LABEL}
        title={MINIMIZE_WINDOW_LABEL}
        onClick={desktop.minimize}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M1 5h8" />
        </svg>
      </button>
      <button type="button" aria-label={middle} title={middle} onClick={desktop.toggleMaximize}>
        <svg viewBox="0 0 10 10" aria-hidden="true">
          {maximized ? <path d="M1 3h6v6H1zM3 3V1h6v6H7" /> : <path d="M1 1h8v8H1z" />}
        </svg>
      </button>
      <button
        type="button"
        className="close"
        aria-label={CLOSE_WINDOW_LABEL}
        title={CLOSE_WINDOW_LABEL}
        onClick={desktop.close}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M1 1l8 8M9 1l-8 8" />
        </svg>
      </button>
    </div>
  );
}
