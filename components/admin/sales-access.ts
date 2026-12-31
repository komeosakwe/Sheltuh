import { useContext } from "react";
import { AuthContext } from "@/lib/auth/AuthContext";

/** The sales tracker: the only admin page the sales role opens (and the pages under it: Connect Gmail). */
export const SALES_HREF = "/admin/sales";

/** Whether `pathname` is the sales tracker or a page under it. */
export function isSalesPath(pathname: string): boolean {
  return pathname === SALES_HREF || pathname.startsWith(`${SALES_HREF}/`);
}

/**
 * Whether the signed-in account has the sales role (and so isn't an admin): the admin pages show it the
 * sales tracker and nothing else (AdminShell). A UI hint only: every /api/admin route checks the role
 * itself (requireAdmin, or requireSalesOrAdmin on the sales tracker's). Outside an AuthProvider: no.
 */
export function useSalesOnly(): boolean {
  const auth = useContext(AuthContext);
  return Boolean(auth?.configured && auth.status === "signed-in" && !auth.isAdmin && auth.isSales);
}

/**
 * Whether the signed-in account may delete this person, or take their do not contact mark off: an admin
 * anyone; the sales role only someone it added (`createdBy`). Marking anyone is everyone's (Spam Act: a
 * request to stop is honoured whoever hears it). A UI hint only: the API refuses the rest (403).
 */
export function useMayRemove(person: { createdBy?: string | null }): boolean {
  const auth = useContext(AuthContext);
  const salesOnly = useSalesOnly();
  return !salesOnly || (Boolean(auth?.userId) && person.createdBy === auth?.userId);
}
