import { describe, expect, test } from "bun:test";
import { startingPage, stoppedPage, stoppedText } from "./pages.ts";

const html = (address: string): string => decodeURIComponent(address.split(",").slice(1).join(","));

describe("the window's pages", () => {
  test("are data addresses in the system's colours", () => {
    const address = startingPage("/home/someone/project");
    expect(address).toStartWith("data:text/html;charset=utf-8,");
    expect(html(address)).toContain("<code>/home/someone/project</code>");
    expect(html(address)).toContain("background:Canvas");
  });

  test("show what the agent printed as text, never as markup", () => {
    const page = html(stoppedPage("It stopped.", ["<script>alert(1)</script> & more"]));
    expect(page).toContain("&#60;script&#62;alert(1)&#60;/script&#62; &#38; more");
    expect(page).not.toContain("<script>");
  });

  test("have a strip to move the window by and a close button, the window having no title bar", () => {
    const page = html(startingPage("/p"));
    expect(page).toContain("-webkit-app-region:drag");
    expect(page).toContain('aria-label="Close" onclick="window.desktop?.close()"');
  });

  test("say so when the agent printed nothing", () => {
    expect(html(stoppedPage("It stopped.", []))).toContain("It printed nothing.");
  });
});

describe("stoppedText", () => {
  test("says how the agent ended, before it was ready or after", () => {
    expect(stoppedText("exited", { code: 1 })).toBe(
      "The agent stopped before it was ready: it exited with code 1.",
    );
    expect(stoppedText("exited", { problem: "ENOENT" })).toBe(
      "The agent stopped before it was ready: it couldn't start (ENOENT).",
    );
    expect(stoppedText("ready", { signal: "SIGKILL" })).toBe(
      "The agent stopped: it was ended by SIGKILL. Close the window and open it again to start it again.",
    );
  });

  test("says when it never answered", () => {
    expect(stoppedText("timeout", undefined)).toBe(
      "The agent didn't answer within 20 seconds, so it was stopped.",
    );
    expect(stoppedText("timeout", undefined, "ECONNREFUSED")).toBe(
      "The agent didn't answer within 20 seconds, so it was stopped. The last try to reach it failed: ECONNREFUSED.",
    );
  });
});
