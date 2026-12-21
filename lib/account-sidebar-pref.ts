import { createSidebarPref } from "./sidebar-pref";

/**
 * Whether the account sidebar is tucked in (the icon rail) or out (Latte's "User / Sidebar · 1201": expanded, as
 * every page frame draws it), remembered in this browser (lib/sidebar-pref.ts).
 */
export const ACCOUNT_SIDEBAR_KEY = "sheltuh:account-sidebar";

/** [collapsed, toggle]: expanded on the server and on first paint, then this browser's choice. */
export const useAccountSidebarCollapsed = createSidebarPref(ACCOUNT_SIDEBAR_KEY);
