"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import SignOutFailed from "@/components/auth/SignOutFailed";
import { CollapseIcon, ExpandIcon } from "@/components/dashboard/ui/icons";
import { useOptionalNavAccount } from "@/components/nav/useNavAccount";
import { useAuth } from "@/lib/auth/AuthContext";
import { useSignOutEverywhere } from "@/lib/auth/useSignOutEverywhere";
import { T } from "./admin-ui";
import AdminSubNav from "./AdminSubNav";

/** The sidebar's own buttons (« and Log out): what's filled under the pointer or keyboard on its dark fill. */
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
 *   again. On the right the panel (surface/page) flexes, rounded 16 at its right, 48px in, so at 1440
 *   it measures as the frames do and at 1920 it's wider.
 * - Below 1024px (the 390 frame, 807:10950): the places as a tab strip under the header, then the
 *   panel, rounded 16, 16px in from the screen's sides, 24 by 16 inside (32 and 24 on a tablet).
 *   Log out is the header menu's there.
 *
 * The panel is the skip link's target (components/SkipLink.tsx), so a keyboard user lands past the places.
 */
export default function AdminFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // The event editor needs the width for its form and preview beside it, so it opens with the sidebar
  // collapsed (807:16269); everywhere else it opens expanded. Opening or closing it holds for that page.
  const editor = /^\/admin\/events\/(new|[^/]+\/edit)\/?$/.test(pathname);
  const [toggled, setToggled] = useState<{ path: string; collapsed: boolean } | null>(null);
  const collapsed = toggled?.path === pathname ? toggled.collapsed : editor;
  const setCollapsed = (next: boolean) => setToggled({ path: pathname, collapsed: next });
  const auth = useAuth();
  const account = useOptionalNavAccount();
  const router = useRouter();
  const logOut = useSignOutEverywhere(auth, () => router.push("/"));
  const who = account?.name || auth.email || "";

  return (
    <div data-admin-body="" className="bg-surface pb-4 md:pb-8 lg:px-8 lg:pt-8 lg:pb-16 xl:px-16">
      <div data-admin-shell="" className={`flex flex-col lg:mx-auto lg:max-w-360 lg:flex-row lg:items-stretch ${collapsed ? "lg:gap-4" : ""}`}>
        {/* Below 1024px only the places show (display: contents), as the tab strip above the panel. */}
        <div
          data-admin-sidebar=""
          data-collapsed={collapsed ? "" : undefined}
          className={`contents lg:flex lg:shrink-0 lg:flex-col ${
            collapsed ? "" : "lg:w-66 lg:gap-2 lg:rounded-card lg:bg-(--sidebar) lg:px-4 lg:py-6"
          }`}
        >
          {collapsed ? (
            // Collapsed (807:16269): a single 48px button, which opens the sidebar again.
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-expanded={false}
              aria-label="Open the admin menu"
              className="hidden size-12 shrink-0 place-items-center rounded-control bg-(--sidebar) text-paper hover:opacity-85 lg:grid"
            >
              <ExpandIcon />
            </button>
          ) : (
            <div className="mb-4 hidden items-start gap-4 lg:flex">
              <div className="flex min-w-0 flex-1 items-start gap-4">
                <span aria-hidden="true" className={`grid size-12 shrink-0 place-items-center rounded-control bg-signal text-ink ${T.label}`}>
                  Ü
                </span>
                <p className="min-w-0 flex-1 text-paper">
                  <span className={`block ${T.label}`}>Sheltüh admin</span>
                  {who && <span className={`block truncate ${T.monoS}`}>{`${who} · Admin`}</span>}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                aria-expanded={true}
                aria-label="Close the admin menu"
                className={`${SIDEBAR_BUTTON} size-12 shrink-0 justify-center border-[1.5px] border-paper`}
              >
                <CollapseIcon />
              </button>
            </div>
          )}

          <AdminSubNav collapsed={collapsed} />

          {!collapsed && (
            <div className="mt-auto hidden flex-col gap-2 pt-8 lg:flex">
              <button
                type="button"
                onClick={logOut.signOut}
                aria-disabled={logOut.pending || undefined}
                className={`${SIDEBAR_BUTTON} h-12 w-full px-4 text-left ${T.label} !text-signal`}
              >
                {logOut.pending ? "Logging out…" : "Log out"}
              </button>
              {logOut.error && (
                <div data-surface="ink" className="bg-(--sidebar)">
                  <SignOutFailed
                    error={logOut.error}
                    onThisDeviceOnly={() => void logOut.signOutThisDevice()}
                    className="w-full"
                    actionClassName={`${SIDEBAR_BUTTON} label-button min-h-12 w-full px-4 text-left underline underline-offset-2`}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        <div
          data-admin-main=""
          data-skip-target=""
          tabIndex={-1}
          className={`mx-4 mt-4 flex min-w-0 flex-col rounded-card bg-background px-4 py-6 focus:outline-none md:mx-8 md:mt-6 md:p-6 lg:m-0 lg:flex-1 ${
            // The editor (no admin frame in the Figma) keeps 24px in, so its form and preview fit beside each other.
            editor ? "lg:p-6" : "lg:p-12"
          } ${collapsed ? "" : "lg:rounded-l-none"}`}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
