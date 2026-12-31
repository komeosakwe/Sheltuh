import { redirect } from "next/navigation";

/**
 * /dashboard/settings is the organiser's Settings page, which lives at /dashboard/profile (lib/organiser-nav.ts). A
 * temporary redirect, so browsers don't remember it if Settings moves here later.
 */
export default function DashboardSettingsPage() {
  redirect("/dashboard/profile");
}
