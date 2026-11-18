import { useRef, useState } from "react";
import { type MenuItem, type Point, underButton } from "./context-menu.ts";
import { ContextMenu } from "./context-menu.tsx";

/**
 * A button that opens the page's own menu under it, such as the bar's Panels
 * (WPF: a Button whose ContextMenu opens on a left click). The menu lines up
 * with the button's `edge` and moves when it would leave the window. It looks
 * pressed while its menu is open.
 */
export function MenuButton({
  label,
  items,
  edge,
  className,
}: {
  label: string;
  items: readonly MenuItem[];
  edge: "left" | "right";
  className?: string;
}) {
  const [open, setOpen] = useState<{ readonly at: Point; readonly opener: HTMLElement }>();
  // A click on the button while the menu is open first closes it, as a click elsewhere; it must not open it again.
  const closedAt = useRef(0);

  function openMenu(button: HTMLElement): void {
    if (Date.now() - closedAt.current < 300) return;
    setOpen({ at: underButton(button.getBoundingClientRect(), edge), opener: button });
  }

  return (
    <>
      <button
        type="button"
        className={className === undefined ? "toggle" : `toggle ${className}`}
        aria-haspopup="menu"
        aria-expanded={open !== undefined}
        aria-pressed={open !== undefined}
        onClick={(event) => openMenu(event.currentTarget)}
      >
        {label} {"▾"}
      </button>
      {open !== undefined && (
        <ContextMenu
          menu={{ ...open, label, items }}
          onClose={() => {
            closedAt.current = Date.now();
            setOpen(undefined);
          }}
        />
      )}
    </>
  );
}
