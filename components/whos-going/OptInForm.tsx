"use client";

import { Button } from "@/components/ui/Button";
import ActionErrorNotice from "./ActionErrorNotice";
import AdultCheckbox from "./AdultCheckbox";
import ConsentCopy from "./ConsentCopy";
import DisplayNameField from "./DisplayNameField";
import { pillClass } from "./shared";
import { useOptInFields, type OptInResult } from "./useOptInFields";

export type { OptInResult };

/**
 * First-time opt-in: pick a display name, confirm 18+, read what's shown to
 * whom, then submit. Opened as a disclosure under "Add yourself".
 */
export default function OptInForm({
  onSubmit,
  onCancel,
  returnTo,
}: {
  onSubmit: (displayName: string) => Promise<OptInResult>;
  onCancel: () => void;
  /** Where "Sign in" comes back to if the session has expired. */
  returnTo: string;
}) {
  // Opening the form (a user action) moves focus to its first field.
  const { name, adult, message, busy, handleSubmit } = useOptInFields(onSubmit, { focusFirst: true });

  return (
    <form
      id="wg-form"
      aria-labelledby="wg-form-title"
      aria-busy={busy}
      noValidate
      onSubmit={handleSubmit}
      className="flex flex-col gap-5"
    >
      <p id="wg-form-title" className="text-sm font-semibold">
        Add yourself to who&rsquo;s going
      </p>

      <DisplayNameField id="wg-name" {...name} />

      <AdultCheckbox id="wg-adult" {...adult} />

      <ConsentCopy id="wg-consent" />

      {message && <ActionErrorNotice message={message} returnTo={returnTo} />}

      <div className="flex flex-col gap-3 sm:flex-row">
        {/* busy, not disabled, so focus stays put and a failure can be retried from here. */}
        <Button type="submit" variant="solid" size="md" busy={busy} aria-describedby="wg-consent" className={pillClass}>
          {busy ? "Adding you…" : "Show me as going"}
        </Button>
        <Button variant="outline" size="md" busy={busy} onClick={onCancel} className={pillClass}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
