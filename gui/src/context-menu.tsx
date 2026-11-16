import {
  type KeyboardEvent,
  type ToggleEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { itemAfterKey, type MenuItem, menuPlace, nextItem, type Point } from "./context-menu.ts";

/** A menu asked for over `opener`, which gets the focus back when the menu is left by the keyboard or an item is chosen. */
export type OpenMenu = {
  readonly at: Point;
  readonly label: string;
  readonly items: readonly MenuItem[];
  readonly opener: HTMLElement;
};

/**
 * The page's own menu (ADR-0033, decision 2), opened by a right-click or, as
 * the bar's Panels menu, by a button. It is a popover in
 * the browser's top layer, so it stands above every panel, and the browser
 * closes it on a click elsewhere or Escape. The arrow keys, Home and End move
 * between its items; Tab, switching windows and resizing close it too.
 */
export function ContextMenu({ menu, onClose }: { menu: OpenMenu; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const back = useRef(false);
  const [place, setPlace] = useState({ left: menu.at.x, top: menu.at.y });
  const [active, setActive] = useState(() => nextItem(menu.items, -1, 1));
  const { items } = menu;

  const { at } = menu;
  // Shown, then measured, before the browser paints it in the wrong place; once, while its items may change.
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    element.showPopover();
    const size = { width: element.offsetWidth, height: element.offsetHeight };
    setPlace(menuPlace(at, size, { width: window.innerWidth, height: window.innerHeight }));
  }, [at]);

  useEffect(() => {
    ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]')[active]?.focus();
  }, [active]);

  useEffect(() => {
    const close = (): void => ref.current?.hidePopover();
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, []);

  function leave(withFocusBack: boolean): void {
    back.current = withFocusBack;
    ref.current?.hidePopover();
  }

  function toggled(event: ToggleEvent<HTMLDivElement>): void {
    if (event.newState !== "closed") return;
    // A click elsewhere keeps the focus where it went; Escape, Tab or a choice hands it back.
    if (back.current) menu.opener.focus();
    onClose();
  }

  function key(event: KeyboardEvent<HTMLDivElement>): void {
    const next = itemAfterKey(event.key, items, active);
    if (next !== undefined) {
      event.preventDefault();
      setActive(next);
    } else if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      leave(true);
    }
  }

  return (
    <div
      ref={ref}
      popover="auto"
      role="menu"
      aria-label={menu.label}
      className="context-menu"
      style={{ left: place.left, top: place.top }}
      onToggle={toggled}
      onKeyDown={key}
    >
      {items.map((item, index) => (
        <div key={item.label} role="none">
          {item.divided === true && <hr className="divider" />}
          <button
            type="button"
            {...(item.checked === undefined
              ? { role: "menuitem" }
              : { role: "menuitemcheckbox", "aria-checked": item.checked })}
            tabIndex={index === active ? 0 : -1}
            disabled={item.unavailable !== undefined}
            onClick={() => {
              if (item.keepsOpen !== true) leave(true);
              else setActive(index);
              item.choose();
            }}
          >
            <span className="label">
              {item.checked !== undefined && (
                <span className="tick" aria-hidden="true">
                  {item.checked ? "\u2713" : ""}
                </span>
              )}
              {item.label}
            </span>
            {item.unavailable !== undefined && <span className="note">{item.unavailable}</span>}
          </button>
        </div>
      ))}
    </div>
  );
}
