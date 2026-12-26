import type { SalesBoard, SalesLogEntry, SalesLogKind, SalesPerson, SalesPersonInput, SalesTargets, SalesTrack } from "@/lib/sales";
import { apiFetch, type GetToken } from "./client";

/** The sales tracker's calls (docs/architecture.md, "Sales tracker"). Admins only. */

export async function getSales(getToken: GetToken) {
  return apiFetch<SalesBoard>("/admin/sales", { token: await getToken() });
}

export type NewSalesPerson = { track: SalesTrack } & Partial<Pick<SalesPersonInput, "name" | "org" | "email" | "link" | "emailSource" | "notes">>;

/** Adds them all or none. Anyone whose email is already there is skipped. */
export async function addSalesPeople(people: NewSalesPerson[], getToken: GetToken) {
  return apiFetch<{ people: SalesPerson[]; skipped: number }>("/admin/sales/people", {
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
