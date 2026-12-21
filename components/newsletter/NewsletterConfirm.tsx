"use client";

import EmailLinkAction, { linkActionError } from "@/components/EmailLinkAction";
import { confirmNewsletter } from "@/lib/api/newsletter";

/**
 * /newsletter/confirm#token=…: the footer's double opt-in. Someone who signed
 * up for the weekly "what's on" email confirms from the emailed link by
 * pressing Confirm (never on opening it, so a mail scanner subscribes nobody).
 * The token leaves the address bar as soon as it's read (EmailLinkAction).
 * Expired (410) and used (409) links say what to do; an unknown or malformed
 * one is "This link isn't valid". An unconfirmed link is deleted soon after it
 * expires, so an unknown one (404) also says how long links last.
 */
export default function NewsletterConfirm() {
  return (
    <EmailLinkAction
      title="Confirm your weekly email"
      intro={
        <p>
          One email a week with what&rsquo;s on. Every email has a link to unsubscribe. Didn&rsquo;t ask for this? Close
          this page and we won&rsquo;t send you anything.
        </p>
      }
      action="Confirm"
      busyLabel="Confirming…"
      working="Confirming…"
      run={confirmNewsletter}
      done={() => ({
        title: "You’re on the list",
        body: <p>Look out for what&rsquo;s on each week. Every email has a link to unsubscribe.</p>,
        links: [{ href: "/events", label: "See what’s on now" }],
      })}
      error={(err) =>
        linkActionError(err, "confirm your sign-up", (apiError) => {
          if (apiError.status === 410) {
            return {
              title: "This link has expired",
              message: "Sign up again at the bottom of any page.",
              retry: false,
            };
          }
          if (apiError.status === 409) {
            return {
              title: "This link has already been used",
              message: "Each link works once. To sign up again, use the form at the bottom of any page.",
              retry: false,
            };
          }
          if (apiError.status === 404) {
            return {
              title: "This link isn’t valid",
              message:
                "Open it straight from your email, making sure the whole link is used. Links work for 72 hours: for an older one, sign up again at the bottom of any page.",
              retry: false,
            };
          }
          if (apiError.status === 503) {
            return {
              title: "Email sign-up isn’t available right now",
              message: "Try again later.",
              retry: true,
            };
          }
          return null;
        })
      }
    />
  );
}
