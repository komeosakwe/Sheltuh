"use client";

import { useRef, type ComponentProps, type RefObject } from "react";
import { adminFieldButtonClass, AdminSearch } from "../admin-ui";

type Props = Omit<ComponentProps<typeof AdminSearch>, "trailing" | "inputRef"> & { inputRef?: RefObject<HTMLInputElement | null> };

/** An admin search that's answered as you type: Clear is there whenever there's something to clear, so the browser's own × isn't. */
export default function SalesSearch({ inputRef: given, ...props }: Props) {
  const own = useRef<HTMLInputElement>(null);
  const inputRef = given ?? own;
  return (
    <div className={`[&_input::-webkit-search-cancel-button]:appearance-none ${props.value ? "[&_input]:pr-20" : ""}`}>
      <AdminSearch
        {...props}
        inputRef={inputRef}
        trailing={
          props.value && (
            <button
              type="button"
              aria-label="Clear search"
              className={adminFieldButtonClass}
              onClick={() => {
                props.onChange("");
                inputRef.current?.focus();
              }}
            >
              Clear
            </button>
          )
        }
      />
    </div>
  );
}
