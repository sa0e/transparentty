import {
  type DockviewApi,
  DockviewReact,
  type DockviewReadyEvent,
  type SerializedDockview,
  themeLight,
} from "dockview-react";
import { type FunctionComponent, type ReactNode, useRef, useState } from "react";
import { CallsPanel } from "./calls-panel.tsx";
import type { MenuItem, Point } from "./context-menu.ts";
import { ContextMenu } from "./context-menu.tsx";
import { ContextPanel } from "./context-panel.tsx";
import { ConversationPanel } from "./conversation-panel.tsx";
import { ConversationsPanel } from "./conversations-panel.tsx";
import type { DesktopBridge } from "./desktop.ts";
import { EventsPanel } from "./events-panel.tsx";
import { HistoryPanel } from "./history-panel.tsx";
import { InspectorPanel } from "./inspector-panel.tsx";
import {
  forgetLayout,
  PANELS,
  type PanelDescription,
  type PanelId,
  type Preferences,
  SHARED_PANELS,
  savedLayout,
  saveLayout,
  withoutPanels,
} from "./layout.ts";
import { type RailState, savedRail, saveRail } from "./rail.ts";
import { Rail, Sheet } from "./rail-view.tsx";
import { ShowPanelContext } from "./show-panel.ts";
import { PANELS_MENU_TEXT, RESET_LAYOUT_TEXT } from "./text.ts";
import { WindowButtons } from "./window-buttons.tsx";

/** The component behind each panel id. The docking library looks a panel up here by name. */
const COMPONENTS: Record<PanelId, FunctionComponent> = {
  conversation: ConversationPanel,
  inspector: InspectorPanel,
  events: EventsPanel,
  calls: CallsPanel,
  context: ContextPanel,
  history: HistoryPanel,
  conversations: ConversationsPanel,
};

/**
 * The bar and the docking area. The docking library (dockview, ADR-0011) owns
 * the arrangement: tabs, splitters, dragging a panel to another side. This
 * component tells it which panels exist, restores and saves the arrangement,
 * and opens and closes panels from the bar.
 */
export function Workspace(props: {
  preferences: Preferences;
  /** The desktop window's bridge: the bar then moves the window and ends with its buttons. */
  desktop: DesktopBridge | undefined;
  status: ReactNode;
  /** What stands between the bar and the panels: the session tabs. */
  tabs: ReactNode;
}) {
  const { preferences } = props;
  const [dock, setDock] = useState<DockviewApi>();
  // The rail is the window's, like the arrangement, so a change of session keeps it (ADR-0035).
  const [rail, setRail] = useState<RailState>(() => savedRail(preferences));
  const changeRail = (next: RailState): void => {
    setRail(next);
    saveRail(preferences, next);
  };
  const [open, setOpen] = useState<readonly string[]>([]);
  /** The Panels menu while it is open: where, and the button that opened it. */
  const [panels, setPanels] = useState<{ readonly at: Point; readonly opener: HTMLElement }>();
  // A click on the button while the menu is open first closes it, as a click elsewhere; it must not open it again.
  const closedAt = useRef(0);

  /** Called once by the docking library, when its area is in the page. */
  function onReady(event: DockviewReadyEvent): void {
    const { api } = event;
    // The panels that moved to the rail are taken out of an arrangement saved before (the owner's choice).
    arrange(api, withoutPanels(savedLayout(preferences), SHARED_PANELS));
    // A saved layout keeps the titles it was saved with; a panel renamed since takes its new one.
    for (const panel of PANELS) api.getPanel(panel.id)?.api.setTitle(panel.title);
    const noteOpenPanels = (): void => setOpen(api.panels.map((panel) => panel.id));
    api.onDidLayoutChange(() => {
      saveLayout(preferences, api.toJSON());
      noteOpenPanels();
    });
    noteOpenPanels();
    setDock(api);
  }

  function toggle(panel: PanelDescription): void {
    if (dock === undefined) return;
    const shown = dock.getPanel(panel.id);
    if (shown === undefined) openPanel(dock, panel);
    else shown.api.close();
  }

  /** Opens a panel, or brings it to the front: what a panel asks for through `ShowPanelContext`. */
  function showPanel(id: PanelId): void {
    const panel = PANELS.find((described) => described.id === id);
    if (dock === undefined || panel === undefined) return;
    const shown = dock.getPanel(id);
    if (shown === undefined) openPanel(dock, panel);
    else shown.api.setActive();
  }

  function openPanels(button: HTMLElement): void {
    if (Date.now() - closedAt.current < 300) return;
    const box = button.getBoundingClientRect();
    setPanels({ at: { x: box.right, y: box.bottom }, opener: button });
  }

  /** One ticked item a panel, which leaves the menu open, then Reset layout. */
  const panelItems: MenuItem[] = [
    ...PANELS.map((panel) => ({
      label: panel.title,
      checked: open.includes(panel.id),
      keepsOpen: true as const,
      choose: () => toggle(panel),
    })),
    { label: RESET_LAYOUT_TEXT, divided: true, choose: reset },
  ];

  function reset(): void {
    if (dock === undefined) return;
    forgetLayout(preferences);
    arrange(dock, undefined);
  }

  return (
    <ShowPanelContext value={showPanel}>
      <header className={props.desktop === undefined ? "bar" : "bar in-window"}>
        <h1>transparentty</h1>
        {props.status}
        <div className="tools">
          <button
            type="button"
            className="toggle"
            aria-haspopup="menu"
            aria-expanded={panels !== undefined}
            aria-pressed={panels !== undefined}
            onClick={(event) => openPanels(event.currentTarget)}
          >
            {PANELS_MENU_TEXT} {"\u25be"}
          </button>
        </div>
        {props.desktop !== undefined && <WindowButtons desktop={props.desktop} />}
      </header>
      {panels !== undefined && (
        <ContextMenu
          menu={{ ...panels, label: PANELS_MENU_TEXT, items: panelItems }}
          onClose={() => {
            closedAt.current = Date.now();
            setPanels(undefined);
          }}
        />
      )}
      <div className="levels">
        <Rail rail={rail} change={changeRail} />
        <Sheet rail={rail} change={changeRail} />
        {/* The session's frame: its tabs and the panels that show it. */}
        <div className="frame">
          {props.tabs}
          <div className="dock">
            <DockviewReact
              theme={themeLight}
              components={COMPONENTS}
              watermarkComponent={NothingOpen}
              onReady={onReady}
              disableFloatingGroups
            />
          </div>
        </div>
      </div>
    </ShowPanelContext>
  );
}

/**
 * Puts the panels where a saved arrangement has them. Without one, or with one
 * this page cannot use (saved by another version, or damaged), every panel is
 * opened in its default place.
 */
function arrange(dock: DockviewApi, saved: unknown): void {
  if (saved !== undefined) {
    try {
      dock.fromJSON(saved as SerializedDockview);
      if (dock.panels.length > 0) return;
    } catch {
      // Falls through to the default arrangement.
    }
  }
  dock.clear();
  for (const panel of PANELS) openPanel(dock, panel);
}

function openPanel(dock: DockviewApi, panel: PanelDescription): void {
  const { id, title, opensAt, width } = panel;
  // Its usual neighbour may have been closed; then the library chooses the place.
  const neighbour = opensAt === undefined ? undefined : dock.getPanel(opensAt.beside);
  const added = dock.addPanel({
    id,
    component: id,
    title,
    ...(opensAt === undefined || neighbour === undefined
      ? {}
      : {
          position: { referencePanel: neighbour.id, direction: opensAt.direction },
          // A panel that opens as a tab behind another does not push it out of view.
          inactive: opensAt.direction === "within",
        }),
  });
  // The library shares the room out evenly; a panel with a width of its own takes it afterwards.
  if (width !== undefined) added.group.api.setSize({ width });
}

/** What the docking area shows when every panel is closed. */
function NothingOpen() {
  return <p className="empty nothing-open">Every panel is closed. Open one from the bar above.</p>;
}
