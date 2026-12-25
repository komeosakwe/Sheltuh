"use client";

import { useRef, useState } from "react";
import { logoErrorMessage, logoFileError, LOGO_TYPES } from "@/components/dashboard/organiser-image-upload";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { adminAddOrganiserLogo, adminEmailForPicture } from "@/lib/api/admin";
import { ApiError, type GetToken } from "@/lib/api/client";
import type { AdminOrganiserRecord } from "@/lib/api/types";
import { prepareEventImage } from "@/lib/image";
import type { RecordActionLock } from "./OrganiserItem";

/**
 * "Add picture" for an approved host without one: a host we run ourselves has
 * no account to add their own from. Choosing a file sends it; the list then
 * announces it and shows it in the Logo row. To change a picture, remove it
 * first (RemoveContent), so a host's own is never written over. "Email them to
 * add one", for a host with an account, sends one email a press.
 */
export default function AddOrganiserPicture({
  item,
  getToken,
  onUpdated,
  lock,
}: {
  item: AdminOrganiserRecord;
  getToken: GetToken;
  onUpdated: (item: AdminOrganiserRecord, message: string) => void;
  lock: RecordActionLock;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState<"sending" | "sent" | null>(null);

  async function pick(file: File | undefined) {
    if (inputRef.current) inputRef.current.value = "";
    if (!file) return;
    const invalid = logoFileError(file);
    setError(invalid);
    if (invalid || !lock.claim("addLogo")) return;
    try {
      const record = await adminAddOrganiserLogo(item.organiserId, await prepareEventImage(file), getToken);
      lock.release();
      onUpdated(record, `Added ${item.displayName}’s picture.`);
    } catch (err) {
      lock.release();
      // The answers that are about the host, not the caller: the API's own words.
      const about = err instanceof ApiError && [403, 404, 409, 429].includes(err.status) ? err.message : null;
      setError(about ?? logoErrorMessage(err, "Couldn’t add that picture. Try again."));
    }
  }

  async function ask() {
    if (email) return;
    setError(null);
    setEmail("sending");
    try {
      await adminEmailForPicture(item.organiserId, getToken);
      setEmail("sent");
    } catch (err) {
      setEmail(null);
      setError(err instanceof ApiError ? err.message : "Couldn’t send that email. Try again.");
    }
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <input
        ref={inputRef}
        type="file"
        accept={LOGO_TYPES.join(",")}
        aria-label={`Picture for ${item.displayName}`}
        className="hidden"
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          className="min-h-11"
          busy={lock.inFlight !== null}
          onClick={() => inputRef.current?.click()}
        >
          {lock.inFlight === "addLogo" ? "Adding…" : "Add picture"}
        </Button>
        {item.ownerUserId && email !== "sent" && (
          <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            busy={email === "sending"}
            onClick={() => void ask()}
          >
            {email === "sending" ? "Sending…" : "Email them to add one"}
          </Button>
        )}
      </div>
      <p role="status" className="text-sm empty:hidden">
        {email === "sent" ? `Email sent to ${item.contactEmail}.` : ""}
      </p>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
    </div>
  );
}
