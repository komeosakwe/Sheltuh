import { useContext } from "react";
import { contentBoardEnabled } from "@/lib/content-board-flag";
import { AuthContext } from "@/lib/auth/AuthContext";

/** The sales tracker: the only admin page the sales role opens (and the pages under it: Connect Gmail). */
export const SALES_HREF = "/admin/sales";

/** Whether `pathname` is the sales tracker or a page under it. */
export function isSalesPath(pathname: string): boolean {
  return pathname === SALES_HREF || pathname.startsWith(`${SALES_HREF}/`);
}

/** The content board (docs/architecture-content-board.md): admins and the sales role, while NEXT_PUBLIC_CONTENT_BOARD is on. */
export const CONTENT_HREF = "/admin/content";

/** Whether `pathname` is the content board, and it's switched on. */
export function isContentPath(pathname: string): boolean {
  return contentBoardEnabled() && (pathname === CONTENT_HREF || pathname.startsWith(`${CONTENT_HREF}/`));
}

/** The admin pages the sales role opens: the sales tracker, and the content board while it's on. */
export function isSalesRolePath(pathname: string): boolean {
  return isSalesPath(pathname) || isContentPath(pathname);
}

/**
 * Whether the signed-in account has the sales role (and so isn't an admin): the admin pages show it the
 * sales tracker (and the content board, while it's on) and nothing else (AdminShell). A UI hint only: every /api/admin route checks the role
 * itself (requireAdmin, or requireSalesOrAdmin on the sales tracker's). Outside an AuthProvider: no.
 */
export function useSalesOnly(): boolean {
  const auth = useContext(AuthContext);
  return Boolean(auth?.configured && auth.status === "signed-in" && !auth.isAdmin && auth.isSales);
}
