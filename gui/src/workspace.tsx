import {
  type DockviewApi,
  type DockviewPanelApi,
  DockviewReact,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
  type SerializedDockview,
  themeLight,
} from "dockview-react";
import {
  type FunctionComponent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import appIcon from "../../desktop/icon.svg";
import { CallsPanel } from "./calls-panel.tsx";
import { ContentsPanel } from "./contents-panel.tsx";
import type { MenuItem } from "./context-menu.ts";
import { ContextPanel } from "./context-panel.tsx";
import { ConversationPanel } from "./conversation-panel.tsx";
import { ConversationsPanel } from "./conversations-panel.tsx";
import type { DesktopBridge } from "./desktop.ts";
import { EventsPanel } from "./events-panel.tsx";
import { HistoryPanel } from "./history-panel.tsx";
import { InspectorPanel } from "./inspector-panel.tsx";
import {
  defaultPanelsOf,
  forgetLayout,
  type PanelDescription,
  type PanelId,
  type Preferences,
  panelsOn,
  RETIRED_PANELS,
  SHARED_PANELS,
  savedLayout,
  saveLayout,
  withoutPanels,
} from "./layout.ts";
import { MenuButton } from "./menu-button.tsx";
import { MonitorPanel } from "./monitor-panel.tsx";
import { PanelShownContext } from "./panel-shown.ts";
import { type RailState, savedRail, saveRail } from "./rail.ts";
import { Rail, Sheet } from "./rail-view.tsx";
import { useSession } from "./session.ts";
import { applySessionFolderEvent, NO_FOLDER } from "./session-folder.ts";
import { ShowPanelContext } from "./show-panel.ts";
import { PANELS_MENU_TEXT, RESET_LAYOUT_TEXT } from "./text.ts";
import { UsagePanel } from "./usage-panel.tsx";
import { useFold } from "./use-fold.ts";
import { WindowButtons } from "./window-buttons.tsx";

/** The component behind each panel id. */
const PANEL_COMPONENTS: Record<PanelId, FunctionComponent> = {
  conversation: ConversationPanel,
  inspector: InspectorPanel,
  events: EventsPanel,
  calls: CallsPanel,
  usage: UsagePanel,
  context: ContextPanel,
  monitor: MonitorPanel,
  contents: ContentsPanel,
  history: HistoryPanel,
  conversations: ConversationsPanel,
};

/**
 * What the docking library looks a panel up by: each panel inside a frame
 * that tells it whether it is in view. The library keeps a panel behind
 * another tab mounted; told it is hidden, the panel stops taking in events
 * until it is shown again (ADR-0051).
 */
const COMPONENTS: Record<string, FunctionComponent<IDockviewPanelProps>> = Object.fromEntries(
  Object.entries(PANEL_COMPONENTS).map(([id, Panel]) => [
    id,
    ({ api }: IDockviewPanelProps) => (
      <InView api={api}>
        <Panel />
      </InView>
    ),
  ]),
);

function InView({ api, children }: { api: DockviewPanelApi; children: ReactNode }) {
  const [shown, setShown] = useState(api.isVisible);
  useEffect(() => {
    setShown(api.isVisible);
    const listening = api.onDidVisibilityChange((event) => setShown(event.isVisible));
    return () => listening.dispose();
  }, [api]);
  return <PanelShownContext value={shown}>{children}</PanelShownContext>;
}

/**
 * The bar and the docking area. The docking library (dockview, ADR-0011) owns
 * the arrangement: tabs, splitters, dragging a panel to another side. This
 * component tells it which panels exist, restores and saves the arrangement,
 * and opens and closes panels from the bar. Each side of the switch has an
 * arrangement of its own (ADR-0054), so the docking area waits until the
 * log says which side the open session is on: its first events say so.
 */
export function Workspace(props: {
  preferences: Preferences;
  /** The desktop window's bridge: the bar then moves the window and ends with its buttons. */
  desktop: DesktopBridge | undefined;
  status: ReactNode;
  /** What stands right after the name, where nothing beside it can move it: the Chat | Code switch (ADR-0054). */
  side: ReactNode;
  /** What stands between the bar and the panels: the session tabs. */
  tabs: ReactNode;
}) {
  const { preferences } = props;
  const { store } = useSession();
  const where = useFold(store, applySessionFolderEvent, NO_FOLDER);
  // A chat says so when it opens; a coding session records its folder's tools.
  const known = where.chat || where.folder !== undefined;
  const { chat } = where;
  // The same list until the side changes, so what is built from it can stay the same too.
  const panels = useMemo(() => panelsOn(chat), [chat]);
  const [dock, setDock] = useState<DockviewApi>();
  // The rail is the window's, like the arrangement, so a change of session keeps it (ADR-0035).
  const [rail, setRail] = useState<RailState>(() => savedRail(preferences));
  const changeRail = (next: RailState): void => {
    setRail(next);
    saveRail(preferences, next);
  };
  const [open, setOpen] = useState<readonly string[]>([]);

  /** Called once by the docking library, when its area is in the page. */
  function onReady(event: DockviewReadyEvent): void {
    const { api } = event;
    // The panels that moved to the rail are taken out of an arrangement saved before (the owner's choice).
    // So are the panels that are gone (ADR-0048), which the docking library could not draw.
    const gone = new Set([...SHARED_PANELS, ...RETIRED_PANELS]);
    arrange(api, withoutPanels(savedLayout(preferences, chat), gone), chat);
    // A saved layout keeps the titles it was saved with; a panel renamed since takes its new one.
    for (const panel of panels) api.getPanel(panel.id)?.api.setTitle(panel.title);
    const noteOpenPanels = (): void => setOpen(api.panels.map((panel) => panel.id));
    api.onDidLayoutChange(() => {
      saveLayout(preferences, api.toJSON(), chat);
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

  /**
   * Opens a panel, or brings it to the front: what a panel asks for through
   * `ShowPanelContext`. It is the same function until the docking area or the
   * side changes, so the panels that read it are not drawn again each time
   * the bar is.
   */
  const showPanel = useCallback(
    (id: PanelId): void => {
      const panel = panels.find((described) => described.id === id);
      if (dock === undefined || panel === undefined) return;
      const shown = dock.getPanel(id);
      if (shown === undefined) openPanel(dock, panel);
      else shown.api.setActive();
    },
    [dock, panels],
  );

  /** One ticked item a panel, which leaves the menu open, then Reset layout. */
  const panelItems: MenuItem[] = [
    ...panels.map((panel) => ({
      label: panel.title,
      checked: open.includes(panel.id),
      keepsOpen: true as const,
      choose: () => toggle(panel),
    })),
    { label: RESET_LAYOUT_TEXT, divided: true, choose: reset },
  ];

  function reset(): void {
    if (dock === undefined) return;
    forgetLayout(preferences, chat);
    arrange(dock, undefined, chat);
  }

  return (
    <ShowPanelContext value={showPanel}>
      <header className={props.desktop === undefined ? "bar" : "bar in-window"}>
        {/* The app's icon, the one the app menu shows; the name beside it says what it is. */}
        <img className="appicon" src={appIcon} alt="" draggable={false} />
        <h1>transparentty</h1>
        {props.side}
        {props.status}
        <div className="tools">
          <MenuButton label={PANELS_MENU_TEXT} items={panelItems} edge="right" />
        </div>
        {props.desktop !== undefined && <WindowButtons desktop={props.desktop} />}
      </header>
      <div className="levels">
        <Rail rail={rail} change={changeRail} />
        <Sheet rail={rail} change={changeRail} />
        {/* The session's frame: its tabs and the panels that show it. */}
        <div className="frame">
          {props.tabs}
          <div className="dock">
            {known && (
              <DockviewReact
                theme={themeLight}
                components={COMPONENTS}
                watermarkComponent={NothingOpen}
                onReady={onReady}
                disableFloatingGroups
                // A panel behind another tab stays in the page, hidden, so it keeps where it was
                // scrolled to; it still pauses while hidden (ADR-0051), as `InView` reads whether it is shown.
                defaultRenderer="always"
              />
            )}
          </div>
        </div>
      </div>
    </ShowPanelContext>
  );
}

/**
 * Puts the panels where a saved arrangement has them. Without one, or with one
 * this page cannot use (saved by another version, or damaged), the side's
 * panels are opened in their default places.
 */
function arrange(dock: DockviewApi, saved: unknown, chat: boolean): void {
  if (saved !== undefined) {
    try {
      dock.fromJSON(saved as SerializedDockview);
      if (dock.panels.length > 0) return;
    } catch {
      // Falls through to the default arrangement.
    }
  }
  dock.clear();
  for (const panel of defaultPanelsOf(chat)) openPanel(dock, panel);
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
