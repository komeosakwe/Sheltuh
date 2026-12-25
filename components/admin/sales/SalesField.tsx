import type { ReactNode } from "react";
import { T } from "../admin-ui";

/** A labelled field in a sales sheet: the label above, an error under it (the control points at `{id}-error`). */
export default function SalesField({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className={T.bodySStrong}>
        {label}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="text-sm text-danger error-icon">
          {error}
        </p>
      )}
    </div>
  );
}

/** The control's id, and its error's when it has one. */
export const fieldProps = (id: string, error?: string) => ({
  id,
  "aria-invalid": error ? (true as const) : undefined,
  "aria-describedby": error ? `${id}-error` : undefined,
});
