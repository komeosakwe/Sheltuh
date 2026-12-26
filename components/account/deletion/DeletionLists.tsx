import Link from "next/link";
import {
  deletedWithAccount,
  HOST_KEPT_ITEM,
  keptAfterDeletion,
  ORGANISER_APPLICATION_ITEM,
} from "@/lib/account-deletion";
import { linkClass } from "../ProfileCard";
import { DeletionSection, SquareList } from "./deletion-ui";

/** The deleted list's h2: the delete page's first section once it has loaded after Try again (focus goes there). */
export const DELETED_TITLE_ID = "deletion-deleted-title";

/** Where "More detail is in our privacy policy" goes: the policy's account deletion section. */
export const PRIVACY_DELETION_HREF = "/privacy#account-deletion";

/** "More detail is in our privacy policy." */
export function PrivacyDetailLine() {
  return (
    <p className="body-s text-muted">
      More detail is in our{" "}
      <Link href={PRIVACY_DELETION_HREF} className={linkClass}>
        privacy policy
      </Link>
      .
    </p>
  );
}

/**
 * What's deleted straight away and what's kept, and for how long, from the shared copy (lib/account-deletion.ts):
 * the web page, the app and the privacy policy say the same. `withdrawsBuyerDetails`: AccountDeletionState's (signed
 * out, the usual case: a confirmed email). `host`: support closes this account with its host page, so the
 * organiser-application line goes and HOST_KEPT_ITEM is added. `bySupport`: support deletes it, so "straight away"
 * isn't said. `privacyLine`: "More detail…" under the kept list.
 */
export default function DeletionLists({
  withdrawsBuyerDetails = true,
  host = false,
  bySupport = false,
  privacyLine = false,
}: {
  withdrawsBuyerDetails?: boolean;
  host?: boolean;
  bySupport?: boolean;
  privacyLine?: boolean;
}) {
  const deleted = deletedWithAccount(withdrawsBuyerDetails);
  const kept = keptAfterDeletion(withdrawsBuyerDetails);
  const title = host ? "What goes when your account is closed" : bySupport ? "What’s deleted" : "What’s deleted straight away";
  return (
    <>
      <DeletionSection id={DELETED_TITLE_ID} title={title} focusable>
        <SquareList items={host ? deleted.filter((item) => item !== ORGANISER_APPLICATION_ITEM) : deleted} />
      </DeletionSection>
      <DeletionSection id="deletion-kept-title" title="What’s kept, and for how long">
        <SquareList items={host ? [...kept, HOST_KEPT_ITEM] : kept} />
        {privacyLine && <PrivacyDetailLine />}
      </DeletionSection>
    </>
  );
}
