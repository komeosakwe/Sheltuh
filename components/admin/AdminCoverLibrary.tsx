"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { LOGO_TYPES, logoFileError } from "@/components/dashboard/organiser-image-upload";
import { Button } from "@/components/ui/Button";
import { CharacterCount } from "@/components/ui/Field";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import { ApiError, type GetToken } from "@/lib/api/client";
import {
  adminAddLibraryCover,
  adminDeleteLibraryCover,
  adminGetCoverLibrary,
  adminMoveLibraryCover,
  adminUpdateLibraryCover,
  MAX_LIBRARY_COVER_ALT,
  MAX_LIBRARY_COVER_NAME,
  MAX_LIBRARY_COVERS,
  type AdminLibrary,
  type AdminLibraryCover,
} from "@/lib/api/cover-library";
import { useAuth } from "@/lib/auth/AuthContext";
import { ImageError, prepareCoverImage } from "@/lib/image";
import { actionErrorText } from "./action-error";
import { adminCardClass, AdminEmpty, adminInputClass, AdminSectionHead, adminTagClass, T } from "./admin-ui";
import AdminLibraryCoverImage from "./AdminLibraryCoverImage";

type Load = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; library: AdminLibrary };

const LIST_HEADING_ID = "banner-library-heading";

/** "Used by 1 host" / "Used by 3 hosts" / "Not used yet". */
export function usedByText(count: number): string {
  if (count === 0) return "Not used yet";
  return `Used by ${count.toLocaleString("en-AU")} ${count === 1 ? "host" : "hosts"}`;
}

/** An upload's error in plain words: the API's own for a 4xx, the image's for a file the browser couldn't prepare. */
function uploadErrorText(err: unknown): string {
  if (err instanceof ImageError) return err.message;
  if (err instanceof ApiError && err.status === 413) return "That image is over 4 MB. Choose a smaller one.";
  if (err instanceof ApiError && err.status === 503) return err.message || "Try again in a minute.";
  return actionErrorText(err, "Couldn’t add that banner. Try again.");
}

/**
 * /admin/banners: the banner library. Default banners admins upload (each
 * needs a name and alt text), reorder, hide from hosts and delete. Hosts pick
 * from the visible ones in their profile editor; picking copies it, so a host
 * using one keeps it when it's hidden or deleted. Before the database update
 * is applied the page says so and offers nothing to add.
 */
export default function AdminCoverLibrary() {
  const getToken = useAuth().getAccessToken;
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const pendingFocus = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    adminGetCoverLibrary(getToken).then(
      (library) => {
        if (!cancelled) setLoad({ status: "ready", library });
      },
      (err: unknown) => {
        if (!cancelled) setLoad({ status: "error", message: actionErrorText(err, "Couldn’t load the banners. Try again.") });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, getToken]);

  useEffect(() => {
    if (!pendingFocus.current) return;
    const element = document.getElementById(pendingFocus.current);
    if (!element) return;
    pendingFocus.current = null;
    element.focus();
  });

  /** Runs one change at a time; the library it answers with replaces the list. */
  async function change(
    key: string,
    request: () => Promise<AdminLibrary>,
    done: string,
    focusId?: string,
  ): Promise<string | null> {
    if (busy) return null;
    setBusy(key);
    setStatus("");
    try {
      const library = await request();
      setLoad({ status: "ready", library });
      setStatus(done);
      if (focusId) pendingFocus.current = focusId;
      return null;
    } catch (err) {
      return actionErrorText(err, "Couldn’t save that. Try again.");
    } finally {
      setBusy(null);
    }
  }

  if (load.status === "loading") return <LoadingState text="Loading banners…" />;
  if (load.status === "error") {
    return (
      <div className="flex flex-col items-start gap-3">
        <Notice tone="danger" role="alert">
          {load.message}
        </Notice>
        <Button variant="outline" size="sm" className="min-h-11" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  }

  const { setUp, items } = load.library;
  return (
    <>
      {setUp ? (
        <AddBannerForm
          full={items.length >= MAX_LIBRARY_COVERS}
          busy={busy !== null}
          getToken={getToken}
          onAdded={(library, name) => {
            setLoad({ status: "ready", library });
            setStatus(`Added “${name}”. Hosts can pick it now.`);
          }}
          claim={() => {
            if (busy) return false;
            setBusy("add");
            return true;
          }}
          release={() => setBusy(null)}
        />
      ) : (
        <Notice tone="info">
          Banners aren’t set up yet. They need a database update (20270103000000_cover_library.sql) before you can add
          any. Hosts don’t see a choice until then.
        </Notice>
      )}

      <section aria-labelledby={LIST_HEADING_ID} className="flex flex-col gap-4">
        <AdminSectionHead id={LIST_HEADING_ID} title="Banners" count={items.length} note="Hosts see them in this order" />
        {items.length === 0 ? (
          <AdminEmpty title="No banners yet">
            {setUp ? "Add one above. Hosts see a choice once there’s a banner they can pick." : "Nothing to show yet."}
          </AdminEmpty>
        ) : (
          <ol className="flex flex-col gap-4">
            {items.map((item, index) => (
              <BannerRow
                key={item.id}
                item={item}
                first={index === 0}
                last={index === items.length - 1}
                busy={busy}
                getToken={getToken}
                change={change}
                onDeleted={() => {
                  const next = items[index + 1] ?? items[index - 1];
                  pendingFocus.current = next ? `banner-${next.id}` : LIST_HEADING_ID;
                }}
              />
            ))}
          </ol>
        )}
      </section>
      <p role="status" className="sr-only">
        {status}
      </p>
    </>
  );
}

/** The form that adds a banner: the image, its name and its alt text, all required. */
function AddBannerForm({
  full,
  busy,
  getToken,
  onAdded,
  claim,
  release,
}: {
  full: boolean;
  busy: boolean;
  getToken: GetToken;
  onAdded: (library: AdminLibrary, name: string) => void;
  claim: () => boolean;
  release: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [altText, setAltText] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  function choose(picked: File | undefined) {
    if (!picked) return;
    const invalid = logoFileError(picked);
    setErrors((e) => ({ ...e, cover: invalid ?? "" }));
    if (invalid) {
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setFile(picked);
    setPreview(URL.createObjectURL(picked));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const next: Record<string, string> = {};
    if (!file) next.cover = "Choose an image.";
    if (!name.trim()) next.name = "Enter a name.";
    else if (Array.from(name.trim()).length > MAX_LIBRARY_COVER_NAME) next.name = `Use ${MAX_LIBRARY_COVER_NAME} characters or fewer.`;
    if (!altText.trim()) next.altText = "Enter alt text.";
    else if (Array.from(altText.trim()).length > MAX_LIBRARY_COVER_ALT) {
      next.altText = `Use ${MAX_LIBRARY_COVER_ALT} characters or fewer.`;
    }
    setErrors(next);
    const firstInvalid = (["cover", "name", "altText"] as const).find((field) => next[field]);
    if (firstInvalid) {
      document.getElementById(`banner-new-${firstInvalid}`)?.focus();
      return;
    }
    if (!file || !claim()) return;
    setSending(true);
    try {
      const prepared = await prepareCoverImage(file);
      const library = await adminAddLibraryCover(prepared.image, name.trim(), altText.trim(), getToken);
      const added = name.trim();
      setFile(null);
      setPreview(null);
      setName("");
      setAltText("");
      if (fileRef.current) fileRef.current.value = "";
      onAdded(library, added);
    } catch (err) {
      const fields = err instanceof ApiError ? err.fieldErrors : undefined;
      if (fields && (fields.name || fields.altText || fields.cover)) {
        setErrors({ name: fields.name ?? "", altText: fields.altText ?? "", cover: fields.cover ?? "" });
      } else {
        setFormError(uploadErrorText(err));
      }
    } finally {
      setSending(false);
      release();
    }
  }

  const describedBy = (field: string, ...notes: string[]) =>
    [errors[field] ? `banner-new-${field}-error` : "", ...notes].filter(Boolean).join(" ") || undefined;
  const errorLine = (field: string) =>
    errors[field] ? (
      <p id={`banner-new-${field}-error`} className="text-sm text-danger error-icon">
        {errors[field]}
      </p>
    ) : null;

  return (
    <section aria-labelledby="banner-new-heading" className={`${adminCardClass} flex flex-col gap-4 p-4 sm:p-6`}>
      <h2 id="banner-new-heading" className={T.h4}>
        Add a banner
      </h2>
      {full ? (
        <p className={`${T.bodyS} text-muted`}>
          The library is full ({MAX_LIBRARY_COVERS} banners). Delete one to add another.
        </p>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4" aria-busy={sending || undefined}>
          <div className="flex flex-col gap-2">
            <div className="relative aspect-7/2 w-full max-w-xl overflow-hidden rounded-control bg-surface">
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element -- a local object URL preview of the chosen file
                <img src={preview} alt="" className="size-full object-cover object-center" />
              ) : (
                <span className="flex size-full items-center justify-center text-xs text-muted">No image chosen</span>
              )}
            </div>
            <input
              ref={fileRef}
              id="banner-new-cover"
              type="file"
              accept={LOGO_TYPES.join(",")}
              onChange={(e) => choose(e.target.files?.[0])}
              aria-labelledby="banner-new-cover-label"
              aria-describedby={describedBy("cover", "banner-new-cover-hint")}
              aria-invalid={errors.cover ? true : undefined}
              className="peer sr-only"
            />
            <label
              id="banner-new-cover-label"
              htmlFor="banner-new-cover"
              className="inline-flex min-h-11 cursor-pointer items-center self-start rounded-control border border-foreground px-4 text-sm font-medium hover:bg-hover peer-focus-visible:outline-2 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-foreground max-sm:w-full max-sm:justify-center"
            >
              {file ? "Change image" : "Choose an image"}
            </label>
            <p id="banner-new-cover-hint" className={`${T.bodyS} text-muted`}>
              JPEG, PNG or WebP, up to 4 MB. Cropped to a wide 7:2 strip, 2240 × 640 px. Only use artwork we have the
              rights to.
            </p>
            {errorLine("cover")}
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="banner-new-name" className={T.bodySStrong}>
              Name
            </label>
            <input
              id="banner-new-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-required
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={describedBy("name", "banner-new-name-hint", "banner-new-name-count")}
              className={adminInputClass}
              autoComplete="off"
            />
            <p id="banner-new-name-hint" className={`${T.bodyS} text-muted`}>
              Hosts see this under it.
            </p>
            <CharacterCount id="banner-new-name-count" length={Array.from(name).length} max={MAX_LIBRARY_COVER_NAME} />
            {errorLine("name")}
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="banner-new-altText" className={T.bodySStrong}>
              Alt text
            </label>
            <textarea
              id="banner-new-altText"
              value={altText}
              onChange={(e) => setAltText(e.target.value)}
              rows={2}
              aria-required
              aria-invalid={errors.altText ? true : undefined}
              aria-describedby={describedBy("altText", "banner-new-altText-hint", "banner-new-altText-count")}
              className={`${adminInputClass} h-24 resize-y`}
            />
            <p id="banner-new-altText-hint" className={`${T.bodyS} text-muted`}>
              Describe the image for people who can’t see it.
            </p>
            <CharacterCount
              id="banner-new-altText-count"
              length={Array.from(altText).length}
              max={MAX_LIBRARY_COVER_ALT}
            />
            {errorLine("altText")}
          </div>

          {formError && (
            <Notice tone="danger" role="alert">
              {formError}
            </Notice>
          )}
          <Button type="submit" variant="solid" size="md" className="min-h-11 self-start max-sm:w-full" busy={busy}>
            {sending ? "Adding…" : "Add banner"}
          </Button>
        </form>
      )}
    </section>
  );
}

/** One banner in the list: its image, words and actions. */
function BannerRow({
  item,
  first,
  last,
  busy,
  getToken,
  change,
  onDeleted,
}: {
  item: AdminLibraryCover;
  first: boolean;
  last: boolean;
  busy: string | null;
  getToken: GetToken;
  change: (key: string, request: () => Promise<AdminLibrary>, done: string, focusId?: string) => Promise<string | null>;
  onDeleted: () => void;
}) {
  const id = item.id;
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const [name, setName] = useState(item.name);
  const [altText, setAltText] = useState(item.altText);
  const [hidden, setHidden] = useState(item.hidden);
  const [error, setError] = useState<string | null>(null);
  const headingId = `banner-${id}`;
  const anyBusy = busy !== null;
  const focusNext = useRef<string | null>(null);

  // Opening a form moves focus into it; closing one brings it back to its button.
  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  }, [mode]);

  function show(next: "view" | "edit" | "delete", focusId: string) {
    focusNext.current = focusId;
    setMode(next);
  }

  async function run(key: string, request: () => Promise<AdminLibrary>, done: string, focusId?: string) {
    setError(null);
    const failed = await change(key, request, done, focusId);
    if (failed) setError(failed);
    return failed === null;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const update = { name: name.trim(), altText: altText.trim(), hidden };
    if (!update.name || !update.altText) {
      setError(!update.name ? "Enter a name." : "Enter alt text.");
      return;
    }
    if (await run(`banner-${id}-save`, () => adminUpdateLibraryCover(id, update, getToken), `Saved “${update.name}”.`)) {
      show("view", `banner-${id}-edit`);
    }
  }

  const words = (
    <div className="flex min-w-0 flex-col gap-1">
      <h3 id={headingId} tabIndex={-1} className={`break-words outline-offset-2 ${T.label}`}>
        {item.name}
      </h3>
      <p className={`${T.bodyS} break-words text-muted`}>
        <span className="font-medium text-foreground">Alt text: </span>
        {item.altText}
      </p>
      <div className="flex flex-wrap gap-2 pt-1">
        {item.hidden && <span className={adminTagClass}>Hidden from hosts</span>}
        <span className={`${T.monoS} self-center text-muted`}>{usedByText(item.usedBy)}</span>
      </div>
    </div>
  );

  return (
    <li className={`${adminCardClass} flex flex-col gap-4 p-4 sm:p-6`} data-banner={id}>
      <div className="grid gap-4 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <AdminLibraryCoverImage url={item.smallUrl} alt={item.altText} getToken={getToken} />
        {words}
      </div>

      {mode === "edit" && (
        <form noValidate onSubmit={save} aria-labelledby={`banner-${id}-edit-title`} className="flex flex-col gap-3 border-l-2 border-foreground pl-4">
          <p id={`banner-${id}-edit-title`} className="text-sm font-semibold">
            Edit “{item.name}”
          </p>
          <label htmlFor={`banner-${id}-name`} className={T.bodySStrong}>
            Name
          </label>
          <input
            id={`banner-${id}-name`}
            value={name}
            maxLength={MAX_LIBRARY_COVER_NAME * 2}
            onChange={(e) => setName(e.target.value)}
            aria-required
            className={adminInputClass}
            autoComplete="off"
          />
          <label htmlFor={`banner-${id}-alt`} className={T.bodySStrong}>
            Alt text
          </label>
          <textarea
            id={`banner-${id}-alt`}
            value={altText}
            rows={2}
            onChange={(e) => setAltText(e.target.value)}
            aria-required
            className={`${adminInputClass} h-24 resize-y`}
          />
          <label className="inline-flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} className="size-5" />
            Hide from hosts
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="solid" size="sm" className="min-h-11" busy={anyBusy}>
              {busy === `banner-${id}-save` ? "Saving…" : "Save"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="min-h-11"
              onClick={() => {
                setError(null);
                show("view", `banner-${id}-edit`);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      {mode === "delete" && (
        <div role="group" aria-labelledby={`banner-${id}-delete-title`} className="flex flex-col gap-3 border-l-2 border-danger pl-4">
          <p id={`banner-${id}-delete-title`} className="text-sm font-semibold">
            Delete “{item.name}”?
          </p>
          <p className="text-sm">
            {item.usedBy > 0
              ? `${usedByText(item.usedBy)}. They keep it on their page; nobody else can pick it.`
              : "Hosts won’t be able to pick it any more."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              id={`banner-${id}-delete-confirm`}
              variant="danger"
              size="sm"
              className="min-h-11"
              busy={anyBusy}
              onClick={async () => {
                setError(null);
                onDeleted();
                const failed = await change(`banner-${id}-delete`, () => adminDeleteLibraryCover(id, getToken), `Deleted “${item.name}”.`);
                if (failed) setError(failed);
              }}
            >
              {busy === `banner-${id}-delete` ? "Deleting…" : "Delete banner"}
            </Button>
            <Button variant="outline" size="sm" className="min-h-11" onClick={() => show("view", `banner-${id}-delete`)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {mode === "view" && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={`Actions for ${item.name}`}>
          <Button
            id={`banner-${id}-up`}
            variant="outline"
            size="sm"
            className="min-h-11"
            aria-disabled={first || undefined}
            busy={busy === `banner-${id}-up`}
            onClick={() => {
              if (first || anyBusy) return;
              void run(`banner-${id}-up`, () => adminMoveLibraryCover(id, "up", getToken), `Moved “${item.name}” up.`, `banner-${id}-up`);
            }}
          >
            Move up
          </Button>
          <Button
            id={`banner-${id}-down`}
            variant="outline"
            size="sm"
            className="min-h-11"
            aria-disabled={last || undefined}
            busy={busy === `banner-${id}-down`}
            onClick={() => {
              if (last || anyBusy) return;
              void run(`banner-${id}-down`, () => adminMoveLibraryCover(id, "down", getToken), `Moved “${item.name}” down.`, `banner-${id}-down`);
            }}
          >
            Move down
          </Button>
          <Button
            id={`banner-${id}-visibility`}
            variant="outline"
            size="sm"
            className="min-h-11"
            busy={busy === `banner-${id}-visibility`}
            onClick={() => {
              if (anyBusy) return;
              const next = !item.hidden;
              void run(
                `banner-${id}-visibility`,
                () => adminUpdateLibraryCover(id, { name: item.name, altText: item.altText, hidden: next }, getToken),
                next ? `“${item.name}” is hidden from hosts.` : `Hosts can pick “${item.name}” now.`,
                `banner-${id}-visibility`,
              );
            }}
          >
            {item.hidden ? "Show to hosts" : "Hide from hosts"}
          </Button>
          <Button
            id={`banner-${id}-edit`}
            variant="outline"
            size="sm"
            className="min-h-11"
            onClick={() => {
              setName(item.name);
              setAltText(item.altText);
              setHidden(item.hidden);
              setError(null);
              show("edit", `banner-${id}-name`);
            }}
          >
            Edit
          </Button>
          <Button
            id={`banner-${id}-delete`}
            variant="outline"
            size="sm"
            className="min-h-11"
            onClick={() => {
              setError(null);
              show("delete", `banner-${id}-delete-confirm`);
            }}
          >
            Delete…
          </Button>
        </div>
      )}

      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
    </li>
  );
}
