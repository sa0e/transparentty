// The page's entry point: the one place that touches the browser's globals
// and hands them to the rest, as `src/main.ts` does for the agent.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import type { Page } from "./token.ts";

const root = document.getElementById("root");
if (root === null) throw new Error("The page has no #root element to draw into");

const page: Page = { location, history, storage: sessionStorage };

createRoot(root).render(
  <StrictMode>
    <App page={page} />
  </StrictMode>,
);
