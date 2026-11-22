import { type FunctionComponent, type KeyboardEvent, type PointerEvent, useState } from "react";
import { AgentsPanel } from "./agents-panel.tsx";
import { PromptsPanel } from "./prompts-panel.tsx";
import {
  type RailState,
  SETTINGS_SHEET,
  type SheetId,
  sharedOn,
  toggled,
  widthWithin,
} from "./rail.ts";
import { RulesPanel } from "./rules-panel.tsx";
import { useSession } from "./session.ts";
import { applySessionFolderEvent, folderName, NO_FOLDER } from "./session-folder.ts";
import { SettingsPanel } from "./settings-panel.tsx";
import { CLOSE_SHEET_LABEL, SHARED_LABEL, SHEET_WIDTH_LABEL, sheetTitleText } from "./text.ts";
import { ToolsPanel } from "./tools-panel.tsx";
import { useFold } from "./use-fold.ts";

/** The component a sheet shows, by the panel's id. */
const SHEETS: Record<SheetId, FunctionComponent> = {
  profiles: AgentsPanel,
  prompts: PromptsPanel,
  rules: RulesPanel,
  tools: ToolsPanel,
  settings: SettingsPanel,
};

/** How far an arrow key moves the sheet's edge, in pixels. */
const STEP = 16;

/**
 * The rail (ADR-0035): a button for each panel the sessions of a folder
 * share, pressed while its sheet is open; in a chat, only those a chat can
 * use (ADR-0054). In WPF terms, the strip of a tool window docked at the side.
 */
export function Rail({ rail, change }: { rail: RailState; change: (rail: RailState) => void }) {
  const { store } = useSession();
  const { chat } = useFold(store, applySessionFolderEvent, NO_FOLDER);
  return (
    <nav className="rail" aria-label={SHARED_LABEL}>
      {sharedOn(chat).map(({ id, title }) => (
        <button
          key={id}
          type="button"
          aria-pressed={rail.open === id}
          onClick={() => change(toggled(rail, id))}
        >
          {title}
        </button>
      ))}
      {/* Yours on this machine, a level above the folder: apart, at the foot (ADR-0049). */}
      <button
        type="button"
        className="gear"
        aria-label={SETTINGS_SHEET.title}
        title={SETTINGS_SHEET.title}
        aria-pressed={rail.open === SETTINGS_SHEET.id}
        onClick={() => change(toggled(rail, SETTINGS_SHEET.id))}
      >
        <svg className="gearicon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="8.6" strokeWidth="3" strokeDasharray="3.4 3.35" />
          <circle cx="12" cy="12" r="6" strokeWidth="2.6" />
          <circle cx="12" cy="12" r="2.4" strokeWidth="2" />
        </svg>
      </button>
    </nav>
  );
}

/**
 * The open panel's sheet, beside the rail, lying over the session's frame
 * rather than pushing it aside. Its heading names the folder whose panel it is, the folder of
 * the session in front. It closes from its ×, from the rail, or with Escape
 * outside a field; its edge is dragged, or moved with the arrow keys, to
 * change its width, which is saved when the drag ends. A panel a chat does
 * not list is not shown in one, and shows again back on the Code side.
 */
export function Sheet({ rail, change }: { rail: RailState; change: (rail: RailState) => void }) {
  const { store } = useSession();
  const { folder, chat } = useFold(store, applySessionFolderEvent, NO_FOLDER);
  // The width while the edge is dragged; the rail takes it when the drag ends.
  const [dragged, setDragged] = useState<number>();
  const shown = [...sharedOn(chat), SETTINGS_SHEET].find(({ id }) => id === rail.open);
  // Settings are the machine's, so their heading names no folder.
  const whose = shown?.id === SETTINGS_SHEET.id ? undefined : folder;
  if (shown === undefined) return null;
  const Panel = SHEETS[shown.id];
  const width = dragged ?? rail.width;
  const close = (): void => change({ width: rail.width });

  function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    const target = event.target as HTMLElement;
    const inField = target.closest("input, textarea, select, [contenteditable]") !== null;
    if (event.key === "Escape" && !inField) close();
  }

  function drag(event: PointerEvent<HTMLDivElement>): void {
    const grip = event.currentTarget;
    const from = event.clientX;
    grip.setPointerCapture(event.pointerId);
    let latest = rail.width;
    const move = (moved: globalThis.PointerEvent): void => {
      latest = widthWithin(rail.width + moved.clientX - from);
      setDragged(latest);
    };
    const end = (): void => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", end);
      grip.removeEventListener("pointercancel", end);
      change({ ...rail, width: latest });
      setDragged(undefined);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
  }

  function nudge(event: KeyboardEvent<HTMLDivElement>): void {
    const by = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key];
    if (by === undefined) return;
    event.preventDefault();
    change({ ...rail, width: widthWithin(rail.width + by) });
  }

  return (
    <aside className="sheet" style={{ width }} aria-label={shown.title} onKeyDown={onKeyDown}>
      <header className="sheethead">
        <h2 title={whose}>
          {sheetTitleText(shown.title, whose === undefined ? undefined : folderName(whose))}
        </h2>
        <button type="button" className="icon" aria-label={CLOSE_SHEET_LABEL} onClick={close}>
          {"×"}
        </button>
      </header>
      <div className="sheetbody">
        <Panel />
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: an <hr> cannot be dragged or focused; this is the ARIA pattern for a splitter. */}
      <div
        className="grip"
        role="separator"
        aria-orientation="vertical"
        aria-label={SHEET_WIDTH_LABEL}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={drag}
        onKeyDown={nudge}
      />
    </aside>
  );
}
