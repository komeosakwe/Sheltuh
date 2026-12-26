import type { SalesBoard, SalesLogEntry, SalesLogKind, SalesPerson, SalesPersonInput, SalesTargets, SalesTrack } from "@/lib/sales";
import { apiFetch, type GetToken } from "./client";

/** The sales tracker's calls (docs/architecture.md, "Sales tracker"). Admins only. */

export async function getSales(getToken: GetToken) {
  return apiFetch<SalesBoard>("/admin/sales", { token: await getToken() });
}

export type NewSalesPerson = { track: SalesTrack } & Partial<Pick<SalesPersonInput, "name" | "org" | "email" | "link" | "emailSource" | "notes">>;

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
  return apiFetch<{ people: SalesPerson[]; skipped: number; stopped: number }>("/admin/sales/people", {
    method: "POST",
    body: { people },
    token: await getToken(),
  });
}

const personPath = (personId: string) => `/admin/sales/people/${encodeURIComponent(personId)}`;

/** Changes only the fields given. ApiError 409 (fieldErrors.email) when someone else has the email. */
export async function updateSalesPerson(personId: string, changes: Partial<SalesPersonInput>, getToken: GetToken) {
  return apiFetch<SalesPerson>(personPath(personId), { method: "PATCH", body: changes, token: await getToken() });
}

export async function deleteSalesPerson(personId: string, getToken: GetToken) {
  return apiFetch<void>(personPath(personId), { method: "DELETE", token: await getToken() });
}

export async function logSales(personId: string, kind: SalesLogKind, note: string, getToken: GetToken) {
  return apiFetch<{ entry: SalesLogEntry; person: SalesPerson }>(`${personPath(personId)}/log`, {
    method: "POST",
    body: { kind, note },
    token: await getToken(),
  });
}

export async function deleteSalesLog(entryId: string, getToken: GetToken) {
  return apiFetch<void>(`/admin/sales/log/${encodeURIComponent(entryId)}`, { method: "DELETE", token: await getToken() });
}

export async function setSalesTargets(targets: SalesTargets, getToken: GetToken) {
  return apiFetch<SalesTargets>("/admin/sales/targets", { method: "PATCH", body: targets, token: await getToken() });
}
