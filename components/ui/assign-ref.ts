import type { Ref, RefObject } from "react";

/** Gives `value` to `ref`, whichever kind it is: for a component that needs its element too, as well as its parent. */
export function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === "function") ref(value);
  else if (ref) (ref as RefObject<T | null>).current = value;
}
