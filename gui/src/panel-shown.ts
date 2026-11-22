import { createContext } from "react";

/**
 * Whether the panel drawing is in view: false while it is a tab behind
 * another. A panel out of view takes in no events and draws nothing, and
 * catches up when it is shown (ADR-0051). Outside a docked panel, such as on
 * the rail's sheets, it is always true.
 */
export const PanelShownContext = createContext(true);
