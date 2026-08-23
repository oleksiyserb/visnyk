import { useEffect, useState } from 'react';

/**
 * Holds a value still until typing stops. Without it every keystroke is its own query key
 * and its own request, and the answers can arrive out of order.
 */
export function useDebounced<T>(value: T, delayMs = 250): T {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return settled;
}
