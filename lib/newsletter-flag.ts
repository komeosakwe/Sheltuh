/**
 * The weekly "what's on" email's sign-up controls (docs/architecture.md,
 * "Weekly email (beehiiv)") are dark-launched behind NEXT_PUBLIC_NEWSLETTER
 * (.env.example): "1" shows them (the footer's sign-up, the sign-up form's
 * tick box and Settings' switch), and lets /verify act on a tick. Anything
 * else (the default) and none of them is shown and /verify sends nothing.
 *
 * The UI only: the API routes and the cron stay as they are (a footer link
 * emailed before the switch went off can still be confirmed, and Settings'
 * state is kept). Turn it on last, after the Privacy Policy wording and the
 * migration (docs/DEPLOYMENT.md, "Weekly email (beehiiv)").
 *
 * A literal `process.env.NEXT_PUBLIC_…` reference, read when called: Next
 * inlines it at build time (redeploy after changing it), and tests can stub it.
 */
export function newsletterEnabled(): boolean {
  return process.env.NEXT_PUBLIC_NEWSLETTER === "1";
}
