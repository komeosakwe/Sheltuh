import { apiFetch, type GetToken } from "./client";
import type { MyNewsletter, MyNewsletterInput, NewsletterConfirmResult, NewsletterSubscribeInput, NewsletterSubscribeResult } from "./types";

/**
 * The weekly "what's on" email (docs/architecture.md, "Weekly email
 * (beehiiv)"). Show the wording from lib/newsletter.ts and send its version:
 * that's what's recorded as the person's consent. Errors carry `body.code`
 * (NewsletterErrorCode in ./types); `newsletter_unavailable` (503) means the
 * feature isn't switched on yet on this deploy: hide or disable the control.
 */

/**
 * The footer form (public): emails a confirmation link to `email`. Resolves
 * with `{status: "confirmation_sent", expiresInHours}` (202) whatever the
 * address's history: show "check your inbox". `nl_hp` is the hidden honeypot
 * field's value, as the browser filled it.
 *
 * ApiError: 400 (fieldErrors `email` / `consentVersion`; `body.code`
 * `email_typo` / `email_no_mail` with `body.suggestion`), 429 (`rate_limited`),
 * 503 (`newsletter_busy`, or `newsletter_unavailable`).
 */
export async function subscribeToNewsletter(input: NewsletterSubscribeInput): Promise<NewsletterSubscribeResult> {
  return apiFetch<NewsletterSubscribeResult>("/newsletter/subscribe", { method: "POST", body: input });
}

/**
 * The confirm page (public): confirms with the token from the emailed link's
 * `#token=` fragment, on a button press. ApiError 400 malformed, 404 unknown,
 * 409 `newsletter_link_used`, 410 `newsletter_link_expired`, 503
 * `newsletter_unavailable`.
 */
export async function confirmNewsletter(token: string): Promise<NewsletterConfirmResult> {
  return apiFetch<NewsletterConfirmResult>("/newsletter/confirm", { method: "POST", body: { token } });
}

/**
 * Signed in with a verified email: whether the account's address gets the
 * weekly email. ApiError 401, 403 (email not verified), 503
 * `newsletter_unavailable`; or the abort error if `signal` aborted.
 */
export async function getMyNewsletter(getToken: GetToken, signal?: AbortSignal): Promise<MyNewsletter> {
  const token = await getToken();
  return apiFetch<MyNewsletter>("/me/newsletter", { token, signal });
}

/**
 * Signed in with a verified email: turns the weekly email on (with the
 * sign-up's or Settings' consent version) or off, for the account's own
 * address. Call it after sign-up only once the email is verified. ApiError
 * 400 (fieldErrors `subscribed` / `consentVersion`), 401, 403, 429
 * (`rate_limited`), 503 `newsletter_unavailable`.
 */
export async function setMyNewsletter(input: MyNewsletterInput, getToken: GetToken): Promise<MyNewsletter> {
  const token = await getToken();
  return apiFetch<MyNewsletter>("/me/newsletter", { method: "PUT", body: input, token });
}
