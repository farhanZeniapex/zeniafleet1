import { useState, useEffect } from "react";

/**
 * Debounces a rapidly changing value (e.g. search input) by `delayMs`
 * so large table filters only recompute after the user pauses typing.
 */
export function useDebouncedValue(value, delayMs = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
