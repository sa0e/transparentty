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

/**
 * Keeps a scrolling element at its end while content is added to it, and
 * stops as soon as the reader scrolls away from the end. Scrolling back to the
 * end starts it again.
 *
 * `content` is whatever changes when there is more to show.
 */
export function useFollow<Element extends HTMLElement>(
  content: unknown,
): { ref: RefObject<Element | null>; onScroll(): void } {
  const ref = useRef<Element>(null);
  const following = useRef(true);

  const onScroll = useCallback(() => {
    if (ref.current !== null) following.current = isAtEnd(ref.current);
  }, []);

  // After the new content is in the page and before the browser paints it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the effect must run whenever the content changes.
  useLayoutEffect(() => {
    if (ref.current !== null && following.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [content]);

  // A panel behind another tab is not in the page, and scrolling it there does
  // nothing. When it is shown it gets a size, which is the moment to catch up.
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => {
      if (following.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { ref, onScroll };
}
