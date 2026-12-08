"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, type ReactNode } from "react";
import SignOutFailed from "@/components/auth/SignOutFailed";
import MemberAvatar from "@/components/members/MemberAvatar";
import { ariaCurrent } from "@/components/dashboard/ui/DashSidebar";
import type { AccountSummary } from "@/lib/api/types";
import { useAccountSidebarCollapsed } from "@/lib/account-sidebar-pref";
import { useSignOutEverywhere } from "@/lib/auth/useSignOutEverywhere";
import { shownCount } from "@/lib/counts";
import type { NavAccount } from "@/components/nav/useNavAccount";
import type { AccountNavItem, AccountNavKey } from "./useAccountNav";

/** Each place's icon in the tucked-in rail (24px line icons in currentColor). */
const ICON_PATHS: Record<AccountNavKey | "logout", ReactNode> = {
  profile: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" />
    </>
  ),
  tickets: <path d="M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4Z M14 5v14" />,
  saved: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" />,
  messages: <path d="M4 5h16v11H9l-5 4Z" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
    </>
  ),
  logout: <path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9" />,
};

function NavIcon({ name }: { name: AccountNavKey | "logout" }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0 fill-none stroke-current" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      {ICON_PATHS[name]}
    </svg>
  );
}

/** The 1201 frames' chevrons: « tucks the sidebar in, » takes it out. */
function Chevrons({ pointing }: { pointing: "left" | "right" }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 fill-none stroke-current" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={pointing === "left" ? "M12 6l-6 6 6 6M18 6l-6 6 6 6" : "M12 6l6 6-6 6M6 6l6 6-6 6"} />
    </svg>
  );
}

const rowClass = "flex min-h-12 items-center rounded-control motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out";
const quietHover = "hover:bg-paper/10 focus-visible:bg-paper/10";

/**
 * The desktop account sidebar (Latte's "User / Sidebar · 1201", 771:15140 expanded and 771:15102 tucked in): a card
 * (radius 16) down the panel's left, 24px clear of the page beside it; black in Light and warm near-black in Dark
 * (`--sidebar`, app/globals.css). The member's photo in a 48px rounded square (radius 8; the header avatar's photo,
 * from the same profile and fetch), else their initial on the orange square; their name (Medium 16) and @handle
 * (Mono 12), and the « button that tucks it in to an icon rail (» takes it out again; remembered in this browser,
 * lib/account-sidebar-pref.ts). The five places are 48px rows (radius 8, no bullets), the current one filled orange
 * with black text; counts are Mono 12 pills: white with a black number, orange for unread messages, black with an
 * orange number on the current row. "Log out" in orange at the foot.
 *
 * Tucked in, each place is its icon, still named in words for screen readers (with its count), and a count shows
 * as a small dot. If Log out fails it comes back out, to say why. The organiser's sidebar
 * (components/dashboard/OrganiserSidebarBody.tsx) is its own.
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

  return (
    <aside
      data-surface="ink"
      data-account-sidebar=""
      data-collapsed={collapsed ? "" : undefined}
      aria-label="Your account"
      className={`mr-6 hidden shrink-0 flex-col gap-8 rounded-card px-4 py-6 lg:flex motion-safe:transition-all motion-safe:duration-200 ${collapsed ? "w-20 items-center" : "w-66"}`}
    >
      <div className={`flex gap-3 ${collapsed ? "flex-col items-center" : "items-center"}`}>
        {/* Shown tucked in too. Fetched once on screen (lazy), so never on a phone or tablet, where the sidebar is display:none. */}
        <span aria-hidden="true" data-account-avatar="" className="flex shrink-0">
          <MemberAvatar
            name={account.name}
            url={signedIn ? account.profile?.avatarThumbUrl : undefined}
            getToken={auth.getAccessToken}
            size="card"
            shape="rounded"
            lazy
            fallback={
              <span className="flex size-full items-center justify-center rounded-control bg-signal text-xl leading-7 font-semibold text-ink">{initial}</span>
            }
          />
        </span>
        {!collapsed && (
          <div className="flex min-w-0 flex-1 flex-col">
            {signedIn && <p className="truncate text-base leading-6 font-medium text-foreground">{account.name}</p>}
            {signedIn && handle && <p className="truncate font-mono text-xs leading-4 text-muted">{handle}</p>}
          </div>
        )}
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-controls={navId}
          aria-label="Account sidebar"
          title={collapsed ? "Expand the sidebar" : "Collapse the sidebar"}
          data-account-sidebar-toggle=""
          className={`border-control flex size-12 shrink-0 items-center justify-center rounded-control border-foreground text-foreground ${quietHover}`}
        >
          <Chevrons pointing={collapsed ? "right" : "left"} />
        </button>
      </div>
      <nav id={navId} aria-label="Account" className="w-full">
        <ul className={`flex flex-col gap-2 ${collapsed ? "items-center" : ""}`}>
          {items.map((item) => {
            const current = ariaCurrent(item.current ? (item.currentKind ?? "page") : false);
            const on = current !== undefined;
            return (
              <li key={item.key}>
                <Link
                  href={item.href}
                  aria-current={current}
                  data-account-nav={item.key}
                  title={collapsed ? item.label : undefined}
                  className={`${rowClass} relative text-base leading-6 font-medium ${collapsed ? "size-12 justify-center" : "gap-2 px-4 py-3"} ${
                    on ? "bg-signal text-ink" : `text-foreground ${quietHover}`
                  }`}
                >
                  {collapsed && <NavIcon name={item.key} />}
                  {/* The count's words sit in the label's box, so the link is named "Saved, 12 events". */}
                  <span className={collapsed ? "sr-only" : "min-w-0 flex-1 truncate"}>
                    {item.label}
                    {item.countText && <span className="sr-only">{item.countText}</span>}
                  </span>
                  {item.count != null &&
                    (collapsed ? (
                      <span
                        aria-hidden="true"
                        data-account-count=""
                        className={`absolute top-2 right-2 size-2 rounded-full ${on ? "bg-ink" : item.alert ? "bg-signal" : "bg-paper"}`}
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        data-account-count=""
                        className={`shrink-0 rounded-badge px-2 py-0.5 font-mono text-xs leading-4 tabular-nums ${
                          on ? "bg-ink text-signal" : item.alert ? "bg-signal text-ink" : "bg-paper text-ink"
                        }`}
                      >
                        {shownCount(item.count)}
                      </span>
                    ))}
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
          aria-label={collapsed ? (logOut.pending ? "Logging out…" : "Log out") : undefined}
          title={collapsed ? "Log out" : undefined}
          className={`${rowClass} body-m font-medium text-signal ${quietHover} ${collapsed ? "size-12 justify-center" : "w-full px-4 py-3 text-left"}`}
        >
          {collapsed ? <NavIcon name="logout" /> : logOut.pending ? "Logging out…" : "Log out"}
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
    </aside>
  );
}
