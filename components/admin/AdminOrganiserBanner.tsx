"use client";

import { useEffect, useRef, useState } from "react";
import { coverErrorMessage } from "@/components/dashboard/OrganiserCoverField";
import { LOGO_TYPES, logoFileError } from "@/components/dashboard/organiser-image-upload";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { ApiError, type GetToken } from "@/lib/api/client";
import {
  adminGetOrganiserCoverChoices,
  adminSetOrganiserLibraryCover,
  adminUploadOrganiserCover,
  type AdminLibraryCover,
  type CoverChoices,
} from "@/lib/api/cover-library";
import type { AdminOrganiserRecord } from "@/lib/api/types";
import { prepareCoverImage } from "@/lib/image";
import { actionErrorText } from "./action-error";
import { adminTagClass } from "./admin-ui";
import AdminLibraryCoverImage from "./AdminLibraryCoverImage";
import type { RecordActionLock } from "./OrganiserItem";

type Choices = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; value: CoverChoices<AdminLibraryCover> };

/** An admin's upload or pick failing: the API's own words for what's about the host, the image's otherwise. */
function bannerErrorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError && [404, 409, 429].includes(err.status)) return err.message;
  if (err instanceof ApiError && err.status === 503 && err.body?.code === "cover_library_unavailable") return err.message;
  if (err instanceof ApiError && err.status === 400) return err.fieldErrors?.cover ?? actionErrorText(err, fallback);
  return coverErrorMessage(err, fallback);
}

/**
 * "Change banner…" for an approved host (their cover, the wide image at the
 * top of their page): upload one for them, or set one from the banner
 * library (hidden ones too), replacing theirs. Logged on their log as the
 * Sheltüh team's edit. Removing it is "Remove cover…" (RemoveContent), with a
 * reason. One change to the record at a time (`lock`).
 */
export default function AdminOrganiserBanner({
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
  const id = item.organiserId;
  const openId = `banner-open-${id}`;
  const titleId = `banner-title-${id}`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<Choices>({ status: "loading" });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    adminGetOrganiserCoverChoices(id, getToken).then(
      (value) => {
        if (!cancelled) setChoices({ status: "ready", value });
      },
      (err: unknown) => {
        if (!cancelled) setChoices({ status: "error", message: actionErrorText(err, "Couldn’t load the banners.") });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, id, getToken]);

  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  }, [open]);

  function close() {
    focusNext.current = openId;
    setOpen(false);
    setError(null);
  }

  async function upload(file: File | undefined) {
    if (inputRef.current) inputRef.current.value = "";
    if (!file) return;
    const invalid = logoFileError(file);
    setError(invalid);
    if (invalid || !lock.claim("cover")) return;
    setPending("upload");
    try {
      const prepared = await prepareCoverImage(file);
      const record = await adminUploadOrganiserCover(id, prepared.image, getToken);
      lock.release();
      setPending(null);
      setOpen(false);
      onUpdated(record, `Changed ${item.displayName}’s banner.`);
    } catch (err) {
      lock.release();
      setPending(null);
      setError(bannerErrorText(err, "Couldn’t upload that banner. Try again."));
    }
  }

  async function pick(banner: AdminLibraryCover) {
    if (!lock.claim("cover")) return;
    setError(null);
    setPending(banner.id);
    try {
      const record = await adminSetOrganiserLibraryCover(id, banner.id, getToken);
      lock.release();
      setPending(null);
      setOpen(false);
      onUpdated(record, `${item.displayName}’s banner is “${banner.name}” now.`);
    } catch (err) {
      lock.release();
      setPending(null);
      setError(bannerErrorText(err, "Couldn’t change the banner. Try again."));
    }
  }

  if (!open) {
    return (
      <Button
        id={openId}
        variant="outline"
        size="sm"
        className="min-h-11"
        onClick={() => {
          focusNext.current = titleId;
          setChoices({ status: "loading" });
          setOpen(true);
        }}
      >
        {item.coverUrl ? "Change banner…" : "Add banner…"}
      </Button>
    );
  }

  const busy = lock.inFlight !== null;
  return (
    <div role="group" aria-labelledby={titleId} className="flex w-full flex-col gap-4 border-l-2 border-foreground pl-4" data-admin-banner="">
      <p id={titleId} tabIndex={-1} className="text-sm font-semibold outline-offset-2">
        {item.displayName}’s banner
      </p>
      <p className="text-sm text-muted">Replaces theirs at once. It’s kept on their log as a change by the Sheltüh team.</p>

      <div className="flex flex-wrap gap-2">
        <input
          ref={inputRef}
          type="file"
          accept={LOGO_TYPES.join(",")}
          aria-label={`Banner for ${item.displayName}`}
          className="hidden"
          onChange={(e) => void upload(e.target.files?.[0])}
        />
        <Button variant="outline" size="sm" className="min-h-11" busy={busy} onClick={() => inputRef.current?.click()}>
          {pending === "upload" ? "Uploading…" : "Upload a banner"}
        </Button>
        <Button variant="outline" size="sm" className="min-h-11" onClick={close}>
          Cancel
        </Button>
      </div>

      {choices.status === "loading" && <p className="text-sm text-muted">Loading banners…</p>}
      {choices.status === "error" && <p className="text-sm text-danger error-icon">{choices.message}</p>}
      {choices.status === "ready" && choices.value.items.length === 0 && (
        <p className="text-sm text-muted">No banners in the library yet. Add them in Banners.</p>
      )}
      {choices.status === "ready" && choices.value.items.length > 0 && (
        <section aria-label="From the banner library" className="flex flex-col gap-3">
          <p className="text-sm font-medium">Or use one from the library</p>
          <ul className="grid gap-4 sm:grid-cols-2">
            {choices.value.items.map((banner) => {
              const chosen = banner.id === choices.value.chosenId;
              return (
                <li key={banner.id} className="flex flex-col gap-2">
                  <AdminLibraryCoverImage url={banner.smallUrl} alt={banner.altText} getToken={getToken} />
                  <p id={`banner-name-${id}-${banner.id}`} className="text-sm font-medium break-words">
                    {banner.name}
                  </p>
                  {banner.hidden && <span className={`${adminTagClass} self-start`}>Hidden from hosts</span>}
                  {chosen ? (
                    <p className="text-sm font-semibold">
                      <span aria-hidden="true">✓ </span>
                      Their banner now
                    </p>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="min-h-11 self-start"
                      aria-describedby={`banner-name-${id}-${banner.id}`}
                      busy={busy}
                      onClick={() => void pick(banner)}
                    >
                      {pending === banner.id ? "Saving…" : "Use this banner"}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
    </div>
  );
}
