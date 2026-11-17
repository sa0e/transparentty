import { createContext } from "react";
import type { PanelId } from "./layout.ts";

/**
 * Opens one of the workspace's panels, or brings it to the front when it is
 * open. The workspace owns the docking layout and gives this to its panels,
 * so a panel can point to another (G3, increment 2); outside a workspace it
 * does nothing.
 */
export const ShowPanelContext = createContext<(id: PanelId) => void>(() => {});
