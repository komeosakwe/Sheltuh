import type { ApiError } from "@/lib/api/client";

/**
 * A weekly email route's 400 in words a person can act on: the consent
 * version's field error ("This form is out of date. Reload the page and try
 * again.") if there is one, else the first field error, rather than the
 * generic `error` line, which points at highlighted fields these forms don't
 * have. Undefined when the error carries no field errors.
 */
export function firstFieldError(err: ApiError): string | undefined {
  const fields = err.fieldErrors;
  if (!fields) return undefined;
  return fields.consentVersion ?? Object.values(fields).find((message) => typeof message === "string" && message !== "");
}
