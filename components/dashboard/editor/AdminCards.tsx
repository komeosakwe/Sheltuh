import { type ReactNode } from "react";
import { type GetToken } from "@/lib/api/client";
import AdminOrganiserPicker, { type PickedOrganiser } from "@/components/admin/AdminOrganiserPicker";
import EditorCard from "@/components/dashboard/editor/EditorCard";
import { PLATFORM_FREE_ONLY } from "@/components/dashboard/editor/draft";
import type { AdminEventRecord, EventRecord } from "@/lib/api/types";
import { type TicketingMode } from "@/lib/ticketing";
import { FORM_HINT, FORM_INPUT, FORM_LABEL } from "@/components/dashboard/editor/form-styles";
import { SECTION_TITLE } from "@/components/dashboard/editor/editor-ids";
import type { Dispatch, SetStateAction } from "react";
import { fieldError as fieldErrorOf } from "@/components/dashboard/editor/field-errors";

/** Admin authoring: whose event it is (a new one picks its organiser, or creates a platform-managed one). */
export function AdminOrganiserCard({
  isAdmin,
  initial,
  createdId,
  current,
  organiser,
  setOrganiser,
  platformManaged,
  saveToken,
  errors,
  setErrors,
}: {
  isAdmin: boolean;
  initial: EventRecord | AdminEventRecord | undefined;
  createdId: string | null;
  current: EventRecord | undefined;
  organiser: PickedOrganiser | null;
  setOrganiser: (picked: PickedOrganiser | null) => void;
  platformManaged: boolean;
  saveToken: GetToken;
  errors: Record<string, string>;
  setErrors: Dispatch<SetStateAction<Record<string, string>>>;
}) {
  return (
    <>
      {isAdmin && (
        <EditorCard title="Event organiser">
          {/* Once it's created, whose it is (the steps' left column has no summary to say so). */}
          {(initial || createdId) && (
            <p className="text-sm leading-[1.3] text-foreground">
              {`${current?.organiserName ?? organiser?.displayName ?? ""}${platformManaged ? " (platform-managed)" : ""}`.trim() || "Organiser not loaded"}
            </p>
          )}
          {!initial && !createdId && (
            <AdminOrganiserPicker
              getToken={saveToken}
              value={organiser}
              onChange={(picked) => {
                setOrganiser(picked);
                setErrors((prev) => {
                  const next = { ...prev };
                  delete next.organiserId;
                  return next;
                });
              }}
              error={errors.organiserId}
            />
          )}
          {/* Frame 807:12529 adds "Payouts go to Sheltüh.": not so (a platform-managed organiser sells free tickets
              only, PLATFORM_FREE_ONLY), so that half isn't shown. */}
          {!initial && !createdId && <p className={FORM_HINT}>Platform-managed = run by Sheltüh, no organiser account.</p>}
          {initial?.status === "published" && <p className="text-sm text-muted">Published: changes go live when you save.</p>}
          {platformManaged && (
            <p className="border-l-2 border-foreground px-4 py-2 text-sm text-muted">
              {PLATFORM_FREE_ONLY} Its events are checked in at the door by an admin.
            </p>
          )}
        </EditorCard>
      )}
    </>
  );
}

/** Admin authoring: where the tickets are sold (on Sheltüh, or on another site: its address, and free or a price from). */
export function AdminTicketingCard({
  isAdmin,
  ticketingMode,
  setTicketingMode,
  externalTicketUrl,
  setExternalTicketUrl,
  externalFree,
  setExternalFree,
  errors,
  priceFromField,
}: {
  isAdmin: boolean;
  ticketingMode: TicketingMode;
  setTicketingMode: (mode: TicketingMode) => void;
  externalTicketUrl: string;
  setExternalTicketUrl: (url: string) => void;
  externalFree: boolean;
  setExternalFree: (free: boolean) => void;
  errors: Record<string, string>;
  priceFromField: ReactNode;
}) {
  const fieldError = (name: string) => fieldErrorOf(errors, name);
  return (
    <>
      {isAdmin && (
        <EditorCard titled={false}>
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-3">
              <h3 className={SECTION_TITLE}>Where are tickets sold?</h3>
            </legend>
            <div className="flex flex-wrap gap-x-5 text-sm text-foreground">
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="radio"
                  name="ticketingMode"
                  value="sheltuh"
                  checked={ticketingMode === "sheltuh"}
                  onChange={() => setTicketingMode("sheltuh")}
                />
                On Sheltüh
              </label>
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="radio"
                  name="ticketingMode"
                  value="external"
                  checked={ticketingMode === "external"}
                  onChange={() => setTicketingMode("external")}
                />
                On another site
              </label>
            </div>
            {fieldError("ticketingMode")}
            {ticketingMode === "external" && (
              <>
                <div className="flex flex-col gap-2">
                  <label htmlFor="externalTicketUrl" className={FORM_LABEL}>
                    Ticket page address
                  </label>
                  <input
                    id="externalTicketUrl"
                    type="url"
                    inputMode="url"
                    placeholder="https://"
                    value={externalTicketUrl}
                    onChange={(e) => setExternalTicketUrl(e.target.value)}
                    aria-invalid={Boolean(errors.externalTicketUrl)}
                    aria-describedby={errors.externalTicketUrl ? "externalTicketUrl-error" : undefined}
                    className={FORM_INPUT}
                  />
                  {errors.externalTicketUrl && (
                    <p id="externalTicketUrl-error" className="text-sm text-danger error-icon">
                      {errors.externalTicketUrl}
                    </p>
                  )}
                </div>
                <label className="flex min-h-11 items-center gap-2 text-sm text-foreground">
                  <input type="checkbox" checked={externalFree} onChange={(e) => setExternalFree(e.target.checked)} />
                  Entry is free
                </label>
                {!externalFree && priceFromField}
              </>
            )}
          </fieldset>
        </EditorCard>
      )}
    </>
  );
}

/** Admin authoring: the note for the event's log, and whether saving publishes it. */
export function AdminPublishCard({
  isAdmin,
  initial,
  createdId,
  reason,
  setReason,
  publish,
  setPublish,
  errors,
}: {
  isAdmin: boolean;
  initial: EventRecord | AdminEventRecord | undefined;
  createdId: string | null;
  reason: string;
  setReason: (reason: string) => void;
  publish: boolean;
  setPublish: (publish: boolean) => void;
  errors: Record<string, string>;
}) {
  return (
    <>
      {isAdmin && (
        <EditorCard title="Save and publish">
          {initial && (
            <div className="flex flex-col gap-2">
              <label htmlFor="admin-reason" className={FORM_LABEL}>
                Note for the event&rsquo;s log (optional; the organiser sees it)
              </label>
              <textarea
                id="admin-reason"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                aria-invalid={Boolean(errors.reason)}
                aria-describedby={errors.reason ? "admin-reason-error" : "admin-reason-hint"}
                className={FORM_INPUT}
              />
              {errors.reason ? (
                <p id="admin-reason-error" className="text-sm text-danger error-icon">
                  {errors.reason}
                </p>
              ) : (
                <p id="admin-reason-hint" className="text-xs text-muted">
                  Needed to change where an approved event&rsquo;s tickets are sold.
                </p>
              )}
            </div>
          )}
          {initial?.status !== "published" && (
            <label className="flex min-h-11 items-center gap-2 text-sm text-foreground">
              <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} />
              {initial || createdId ? "Publish when saved" : "Publish straight away"}
            </label>
          )}
        </EditorCard>
      )}
    </>
  );
}
