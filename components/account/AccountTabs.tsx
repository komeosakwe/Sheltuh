"use client";

import Link from "next/link";
import { useLayoutEffect, useRef } from "react";
import { shownCount, type AccountNavItem } from "./useAccountNav";

/**
 * The Account tabs row under the header on tablet and mobile (Latte's 1120 frames: the "Account
 * tab" component 518:9727 and the rows on every tablet / mobile account page): Profile · My
 * tickets · Saved · Messages · Settings. A nav of links (each goes to a page), not ARIA tabs: the
 * current one has aria-current="page", Body/S Strong in text/primary with a 2px foreground
 * underline; the others are regular, in text/secondary. Counts sit in a grey pill (surface/muted, Mono/S),
 * unread messages in an orange one (black number, 6.18:1); the number is aria-hidden and its
 * meaning is read after the label (", 3 unread"). On phones the tabs share the width between 16px
 * gutters, at least 6px apart and set a little tighter, so all five fit at 390 with every count showing (the owner,
 * 27 December 2026) and room to spare: browsers draw the same words a few pixels wider or narrower. From 768px
 * they're 24px apart. A 1px border/subtle line under the row. Narrower, or with larger text, the
 * row scrolls sideways without a scrollbar, and starts with the current tab in view. Each tab is 44px tall.
 */
export default function AccountTabs({ items }: { items: AccountNavItem[] }) {
  const listRef = useRef<HTMLUListElement>(null);

  // Bring the current tab into the row's view, sideways only (scrollIntoView could move the page too). Again when the
  // counts arrive, as they widen the row.
  useLayoutEffect(() => {
    const list = listRef.current;
    const link = list?.querySelector<HTMLElement>("[aria-current]");
    if (!list || !link) return;
    const right = link.offsetLeft + link.offsetWidth;
    if (link.offsetLeft < list.scrollLeft || right > list.scrollLeft + list.clientWidth) list.scrollLeft = Math.max(0, right - list.clientWidth + 16);
  }, [items]);

  return (
    <nav aria-label="Account" data-account-tabs="" className="border-b border-surface-border">
      {/* `relative`: the counts' hidden words are positioned, so without it they'd widen the page at large text. */}
      <ul ref={listRef} className="no-scrollbar relative flex justify-between gap-1.5 overflow-x-auto px-4 md:justify-start md:gap-6 md:px-6">
        {items.map((item) => (
          <li key={item.key} className="flex shrink-0">
            <Link
              href={item.href}
              aria-current={item.current ? (item.currentKind ?? "page") : undefined}
              data-account-tab={item.key}
              className={`body-s flex min-h-11 items-center gap-1 border-b-2 md:gap-2 md:tracking-normal py-3 tracking-[-0.03em] whitespace-nowrap focus-visible:-outline-offset-2 hover:text-foreground ${
                item.current ? "border-foreground font-semibold text-foreground" : "border-transparent font-normal text-muted"
              }`}
            >
              {/* The count's words sit in the label's box, so the link is named "Saved, 12 events". */}
              <span>
                {item.label}
                {item.countText && <span className="sr-only">{item.countText}</span>}
              </span>
              {item.count !== null && (
                <span
                  aria-hidden="true"
                  data-account-count=""
                  className={`rounded-badge px-1 font-mono md:px-2 text-xs leading-4 font-normal tabular-nums ${
                    item.alert ? "bg-signal text-signal-foreground" : "bg-surface text-foreground"
                  }`}
                >
                  {shownCount(item.count)}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
