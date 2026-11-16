// The page's entry point: the one place that touches the browser's globals
// and hands them to the rest, as `src/main.ts` does for the agent.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { desktopOf } from "./desktop.ts";
import type { Page } from "./token.ts";

const root = document.getElementById("root");
if (root === null) throw new Error("The page has no #root element to draw into");

// The token lasts as long as the tab; the panel layout is kept for the next visit. In the desktop
// window the shell's bridge gives the page its window buttons (ADR-0033, increment 3b).
const page: Page = { location, history, storage: sessionStorage, events: window };

createRoot(root).render(
  <StrictMode>
    <App page={page} preferences={localStorage} desktop={desktopOf(window)} />
  </StrictMode>,
);
