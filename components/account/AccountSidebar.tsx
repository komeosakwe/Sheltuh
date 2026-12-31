"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId } from "react";
import SignOutFailed from "@/components/auth/SignOutFailed";
import MemberAvatar from "@/components/members/MemberAvatar";
import { ariaCurrent } from "@/components/dashboard/ui/DashSidebar";
import type { AccountSummary } from "@/lib/api/types";
import { useAccountSidebarCollapsed } from "@/lib/account-sidebar-pref";
import { useSignOutEverywhere } from "@/lib/auth/useSignOutEverywhere";
import { shownCount } from "@/lib/counts";
import type { NavAccount } from "@/components/nav/useNavAccount";
import type { AccountNavItem } from "./useAccountNav";

/** The FINAL frames' chevrons: « collapses the sidebar, » opens it. */
function Chevrons({ pointing }: { pointing: "left" | "right" }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 fill-none stroke-current" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
      <path d={pointing === "left" ? "M12 6l-6 6 6 6M18 6l-6 6 6 6" : "M12 6l6 6-6 6M6 6l6 6-6 6"} />
    </svg>
  );
}

const rowClass = "flex min-h-12 items-center rounded-control motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out";
const quietHover = "hover:bg-paper/10 focus-visible:bg-paper/10";

/** Collapsed, the » alone: the sidebar's black (warm near-black in Dark) as a 48px square, radius 8, no edge. */
const COLLAPSED_TOGGLE =
  "flex size-12 shrink-0 items-center justify-center rounded-control bg-[var(--sidebar)] text-paper hover:bg-signal hover:text-ink motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out";

/**
 * The desktop account sidebar (Latte's FINAL "User / Sidebar · 1201", 771:15140): a 264px card (radius 16, px 16,
 * py 24) down the panel's left, 24px clear of the page beside it; black in Light and warm near-black in Dark
 * (`--sidebar`, app/globals.css). The member's photo in a 48px rounded square (radius 8; the header avatar's photo,
 * from the same profile and fetch), else their initial (Medium 16) on the orange square; 16px on, their name
 * (Medium 16) and @handle (Mono 12), and the « button that collapses it. 32px under that, the five places as 48px
 * rows (radius 8, Medium 16), the current one filled orange with black words; counts 16px after the word as Mono 12
 * pills (px 8, radius 8): white with a black number, orange for unread messages, black with an orange number on
 * the current row. "Log out" in orange at the foot.
 *
 * Collapsed (State=Collapsed: "a single menu button") it's only the black » at the panel's top left, and the page
 * takes the width; remembered in this browser (lib/account-sidebar-pref.ts). The toggle is one button throughout
 * (aria-expanded), so focus stays on it; the places stay mounted (hidden) while collapsed. If Log out fails it
 * comes back out, to say why. The organiser's sidebar (components/dashboard/OrganiserNav.tsx) is its own.
 */
export default function AccountSidebar({
  account,
  items,
  summary,
}: {
  account: NavAccount;
  items: AccountNavItem[];
  summary: AccountSummary | null;
}) {
  const router = useRouter();
  const navId = useId();
  const [tuckedIn, toggle] = useAccountSidebarCollapsed();
  const { auth } = account;
  const signedIn = auth.configured && auth.status === "signed-in";
  const handle = summary?.username ? `@${summary.username}` : null;
  const initial = signedIn ? account.name.trim().charAt(0).toUpperCase() : "";

  // Signs out everywhere; if that fails they're still signed in, and it says so under Log out.
  const logOut = useSignOutEverywhere(auth, () => router.push("/"));
  const collapsed = tuckedIn && !logOut.error;

  const button = (
    <button
      type="button"
      onClick={toggle}
      aria-expanded={!collapsed}
      aria-controls={navId}
      aria-label="Account sidebar"
      title={collapsed ? "Expand the sidebar" : "Collapse the sidebar"}
      data-account-sidebar-toggle=""
      className={collapsed ? COLLAPSED_TOGGLE : `border-control flex size-12 shrink-0 items-center justify-center rounded-control border-foreground text-foreground ${quietHover}`}
    >
      <Chevrons pointing={collapsed ? "right" : "left"} />
    </button>
  );

  return (
    <aside
      data-surface={collapsed ? undefined : "ink"}
      data-account-sidebar=""
      data-collapsed={collapsed ? "" : undefined}
      aria-label="Your account"
      className={`hidden shrink-0 flex-col lg:flex ${collapsed ? "pt-6 pl-6" : "mr-6 w-66 gap-8 rounded-card px-4 py-6"}`}
    >
      {/* One tree either way, so the toggle is the same button and keeps focus. */}
      <div className={collapsed ? "flex" : "flex items-center justify-between gap-4"}>
        {!collapsed && (
          <div className="flex min-w-0 items-center gap-4">
            {/* Fetched once on screen (lazy), so never on a phone or tablet, where the sidebar is display:none. */}
            <span aria-hidden="true" data-account-avatar="" className="flex shrink-0">
              <MemberAvatar
                name={account.name}
                url={signedIn ? account.profile?.avatarThumbUrl : undefined}
                getToken={auth.getAccessToken}
                size="card"
                shape="rounded"
                lazy
                fallback={
                  <span className="dash-label flex size-full items-center justify-center rounded-control bg-signal text-ink">{initial}</span>
                }
              />
            </span>
            <div className="flex min-w-0 flex-col">
              {signedIn && <p className="dash-label truncate text-foreground">{account.name}</p>}
              {signedIn && handle && <p className="dash-mono-s truncate text-foreground">{handle}</p>}
            </div>
          </div>
        )}
        {button}
      </div>
      <div hidden={collapsed} className="flex w-full flex-1 flex-col">
      <nav id={navId} aria-label="Account" className="w-full">
          <ul className="flex flex-col gap-2">
            {items.map((item) => {
              const current = ariaCurrent(item.current ? (item.currentKind ?? "page") : false);
              const on = current !== undefined;
              return (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    aria-current={current}
                    data-account-nav={item.key}
                    className={`${rowClass} dash-label gap-4 px-4 py-2 ${on ? "bg-signal text-ink" : `text-foreground ${quietHover}`}`}
                  >
                    {/* The count's words sit in the label's box, so the link is named "Saved, 12 events". */}
                    <span className="min-w-0 flex-1 truncate">
                      {item.label}
                      {item.countText && <span className="sr-only">{item.countText}</span>}
                    </span>
                    {item.count != null && (
                      <span
                        aria-hidden="true"
                        data-account-count=""
                        className={`dash-mono-s shrink-0 rounded-badge px-2 tabular-nums ${
                          on ? "bg-ink text-signal" : item.alert ? "bg-signal text-ink" : "bg-paper text-ink"
                        }`}
                      >
                        {shownCount(item.count)}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div aria-hidden="true" className="flex-1" />
        {signedIn && (
          <button
            type="button"
            onClick={logOut.signOut}
            aria-disabled={logOut.pending || undefined}
            className={`${rowClass} dash-label w-full px-4 py-2 text-left text-signal ${quietHover}`}
          >
            {logOut.pending ? "Logging out…" : "Log out"}
          </button>
        )}
        {signedIn && logOut.error && (
          <SignOutFailed
            error={logOut.error}
            onThisDeviceOnly={() => void logOut.signOutThisDevice()}
            className="w-full px-4"
            actionClassName={`label-button flex min-h-12 w-full items-center rounded-control text-left text-foreground underline underline-offset-2 ${quietHover}`}
          />
        )}
      </div>
    </aside>
  );
}
