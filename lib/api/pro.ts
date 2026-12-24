import { apiFetch, type GetToken } from "./client";
import type { AdminHostPlan, EventComparison, EventInsights, GiveFreeProInput, HostPlan, ProBillingLink } from "./types";

/**
 * The Pro plan (docs/architecture.md, "Pro plan"; the shapes: ./types.ts).
 * Show nothing about it unless getMyPlan says `pro`, `billing.available` or
 * `billing.canManage`.
 */

/** The caller's own plan, suspended hosts included. ApiError 404 without an organiser application. */
export async function getMyPlan(getToken: GetToken) {
  const token = await getToken();
  return apiFetch<HostPlan>("/organisers/me/plan", { token });
}

/**
 * Pro's reports on one of the caller's own events. ApiError 402
 * `pro_required` (body.code) without Pro; 403 not an approved organiser; 404
 * not their event; 409 `external_ticketing` when its tickets are sold
 * elsewhere; 429 `rate_limited` with Retry-After (60 reports a minute per
 * account, both kinds together).
 */
export async function getEventInsights(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventInsights>(`/organisers/me/events/${encodeURIComponent(eventId)}/insights`, { token });
}

/** 2 to 5 of the caller's own events side by side, in this order. Errors as getEventInsights, and 400 `fieldErrors.events`. */
export async function compareEvents(eventIds: string[], getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventComparison>(`/organisers/me/insights/compare?events=${eventIds.map(encodeURIComponent).join(",")}`, { token });
}

/**
 * Stripe's page to subscribe on: send the browser there. ApiError 404
 * `billing_off`; 409 `already_subscribed` or `has_free_access`; 429; 502 / 503
 * `billing_unavailable`.
 */
export async function startProCheckout(getToken: GetToken) {
  const token = await getToken();
  return apiFetch<ProBillingLink>("/organisers/me/plan/checkout", { method: "POST", token });
}

/** Stripe's page for the card, invoices and cancelling, suspended hosts included. ApiError 404 `no_billing_account`; 429; 502. */
export async function openBillingPortal(getToken: GetToken) {
  const token = await getToken();
  return apiFetch<ProBillingLink>("/organisers/me/plan/portal", { method: "POST", token });
}

const adminPro = (organiserId: string) => `/admin/organisers/${encodeURIComponent(organiserId)}/pro`;

/** Admin only: an organiser's plan, and the free access they have. */
export async function adminGetHostPlan(organiserId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<AdminHostPlan>(adminPro(organiserId), { token });
}

/** Admin only: Pro for free until a date, in place of any running. ApiError 400 `fieldErrors`; 409 not approved; 503 `pro_unavailable`. */
export async function adminGiveFreePro(organiserId: string, input: GiveFreeProInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<AdminHostPlan>(adminPro(organiserId), { method: "POST", body: input, token });
}

/** Admin only: ends free access now. A subscription isn't touched. ApiError 400 `fieldErrors.reason`; 503 `pro_unavailable`. */
export async function adminEndFreePro(organiserId: string, reason: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<AdminHostPlan>(`${adminPro(organiserId)}/end`, { method: "POST", body: { reason }, token });
}
