/**
 * The page's own right-click menu (ADR-0033, decision 2): where it opens and
 * which item the keys move to. Pure, so it is tested without a browser; the
 * component in `context-menu.tsx` only draws it.
 */

/** A point in the window, in CSS pixels from its top left. */
export type Point = { readonly x: number; readonly y: number };

/** A box in the window, as `getBoundingClientRect` gives it. */
export type Box = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

/** One item of a menu. An unavailable one is shown with its reason and cannot be chosen. */
export type MenuItem = {
  readonly label: string;
  readonly choose: () => void;
  readonly unavailable?: string;
  /** Set to draw a line above the item, between groups. */
  readonly divided?: true;
  /** Set for an item that is ticked or not, such as a panel shown or hidden; it is announced as a checkbox. */
  readonly checked?: boolean;
  /** Set for an item whose choice leaves the menu open, so several can be ticked in one go. */
  readonly keepsOpen?: true;
};

/** How far the menu keeps from the window's edges. */
const EDGE = 4;

/**
 * Where a menu asked for over `element` opens: at the pointer when the pointer
 * is on it, which a right-click gives, and under its left edge otherwise,
 * which is where the menu key or Shift+F10 leaves it.
 */
export function menuOrigin(pointer: Point, element: Box): Point {
  const { x, y } = pointer;
  const on = x >= element.left && x <= element.right && y >= element.top && y <= element.bottom;
  return on ? pointer : { x: element.left, y: element.bottom };
}

/**
 * Where a menu opened by a button starts: under the button, at the edge it
 * lines up with. From the right edge it opens to the left when the window
 * has no room, as `menuPlace` decides.
 */
export function underButton(button: Box, edge: "left" | "right"): Point {
  return { x: edge === "left" ? button.left : button.right, y: button.bottom };
}

/**
 * The menu's top left: at `origin`, moved to the other side of it when it
 * would run past the window's right or bottom edge, and never off its top or
 * left.
 */
export function menuPlace(
  origin: Point,
  size: { readonly width: number; readonly height: number },
  room: { readonly width: number; readonly height: number },
): { readonly left: number; readonly top: number } {
  const left = origin.x + size.width + EDGE > room.width ? origin.x - size.width : origin.x;
  const top = origin.y + size.height + EDGE > room.height ? origin.y - size.height : origin.y;
  return { left: Math.max(EDGE, left), top: Math.max(EDGE, top) };
}

/** The item a key moves to from `active`: the arrows, Home and End; `undefined` for any other key. */
export function itemAfterKey(
  key: string,
  items: readonly Pick<MenuItem, "unavailable">[],
  active: number,
): number | undefined {
  switch (key) {
    case "ArrowDown":
      return nextItem(items, active, 1);
    case "ArrowUp":
      return nextItem(items, active, -1);
    case "Home":
      return nextItem(items, -1, 1);
    case "End":
      return nextItem(items, items.length, -1);
    default:
      return undefined;
  }
}

/**
 * The item an arrow key moves to from `from`, one `step` on, going round at
 * either end and passing over unavailable items; `from` itself when no
 * other can be chosen. From -1 a step of 1 gives the first that can be
 * chosen, and from the count of items a step of -1 the last: Home and End.
 */
export function nextItem(
  items: readonly Pick<MenuItem, "unavailable">[],
  from: number,
  step: 1 | -1,
): number {
  const count = items.length;
  for (let moved = 1; moved <= count; moved++) {
    const index = (((from + step * moved) % count) + count) % count;
    if (items[index]?.unavailable === undefined) return index;
  }
  return from;
}
