import { errorId } from "./editor-ids";

/** A field's error wiring: aria-invalid, and aria-describedby pointing at its error, while it has one. */
export function invalidProps(errors: Record<string, string>, key: string) {
  return {
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? errorId(key) : undefined,
  };
}

/** A field's error message, with the id invalidProps points at. */
export function fieldError(errors: Record<string, string>, name: string) {
  if (!errors[name]) return null;
  return (
    // The frames' error: the field's stroke turns Signal Orange (FORM_INPUT) and this says what to do, in Body/S, after the alert glyph (error-icon: never colour alone, brand-supplement.md §2.2).
    <p id={errorId(name)} className="text-sm leading-[1.3] tracking-[-0.0075em] text-foreground error-icon">
      {errors[name]}
    </p>
  );
}
