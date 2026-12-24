"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { validateDisplayName } from "@/lib/display-name";
import { ADULT_ERROR } from "./AdultCheckbox";
import { GENERIC_MUTATION_ERROR } from "./shared";

/** What the parent reports back after trying to save; null = done (the form is about to close). */
export type OptInResult = { fieldErrors?: Record<string, string>; message?: string } | null;

/**
 * The first-time opt-in's two answers, a display name and the 18+ confirmation (never ticked for anyone), with their
 * checks and the API's own field errors. Shared by the event page's form (OptInForm) and the one straight after
 * buying (BookedGoing).
 */
export function useOptInFields(
  onSubmit: (displayName: string) => Promise<OptInResult>,
  { initialName = "", focusFirst = false }: { initialName?: string; /** Focus the name as the form opens. */ focusFirst?: boolean } = {},
) {
  const [name, setName] = useState(initialName);
  const [adult, setAdult] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [adultError, setAdultError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const adultRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusFirst) nameRef.current?.focus();
  }, [focusFirst]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setMessage(null);
    const nextNameError = validateDisplayName(name);
    const nextAdultError = adult ? null : ADULT_ERROR;
    setNameError(nextNameError);
    setAdultError(nextAdultError);
    if (nextNameError || nextAdultError) {
      (nextNameError ? nameRef : adultRef).current?.focus();
      return;
    }

    setBusy(true);
    const result = await onSubmit(name.trim());
    if (!result) return; // Saved: the parent replaces this form.
    setBusy(false);
    const serverName = result.fieldErrors?.displayName ?? null;
    const serverAdult = result.fieldErrors?.adultConfirmed ? ADULT_ERROR : null;
    setNameError(serverName);
    setAdultError(serverAdult);
    setMessage(result.message ?? (serverName || serverAdult ? null : GENERIC_MUTATION_ERROR));
    if (serverName) nameRef.current?.focus();
    else if (serverAdult) adultRef.current?.focus();
  }

  return {
    name: { value: name, onChange: setName, error: nameError, inputRef: nameRef },
    adult: { checked: adult, onChange: setAdult, error: adultError, inputRef: adultRef },
    message,
    busy,
    handleSubmit,
  };
}
