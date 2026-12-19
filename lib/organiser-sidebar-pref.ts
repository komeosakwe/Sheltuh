import { createSidebarPref } from "./sidebar-pref";

/**
 * Whether the organiser's desktop sidebar is collapsed to its » button (Latte's FINAL "Org / Sidebar" 807:16303) or
 * expanded, remembered in this browser (lib/sidebar-pref.ts).
 */
export const ORGANISER_SIDEBAR_KEY = "sheltuh:organiser-sidebar";

/** [collapsed, toggle]: expanded on the server and on first paint, then this browser's choice. */
export const useOrganiserSidebarCollapsed = createSidebarPref(ORGANISER_SIDEBAR_KEY);
