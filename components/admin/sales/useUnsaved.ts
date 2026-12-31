import { useEffect, useRef } from "react";
import type { SalesCard } from "@/lib/sales";

/** Something that wasn't saved once whatever would have shown why has closed. `what`: "the reminder wasn’t saved". */
export type OnUnsaved = (person: SalesCard, what: string, err: unknown) => void;

/** For a save that fails: tells the page when this has closed meanwhile. True when it did, so there's nothing to show here. */
export function useUnsaved(person: SalesCard, onUnsaved: OnUnsaved) {
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  return (what: string, err: unknown): boolean => {
    if (shown.current) return false;
    onUnsaved(person, what, err);
    return true;
  };
}
