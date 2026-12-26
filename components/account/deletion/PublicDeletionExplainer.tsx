import DemoNotice from "@/components/DemoNotice";
import { ButtonLink } from "@/components/ui/Button";
import { HOST_REPLY_DAYS, SALES_RECORDS_KEPT } from "@/lib/account-deletion";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { withNext } from "@/lib/safe-next-path";
import { DELETE_PUBLIC_HEAD } from "../account-heads";
import AccountPageHead from "../AccountPageHead";
import { linkClass } from "../ProfileCard";
import DeletionLists, { PrivacyDetailLine } from "./DeletionLists";
import { DeletionSection } from "./deletion-ui";

/** This page: where signing in comes back to. */
export const DELETE_ACCOUNT_PATH = "/account/delete";

function SupportLink() {
  return (
    <a href={`mailto:${SUPPORT_EMAIL}`} className={linkClass}>
      {SUPPORT_EMAIL}
    </a>
  );
}

/**
 * /account/delete for someone who isn't signed in (State A; it's the Google Play deletion URL) and in the demo:
 * how to delete an account in the app or here, what's deleted and kept, and the other situations (hosts, can't
 * sign in, no account). `selfServe` false (ACCOUNT_DELETION is off): support deletes it, so the steps are an email
 * and there's no Sign in. `demo`: accounts don't exist here, so no Sign in and a demo note
 * (docs/design/account-deletion.md §5.2).
 */
export default function PublicDeletionExplainer({ selfServe, demo = false }: { selfServe: boolean; demo?: boolean }) {
  return (
    <>
      <AccountPageHead {...DELETE_PUBLIC_HEAD} />
      <div className="flex flex-col gap-10">
        {demo && <DemoNotice>Accounts aren&rsquo;t available in this demo.</DemoNotice>}
        <DeletionSection id="deletion-how-title" title="How to delete it">
          {selfServe ? (
            <ol className="body-m flex list-decimal flex-col gap-2 pl-5">
              <li>If you have the Sheltüh app: sign in there, open Me, then the menu (⋯), Account and Delete account.</li>
              <li>On the web: sign in, then go to Settings and choose Delete your account. It brings you back here.</li>
              <li>You&rsquo;ll sign in again to confirm it&rsquo;s you, then confirm the deletion.</li>
            </ol>
          ) : (
            <p className="body-m">
              Email <SupportLink /> from the address on your account. We&rsquo;ll confirm it&rsquo;s you, then delete it.
            </p>
          )}
          {selfServe && !demo && (
            <div>
              <ButtonLink variant="solid" size="lg" href={withNext("/login", DELETE_ACCOUNT_PATH)} className="w-full sm:w-auto">
                Sign in
              </ButtonLink>
            </div>
          )}
        </DeletionSection>
        <DeletionLists bySupport={!selfServe} />
        <DeletionSection id="deletion-other-title" title="Other situations">
          <p className="body-m">
            Run a host page?{" "}
            {selfServe ? (
              <>
                You can&rsquo;t delete it yourself, because ticket buyers and payouts come first.{" "}
                {demo ? "Sign in on the live site to request deletion" : "Sign in and request deletion here"}, and
                we&rsquo;ll reply within {HOST_REPLY_DAYS} days.
              </>
            ) : (
              <>
                Email us too. Ticket buyers and payouts come first, so we&rsquo;ll reply within {HOST_REPLY_DAYS} days
                about closing it.
              </>
            )}{" "}
            {SALES_RECORDS_KEPT}
          </p>
          {selfServe && (
            <p className="body-m">
              Can&rsquo;t sign in? Email <SupportLink /> from the address on your account. We&rsquo;ll confirm it&rsquo;s
              you, then delete it.
            </p>
          )}
          <p className="body-m">
            Bought tickets without an account? There&rsquo;s no account to delete. Email <SupportLink /> and
            organisers will no longer see your name or email on their orders.
          </p>
        </DeletionSection>
        <PrivacyDetailLine />
      </div>
    </>
  );
}
