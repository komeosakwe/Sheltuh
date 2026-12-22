"use client";

import { useCallback } from "react";

/**
 * Who shows the sign-in form after a session expired. InlineReauth's fields
 * have fixed ids, so a page with more than one place that can need it (an
 * event editor and the panels under it) shares one owner; without these props
 * a panel always shows its own.
 */
export interface ReauthProps {
  reauthOwner?: string | null;
  onClaimReauth?: (owner: string | null) => void;
}

export interface Reauth {
  /** This panel shows the sign-in form. */
  owned: boolean;
  claim: () => void;
  /** Gives the form up, if this panel has it. */
  release: () => void;
}

/** A panel's share of the page's one sign-in form, under its own `name`; on its own (no props) it always has it. */
export function useReauthOwner(name: string, { reauthOwner, onClaimReauth }: ReauthProps): Reauth {
  const shared = onClaimReauth !== undefined;
  const owned = !shared || reauthOwner === name;
  const claim = useCallback(() => onClaimReauth?.(name), [name, onClaimReauth]);
  const release = useCallback(() => {
    if (reauthOwner === name) onClaimReauth?.(null);
  }, [name, reauthOwner, onClaimReauth]);
  return { owned, claim, release };
}
