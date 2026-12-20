import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Manages a transient value that automatically resets to `initialValue` after `durationMs`
 * and cleans up its pending timer on unmount.
 */
export function useTransientState<T>(initialValue: T) {
  const [value, setValue] = useState<T>(initialValue);
  const timerRef = useRef<number | null>(null);
  const initialRef = useRef(initialValue);
  initialRef.current = initialValue;

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setValue(initialRef.current);
  }, []);

  const trigger = useCallback((nextValue: T, durationMs: number) => {
    setValue(nextValue);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setValue(initialRef.current);
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  return { value, trigger, clear } as const;
}
