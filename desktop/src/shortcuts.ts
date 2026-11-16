/**
 * The window's own keys (G2, increment 5). A window without a frame has no
 * menu bar on Linux, so what the menu held is kept as keys the shell answers
 * before the page sees them: reload, the developer tools, another folder.
 */

/** What a key asks of the shell. */
export type Shortcut = "reload" | "devtools" | "open-folder";

/** A key press as Electron reports it before the page. */
export type KeyInput = {
  readonly type: string;
  readonly key: string;
  readonly control: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
};

/** The shortcut a key press is, if any: Ctrl+R, Ctrl+Shift+I or F12, Ctrl+O. */
export function shortcutOf(input: KeyInput): Shortcut | undefined {
  if (input.type !== "keyDown" || input.alt || input.meta) return undefined;
  const key = input.key.toLowerCase();
  if (input.key === "F12" && !input.control && !input.shift) return "devtools";
  if (!input.control) return undefined;
  if (input.shift) return key === "i" ? "devtools" : undefined;
  if (key === "r") return "reload";
  if (key === "o") return "open-folder";
  return undefined;
}
