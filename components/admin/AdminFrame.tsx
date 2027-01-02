"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import SignOutFailed from "@/components/auth/SignOutFailed";
import DashSideNav from "@/components/dashboard/ui/DashSideNav";
import { useOptionalNavAccount } from "@/components/nav/useNavAccount";
import { useAuth } from "@/lib/auth/AuthContext";
import { useSignOutEverywhere } from "@/lib/auth/useSignOutEverywhere";
import { T } from "./admin-ui";
import AdminSubNav from "./AdminSubNav";
import { useSalesOnly } from "./sales-access";

/** The sidebar's Log out: what's filled under the pointer or keyboard on its dark fill. */
const SIDEBAR_BUTTON =
  "flex items-center rounded-control text-paper focus-visible:outline-paper hover:bg-paper/10 focus-visible:bg-paper/10 motion-safe:transition-colors";

/**
 * The admin console's frame (Latte's FINAL "05 · Admin console", 807:10885, and its Dark twin, 816:37515;
 * the sidebar is "Admin / Sidebar · 1201", 807:16237), around every admin page for an admin (AdminShell):
 *
 * - From 1024px: the page on surface/muted, the frame as wide as the main pages' column (up to 1440px,
 *   32px in from the sides, 64px from 1280px: the owner, 18 Dec 2026), 32px below the header and 64px
 *   above the footer. On its left the 264px sidebar (surface/inverse: black, the warm near-black in
 *   Dark), rounded 16, 24 by 16 in: the orange "Ü" tile, "Sheltüh admin" and who's signed in, the «
 *   button, the places (AdminSubNav) 32px below, and the orange Log out at the bottom. It runs the
 *   height of the page's panel. « closes it to the single 48px » button (807:16269), which opens it
 *   again; the panel and the page beside it ease between the two (DashSideNav). On the right the panel
 *   (surface/page) flexes, rounded 16 at its right, 48px in, so at 1440 it measures as the frames do and
 *   at 1920 it's wider.
 * - 768–1023px: the same side panel, always as its » (16px left of the panel), which opens the same
 *   sidebar as a drawer over the page; the panel 32px in from the screen's sides, 24 inside.
 * - Below 768px (the 390 frame, 807:10950): the places as a tab strip under the header, then the
 *   panel, rounded 16, 16px in from the screen's sides, 24 by 16 inside. Log out is the header menu's there.
 *
 * The panel is the skip link's target (components/SkipLink.tsx), so a keyboard user lands past the places.
 */
export default function AdminFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // The event editor needs the width for its form and preview beside it, and sales and the content board for their boards, so they open
  // with the sidebar collapsed (807:16269); everywhere else it opens expanded. Opening or closing it holds for that page.
  const wide = /^\/admin\/(events\/(new|[^/]+\/edit)|sales|content)\/?$/.test(pathname);
  const [toggled, setToggled] = useState<{ path: string; collapsed: boolean } | null>(null);
  const collapsed = toggled?.path === pathname ? toggled.collapsed : wide;
  const setCollapsed = (next: boolean) => setToggled({ path: pathname, collapsed: next });
  const auth = useAuth();
  const account = useOptionalNavAccount();
  const router = useRouter();
  const logOut = useSignOutEverywhere(auth, () => router.push("/"));
  const who = account?.name || auth.email || "";
  // The sales role (AdminShell frames only the sales tracker for it): named for what it is.
  const salesOnly = useSalesOnly();

  return (
    <div data-admin-body="" className="bg-surface pb-4 md:px-8 md:pt-6 md:pb-8 lg:pt-8 lg:pb-16 xl:px-16">
      <AdminSubNav variant="tabs" />
      <div data-admin-shell="" className="flex flex-col md:flex-row md:items-stretch lg:mx-auto lg:max-w-360">
        <DashSideNav
          name="admin"
          placement="beside"
          drawerLabel="Admin menu"
          showLabel="Open the admin menu"
          hideLabel="Close the admin menu"
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
          head={(button) => (
            <div className="flex items-start gap-4">
              <div className="flex min-w-0 flex-1 items-start gap-4">
                <span aria-hidden="true" className={`grid size-12 shrink-0 place-items-center rounded-control bg-signal text-ink ${T.label}`}>
                  Ü
                </span>
                <p className="min-w-0 flex-1 text-paper">
                  <span className={`block ${T.label}`}>{salesOnly ? "Sheltüh sales" : "Sheltüh admin"}</span>
                  {who && <span className={`block truncate ${T.monoS}`}>{`${who} · ${salesOnly ? "Sales" : "Admin"}`}</span>}
                </p>
              </div>
              {button}
            </div>
          )}
        >
          {(onNavigate) => (
            <div className="-mt-2 flex flex-1 flex-col">
              <AdminSubNav onNavigate={onNavigate} />
              <div className="mt-auto flex flex-col gap-2 pt-8">
                <button
                  type="button"
                  onClick={logOut.signOut}
                  aria-disabled={logOut.pending || undefined}
                  className={`${SIDEBAR_BUTTON} h-12 w-full px-4 text-left ${T.label} !text-signal`}
                >
                  {logOut.pending ? "Logging out…" : "Log out"}
                </button>
                {logOut.error && (
                  <SignOutFailed
                    error={logOut.error}
                    onThisDeviceOnly={() => void logOut.signOutThisDevice()}
                    className="w-full"
                    actionClassName={`${SIDEBAR_BUTTON} label-button min-h-12 w-full px-4 text-left underline underline-offset-2`}
                  />
                )}
              </div>
            </div>
          )}
        </DashSideNav>

        <div
          data-admin-main=""
          data-skip-target=""
          tabIndex={-1}
          className={`mx-4 mt-4 flex min-w-0 flex-col rounded-card bg-background px-4 py-6 focus:outline-none md:m-0 md:flex-1 md:p-6 motion-safe:transition-[border-radius] motion-safe:duration-200 ${
            // The editor and sales (no admin frames in the Figma) keep 24px in, so what's side by side fits.
            wide ? "lg:p-6" : "lg:p-12"
          } ${collapsed ? "" : "lg:rounded-l-none"}`}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
