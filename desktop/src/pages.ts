/**
 * The window's own two pages (ADR-0033): one while the agent starts, one when
 * it has stopped, saying how and showing what it printed, so nothing is
 * hidden. Plain HTML as data addresses, in the system's own colours.
 */

import type { Ended, Readiness } from "./agent.ts";

/** Shown while the agent starts in `folder`. */
export function startingPage(folder: string): string {
  return page("Starting", `<p>Starting the agent in <code>${escapeHtml(folder)}</code>…</p>`);
}

/** Shown when the agent has stopped: why, in words, and the last lines it printed. */
export function stoppedPage(why: string, lines: readonly string[]): string {
  const printed =
    lines.length === 0
      ? "<p>It printed nothing.</p>"
      : `<p>Its last lines:</p><pre>${escapeHtml(lines.join("\n"))}</pre>`;
  return page("The agent stopped", `<p class="why">${escapeHtml(why)}</p>${printed}`);
}

/** Why the agent is gone, from how waiting for it ended and how it ended. */
export function stoppedText(
  readiness: Readiness,
  ended: Ended | undefined,
  lastTry?: string,
): string {
  if (readiness === "timeout") {
    const tried = lastTry === undefined ? "" : ` The last try to reach it failed: ${lastTry}.`;
    return `The agent didn't answer within 20 seconds, so it was stopped.${tried}`;
  }
  const how =
    ended?.problem !== undefined
      ? `couldn't start (${ended.problem})`
      : ended?.signal !== undefined
        ? `was ended by ${ended.signal}`
        : `exited with code ${ended?.code ?? "unknown"}`;
  return readiness === "ready"
    ? `The agent stopped: it ${how}. Close the window and open it again to start it again.`
    : `The agent stopped before it was ready: it ${how}.`;
}

function page(title: string, body: string): string {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>:root{color-scheme:light dark;font:14px/1.5 system-ui,sans-serif}body{margin:24px;background:Canvas;color:CanvasText}pre{padding:12px;border:1px solid GrayText;border-radius:6px;white-space:pre-wrap;font:12px/1.5 ui-monospace,monospace}.why{font-weight:600}</style></head><body>${body}</body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
}
