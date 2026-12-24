import { PASSWORD_RULES } from "~/shared";

/** What each of the web's rules (lib/auth/password-rules.ts) asks for, as a password's missing part. */
const NEEDS: Record<string, string> = {
  length: "at least 8 characters",
  upper: "an uppercase letter",
  lower: "a lowercase letter",
  number: "a number",
};

/**
 * What a password is missing, said only once a submit has failed (the rules aren't shown before; owner decision,
 * 19 Dec): "Your password needs at least 8 characters and a number." Undefined when it meets every rule, or is empty
 * (the form asks for one instead). The web's rules decide; Supabase still has the last word.
 */
export function passwordMissing(password: string): string | undefined {
  if (!password) return undefined;
  const missing = PASSWORD_RULES.filter((rule) => !rule.met(password)).map((rule) => NEEDS[rule.id] ?? rule.label.toLowerCase());
  if (missing.length === 0) return undefined;
  const list = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
  return `Your password needs ${list}.`;
}
