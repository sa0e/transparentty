import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from "react";

/** How far from its end, in pixels, a scrolling element may be and still count as showing it. */
const SLACK = 24;

/** The three numbers of a scrolling element that say where it is. */
export type ScrollPosition = {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
};

/** Whether a scrolling element shows its end, give or take a line. */
export function isAtEnd(position: ScrollPosition): boolean {
  return position.scrollHeight - position.scrollTop - position.clientHeight <= SLACK;
}

/** Where a box is on screen, as an element's bounding rectangle says. */
export type Span = { readonly top: number; readonly height: number };

/**
 * Where a scrolling element's top must be to show `target`, from where the
 * element (`view`) and the target are on screen now: the target's middle at
 * the view's middle, or its top at the view's top when it is taller than the
 * view. The browser keeps the result within what can be scrolled.
 */
export function scrollTopToShow(view: Span, scrollTop: number, target: Span): number {
  if (target.height >= view.height) return scrollTop + target.top - view.top;
  return scrollTop + target.top + target.height / 2 - (view.top + view.height / 2);
}

/**
 * An element to bring into view instead of keeping to the end: the one
 * `selector` finds, asked for again whenever `choice` is a new object.
 */
export type Reveal = { readonly choice: object; readonly selector: string };

/**
 * Where to put a scrolling element back to, as it was before the page started
 * over: its top, once what it showed then is in it again (`ready`).
 */
export type Resume = { readonly top: number; readonly ready: boolean };

/**
 * Keeps a scrolling element at its end while content is added to it, and
 * stops as soon as the reader scrolls away from the end. Scrolling back to the
 * end starts it again. A reveal stops it too, and brings its element into view.
 * A place to resume, given when the element first appears, holds it still
 * until that place is ready, then puts it there; one taken away before then
 * is given up, and the element follows the end.
 *
 * `content` is whatever changes when there is more to show.
 */
export function useFollow<Element extends HTMLElement>(
  content: unknown,
  reveal?: Reveal,
  resume?: Resume,
): { ref: RefObject<Element | null>; onScroll(): void } {
  const ref = useRef<Element>(null);
  const following = useRef(true);
  // What a reveal asked for and has not yet been shown.
  const pending = useRef<string>(undefined);
  // Whether a place to resume is still awaited, and the newest word on it.
  const resuming = useRef(resume !== undefined);
  const resumeNow = useRef(resume);
  resumeNow.current = resume;

  const onScroll = useCallback(() => {
    if (ref.current !== null && !resuming.current) following.current = isAtEnd(ref.current);
  }, []);

  // A panel that has no size, such as one not yet laid out, cannot be
  // scrolled: it waits until it has one.
  const settle = useCallback(() => {
    const element = ref.current;
    if (element === null || element.clientHeight === 0) return;
    if (resuming.current) {
      const place = resumeNow.current;
      if (place !== undefined && !place.ready) return;
      resuming.current = false;
      if (place !== undefined) {
        following.current = false;
        element.scrollTop = place.top;
        return;
      }
    }
    const wanted = pending.current === undefined ? null : element.querySelector(pending.current);
    pending.current = undefined;
    if (wanted !== null) {
      const view = element.getBoundingClientRect();
      element.scrollTop = scrollTopToShow(view, element.scrollTop, wanted.getBoundingClientRect());
    } else if (following.current) element.scrollTop = element.scrollHeight;
  }, []);

  // After the new content is in the page and before the browser paints it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the effect must run whenever the content changes.
  useLayoutEffect(settle, [content, settle]);

  const choice = reveal?.choice;
  const selector = reveal?.selector;
  useLayoutEffect(() => {
    if (choice === undefined || selector === undefined) return;
    resuming.current = false;
    following.current = false;
    pending.current = selector;
    settle();
  }, [choice, selector, settle]);

  // When the panel is shown it gets a size, which is the moment to catch up.
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const observer = new ResizeObserver(settle);
    observer.observe(element);
    return () => observer.disconnect();
  }, [settle]);

  return { ref, onScroll };
}
