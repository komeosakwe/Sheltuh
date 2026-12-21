"use client";

import { Suspense, useState } from "react";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { useAuth } from "@/lib/auth/AuthContext";
import InviteForm from "./InviteForm";
import InviteQueue, { INVITES_HEADING_ID, isQueueReauthOwner } from "./InviteQueue";
import OrganiserLinksAdmin from "./OrganiserLinksAdmin";
import { AdminSectionHead, T } from "./admin-ui";

/**
 * /admin/invites (docs/architecture.md, "Account invites"): organiser links
 * (no email needed: "Organiser links"), the form to invite someone by email,
 * then the invites by status. A new invite reloads the list. After an
 * expired session, one sign-in form is shown (InlineReauth's fields have
 * fixed ids): `reauthOwner` says whose, the links' ("links:…"), the form's
 * ("form") or the list's (InviteQueue's owners); the others say so in words
 * only.
 */
export default function InvitesAdmin() {
  const auth = useAuth();
  const [created, setCreated] = useState(0);
  const [reauthOwner, setReauthOwner] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-10">
      {/* Two columns from xl (452 each, 48 apart at 1440), one under the other below that. */}
      <div className="grid grid-cols-1 items-start gap-10 xl:grid-cols-2 xl:gap-12">
        <OrganiserLinksAdmin getToken={auth.getAccessToken} reauthOwner={reauthOwner} onClaimReauth={setReauthOwner} />
        <section aria-labelledby="invite-form-heading" className="flex min-w-0 flex-col gap-6">
          <AdminSectionHead id="invite-form-heading" title="Invite someone" />
          {/* On a phone the list is a long scroll below the form. */}
          <a
            href={`#${INVITES_HEADING_ID}`}
            className={`-mt-4 inline-flex min-h-11 items-center self-start ${T.bodyS} underline underline-offset-4 sm:hidden`}
          >
            Jump to invites
          </a>
          <InviteForm
            getToken={auth.getAccessToken}
            onCreated={() => {
              setCreated((n) => n + 1);
              // The list reloads: whatever it had going (a sign-in included) no longer applies.
              setReauthOwner((owner) => (isQueueReauthOwner(owner) ? null : owner));
            }}
            reauthOwner={reauthOwner}
            onClaimReauth={setReauthOwner}
          />
        </section>
      </div>
      {/* The filter lives in the URL (useSearchParams), so the list renders on the client. */}
      <Suspense fallback={<LoadingState text="Loading…" />}>
        <InviteQueue
          getToken={auth.getAccessToken}
          refreshKey={created}
          reauthOwner={reauthOwner}
          onClaimReauth={setReauthOwner}
        />
      </Suspense>
    </div>
  );
}
