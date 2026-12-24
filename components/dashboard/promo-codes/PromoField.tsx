import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { FORM_HINT, FORM_INPUT, FORM_LABEL } from "@/components/dashboard/editor/form-styles";

/** A field's error, as the event editor writes them: words under the control, which describes itself with them. */
export function PromoFieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} data-field-error="" className="text-sm leading-[1.3] tracking-[-0.0075em] text-foreground">
      {children}
    </p>
  );
}

/** One of the promo code forms' fields, in the event editor's own form styles: label, input, hint, error. */
export default function PromoField({
  id,
  label,
  hint,
  error,
  className = "",
  ref,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  ref?: Ref<HTMLInputElement>;
}) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label htmlFor={id} className={FORM_LABEL}>
        {label}
      </label>
      <input
        {...props}
        ref={ref}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={[error ? errorId : null, hint ? hintId : null].filter(Boolean).join(" ") || undefined}
        className={`${FORM_INPUT} ${className}`.trim()}
      />
      {error && <PromoFieldError id={errorId}>{error}</PromoFieldError>}
      {hint && (
        <p id={hintId} className={FORM_HINT}>
          {hint}
        </p>
      )}
    </div>
  );
}
