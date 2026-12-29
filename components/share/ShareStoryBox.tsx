"use client";

import { useEffect, useId, useRef, useState } from "react";
import { countShare, type SharedEvent } from "@/components/share/count-share";
import StoryShareDialog, { StoryPreview, type StoryShareEvent } from "@/components/share/StoryShare";
import { usePageOrigin } from "@/components/tickets/TicketCalendarCard";
import Sheet, { SheetRow, SheetRows } from "@/components/ui/Sheet";
import { publicEventUrl } from "@/lib/event-url";
import type { ShareMethod } from "@/lib/api/types";
import { storyCardTemplatesFor } from "@/lib/story-card";
import { tellAFriendLinks } from "@/lib/tell-a-friend";

/**
 * "Share to your story" on the My ticket page (Latte's 805:9140 / 805:9073): a cream box with the story card's
 * preview (90 × 160; 72 × 128 on phones), "Share a card to your Instagram story — friends can find the event on
 * Sheltüh.", Share to story (the share dialog, or the share screen on phones: components/share/StoryShare.tsx) and
 * More ways: the invite by WhatsApp, Messages or Email (lib/tell-a-friend.ts, the ticket email's words) and Copy link.
 */
export default function ShareStoryBox({ event, inviteTitle, inviteDate }: { event: StoryShareEvent; inviteTitle: string; /** "Saturday 14 November 2026". */ inviteDate: string }) {
  const id = useId();
  const [open, setOpen] = useState<"share" | "more" | null>(null);
  const template = storyCardTemplatesFor(event.photo !== null)[0];
  return (
    <section
      aria-labelledby={`${id}-title`}
      data-surface="paper"
      data-ticket-paper=""
      data-share-box=""
      className="flex items-center gap-4 overflow-hidden rounded-card bg-ticket-paper p-4 text-foreground md:p-6 print:hidden"
    >
      <span className="md:hidden">
        <StoryPreview event={event} template={template} width={72} />
      </span>
      <span className="max-md:hidden">
        <StoryPreview event={event} template={template} width={90} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <h2 id={`${id}-title`} className="text-lg leading-[1.2] font-bold tracking-tight md:text-xl">
          Share to your story
        </h2>
        <p className="body-s text-muted">Share a card to your Instagram story — friends can find the event on Sheltüh.</p>
        <div className="flex flex-wrap items-center gap-x-4">
          <button type="button" aria-haspopup="dialog" onClick={() => setOpen("share")} className="btn btn-signal px-4 md:w-42">
            Share to story
          </button>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setOpen("more")}
            className="inline-flex min-h-11 items-center text-sm leading-[1.3] font-medium whitespace-nowrap underline underline-offset-2 hover:no-underline"
          >
            More ways
          </button>
        </div>
      </div>
      <StoryShareDialog open={open === "share"} onClose={() => setOpen(null)} event={event} />
      <MoreWaysSheet open={open === "more"} onClose={() => setOpen(null)} event={event} title={inviteTitle} date={inviteDate} />
    </section>
  );
}

/** Which share an invite link is (its scheme): counted when it's chosen. */
function inviteMethod(href: string): ShareMethod | null {
  if (href.startsWith("https://wa.me/")) return "whatsapp";
  if (href.startsWith("sms:")) return "messages";
  if (href.startsWith("mailto:")) return "email";
  return null;
}

function countInvite(event: SharedEvent, href: string) {
  const method = inviteMethod(href);
  if (method) countShare(event, method);
}

/**
 * More ways: the ready-written invite in WhatsApp, Messages (phones) or Email, and Copy link (the event's page). Each
 * is counted (countShare) as it's chosen: the app it opens is where it's sent, so choosing it is all we can know; Copy
 * link once the copy worked.
 */
function MoreWaysSheet({ open, onClose, event, title, date }: { open: boolean; onClose: () => void; event: SharedEvent; title: string; date: string }) {
  const { slug } = event;
  const origin = usePageOrigin();
  const [copied, setCopied] = useState<"" | "copied" | "failed">("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const link = origin ? publicEventUrl(slug, origin) : null;
  const links = link ? tellAFriendLinks(title, date, link) : [];

  async function copy() {
    if (!link) return;
    clearTimeout(timer.current);
    setCopied("");
    let result: "copied" | "failed";
    try {
      await navigator.clipboard.writeText(link);
      result = "copied";
      countShare(event, "copy_link");
    } catch {
      result = "failed";
    }
    timer.current = setTimeout(() => setCopied(result), 100);
  }

  return (
    <Sheet
      open={open}
      onClose={() => {
        setCopied("");
        onClose();
      }}
      title="More ways to share"
      subtitle="Send them the event so you can go together."
      dismissLabel="Cancel"
    >
      <SheetRows>
        {links.map((entry) =>
          entry.href.startsWith("sms:") ? (
            // Messages (an sms: link) is for phones and tablets only: a touch screen's coarse pointer.
            <li key={entry.label} className="-mx-3 hidden pointer-coarse:block">
              <a href={entry.href} onClick={() => countInvite(event, entry.href)} className="flex w-full items-center justify-between gap-4 rounded-control px-3 py-4 text-left text-foreground hover:bg-surface">
                <span className="label-button">{entry.label}</span>
                <span aria-hidden="true" className="label-button shrink-0">
                  ›
                </span>
              </a>
            </li>
          ) : (
            <SheetRow
              key={entry.label}
              title={entry.label}
              mark={entry.href.startsWith("https:") ? "↗" : "›"}
              href={entry.href}
              newTab={entry.href.startsWith("https:")}
              onClick={() => countInvite(event, entry.href)}
            />
          ),
        )}
        <SheetRow title="Copy link" onClick={() => void copy()} />
      </SheetRows>
      <p role="status" className="body-s break-all text-muted empty:hidden">
        {copied === "copied" ? "Link copied" : copied === "failed" && link ? `Couldn’t copy. The link is ${link}` : ""}
      </p>
    </Sheet>
  );
}
