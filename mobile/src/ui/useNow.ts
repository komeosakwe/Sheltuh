import { useEffect, useState } from "react";

/**
 * The time now (ms), moving on every `everyMs`, so what depends on it stays current: the door's On now / Today /
 * Later and its window, and the fan side's Tonight, Ended and Get tickets.
 */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
