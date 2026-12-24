"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/Button";
import { validateDisplayName } from "@/lib/display-name";
import ActionErrorNotice from "./ActionErrorNotice";
import AdultCheckbox from "./AdultCheckbox";
import ConsentCopy from "./ConsentCopy";
import DisplayNameField from "./DisplayNameField";
import { pillClass } from "./shared";
import { useOptInFields, type OptInResult } from "./useOptInFields";

export type { OptInResult };

/**
 * First-time opt-in: pick a display name, confirm 18+, read what's shown to
 * whom, then submit. Takes the place of "Add yourself" once that's pressed.
 */
export default function OptInForm({
  onSubmit,
  onCancel,
  returnTo,
  startName,
}: {
  onSubmit: (displayName: string) => Promise<OptInResult>;
  onCancel: () => void;
  /** Where "Sign in" comes back to if the session has expired. */
  returnTo: string;
  /** The name on their own ticket, to start from. */
  startName?: string;
}) {
  // It can be longer than a display name can: then it's left for them to type.
  const start = startName && validateDisplayName(startName) === null ? startName.trim() : "";
  const { name, adult, message, busy, handleSubmit } = useOptInFields(onSubmit, { initialName: start, focusFirst: !start });
  // Opening the form (a user action) moves focus into it: to the name, or to its title when the name is there already,
  // so a phone's keyboard doesn't cover the rest.
  const titleRef = useRef<HTMLParagraphElement>(null);
  const filled = start !== "";
  useEffect(() => {
    if (filled) titleRef.current?.focus();
  }, [filled]);

  return (
    <form
      id="wg-form"
      aria-labelledby="wg-form-title"
      aria-busy={busy}
      noValidate
      onSubmit={handleSubmit}
      className="flex flex-col gap-5"
    >
      <p id="wg-form-title" ref={titleRef} tabIndex={-1} className="text-sm font-semibold focus:outline-none!">
        Add yourself to who&rsquo;s going
      </p>

      <DisplayNameField id="wg-name" {...name} />

      <AdultCheckbox id="wg-adult" {...adult} />

      <ConsentCopy id="wg-consent" className="text-sm leading-5 text-muted" />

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
