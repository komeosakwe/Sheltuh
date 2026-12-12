/**
 * What the dashboards' sidebars share: a place in their nav, and how it says it's where you are. The organiser's
 * sidebar is components/dashboard/OrganiserSidebarBody.tsx (with OrganiserNav.tsx), the customer account's
 * components/account/AccountSidebar.tsx.
 */

/** One place in a sidebar's nav. */
export interface DashNavItem {
  key: string;
  label: string;
  href: string;
  /**
   * The place you're in: true or "page" on its own page (aria-current="page"), "true" on a page
   * inside it (an event's editor is in Events), "location" on a page under it the link doesn't go
   * to (a received ticket, under My tickets).
   */
  current: boolean | "page" | "true" | "location";
}

export function ariaCurrent(current: DashNavItem["current"]): "page" | "true" | "location" | undefined {
  if (current === true || current === "page") return "page";
  return current === false ? undefined : current;
}
