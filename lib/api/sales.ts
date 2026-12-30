import type {
  SalesAddress,
  SalesCard,
  SalesCrm,
  SalesLogEntry,
  SalesLogKind,
  SalesPersonInput,
  SalesRecord,
  SalesTargets,
  SalesTrack,
} from "@/lib/sales";
import { ApiError, apiFetch, type GetToken } from "./client";

/** The sales tracker's calls (docs/architecture.md, "Sales tracker"). Admins only. */

/** Everyone, without their history: what the four views share. */
export async function getSalesCrm(getToken: GetToken) {
  return apiFetch<SalesCrm>("/admin/sales/board", { token: await getToken() });
}

export type NewSalesPerson = { track: SalesTrack } & Partial<Pick<SalesPersonInput, "name" | "org" | "email" | "emailLabel" | "link" | "emailSource" | "notes" | "source">>;

/** Google's page to allow reading a mailbox. */
export async function startSalesMailbox(getToken: GetToken) {
  return apiFetch<{ url: string }>("/admin/sales/mailboxes/start", { method: "POST", token: await getToken() });
}

export async function connectSalesMailbox(code: string, state: string, getToken: GetToken) {
  return apiFetch<{ email: string }>("/admin/sales/mailboxes", { method: "POST", body: { code, state }, token: await getToken() });
}

/** `revoked` is false when Google still has our permission on its books: the admin removes it there. */
export async function disconnectSalesMailbox(mailboxId: string, getToken: GetToken) {
  return apiFetch<{ revoked: boolean }>(`/admin/sales/mailboxes/${encodeURIComponent(mailboxId)}`, { method: "DELETE", token: await getToken() });
}

/** Adds someone Claude found to a column, or (null) says they aren't sales. */
export async function answerSalesFound(foundId: string, track: SalesTrack | null, getToken: GetToken) {
  return apiFetch<void>(`/admin/sales/found/${encodeURIComponent(foundId)}`, { method: "POST", body: { track }, token: await getToken() });
}

/** Adds them all or none. Anyone whose email is already there is skipped, and so is anyone deleted after asking us to stop (`stopped`). */
export async function addSalesPeople(people: NewSalesPerson[], getToken: GetToken) {
  return apiFetch<{ people: SalesCard[]; skipped: number; stopped: number }>("/admin/sales/people", {
    method: "POST",
    body: { people },
    token: await getToken(),
  });
}

const personPath = (personId: string) => `/admin/sales/people/${encodeURIComponent(personId)}`;

/** One person and their history. ApiError 404 when they've been deleted. */
export async function getSalesRecord(personId: string, getToken: GetToken) {
  return apiFetch<SalesRecord>(personPath(personId), { token: await getToken() });
}

/**
 * Changes only the fields given. `was`: what those fields showed on screen; if
 * someone has changed one since, nothing is saved (`isPersonChanged`). To move
 * someone, send `placeOf(column)`; closing also needs `closeReason`, with a
 * future `askAgainOn` for "not_now" or a `closeNote` for "other". ApiError 409
 * (fieldErrors.email) when someone else has the email, or asked us to stop.
 */
export async function updateSalesPerson(personId: string, changes: Partial<SalesPersonInput>, getToken: GetToken, was?: Partial<SalesPersonInput>) {
  return apiFetch<SalesCard>(personPath(personId), { method: "PATCH", body: was ? { ...changes, was } : changes, token: await getToken() });
}

/** Someone else changed them since they were loaded: load them again. */
export const isPersonChanged = (err: unknown) => err instanceof ApiError && err.status === 409 && err.body?.code === "person_changed";

/** What to do with someone's addresses: their main one is changed with the rest of them (`updateSalesPerson`). */
export type SalesAddressChange =
  | { add: Pick<SalesAddress, "email" | "label" | "emailSource"> }
  | { id: string; set: Partial<Pick<SalesAddress, "email" | "label" | "emailSource">> }
  | { id: string; main: true }
  | { id: string; remove: true };

/**
 * Adds, changes, removes or makes main one of someone's other addresses.
 * Answers with the person as they are now. ApiError 409 (fieldErrors.email)
 * when someone else has the address, or it asked us to stop; 404 when the
 * person or the address has gone.
 */
export async function changeSalesAddress(personId: string, change: SalesAddressChange, getToken: GetToken) {
  const token = await getToken();
  if ("add" in change) return apiFetch<SalesCard>(`${personPath(personId)}/emails`, { method: "POST", body: change.add, token });
  const path = `${personPath(personId)}/emails/${encodeURIComponent(change.id)}`;
  if ("remove" in change) return apiFetch<SalesCard>(path, { method: "DELETE", token });
  return apiFetch<SalesCard>(path, { method: "PATCH", body: "main" in change ? { main: true } : change.set, token });
}

export async function deleteSalesPerson(personId: string, getToken: GetToken) {
  return apiFetch<void>(personPath(personId), { method: "DELETE", token: await getToken() });
}

export async function logSales(personId: string, kind: SalesLogKind, note: string, getToken: GetToken) {
  return apiFetch<{ entry: SalesLogEntry; person: SalesCard }>(`${personPath(personId)}/log`, {
    method: "POST",
    body: { kind, note },
    token: await getToken(),
  });
}

export async function deleteSalesLog(entryId: string, getToken: GetToken) {
  return apiFetch<void>(`/admin/sales/log/${encodeURIComponent(entryId)}`, { method: "DELETE", token: await getToken() });
}

/** Changes the tracks given; answers with all of them. */
export async function setSalesTargets(targets: Partial<SalesTargets>, getToken: GetToken) {
  return apiFetch<SalesTargets>("/admin/sales/targets", { method: "PATCH", body: targets, token: await getToken() });
}
