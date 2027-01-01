import { useCallback, useRef } from "react";

/** The usual time for a double click, in milliseconds. */
const DOUBLE_TAP_TIMEOUT = 500;

/**
 * Tells whether a click is the second one on the same item. Call it for each
 * click. The browser's own double click misses two taps of a pen that are a few
 * pixels apart.
 */
export const useDoubleTap = () => {
  const last = useRef<{ item: unknown; time: number } | null>(null);
  return useCallback((item: unknown): boolean => {
    const time = performance.now();
    const isSecond =
      last.current !== null &&
      last.current.item === item &&
      time - last.current.time < DOUBLE_TAP_TIMEOUT;
    last.current = isSecond ? null : { item, time };
    return isSecond;
  }, []);
};
