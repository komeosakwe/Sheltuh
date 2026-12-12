"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePageOrigin } from "@/components/tickets/TicketCalendarCard";
import { buttonClass } from "@/components/ui/Button";
import { publicEventUrl } from "@/lib/event-url";
import { tellAFriendLinks } from "@/lib/tell-a-friend";

const chipClass = buttonClass("outline", "sm");

/**
 * "Going with friends?", as the ticket email has it (Figma "Ticket email v3"): a cream box with WhatsApp, Messages
 * and Email, each opening a ready-written invite in the buyer's own app (lib/tell-a-friend.ts, the email's own
 * words), and Copy link, which copies the event's public page (never this page: its address is the order's key)
 * and says so politely. Messages (an `sms:` link) is for phones and tablets only: a touch screen's coarse pointer.
 * Cream in every theme, as the ticket is (`data-ticket-paper`). Built once the page knows its origin (in the
 * browser); nothing before that.
 */
export default function TicketTellAFriend({ title, date, slug }: { title: string; /** "Saturday 14 November 2026". */ date: string; slug: string }) {
  const id = useId();
  const origin = usePageOrigin();
  const [copied, setCopied] = useState<"" | "copied" | "failed">("");
  const announce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(announce.current), []);
  if (origin === null) return null;
  const link = publicEventUrl(slug, origin);
  const links = tellAFriendLinks(title, date, link);

  async function copy() {
    // Empty the status first, then fill it a moment later: a second press says it again.
    clearTimeout(announce.current);
    setCopied("");
    let result: "copied" | "failed";
    try {
      await navigator.clipboard.writeText(link);
      result = "copied";
    } catch {
      // No clipboard (an insecure page, or permission refused): say so, with the link to copy by hand.
      result = "failed";
    }
    announce.current = setTimeout(() => setCopied(result), 100);
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      data-surface="paper"
      data-ticket-paper=""
      data-tell-a-friend=""
      className="flex flex-col gap-2 rounded-card bg-ticket-paper p-6 text-foreground print:hidden"
    >
      <h2 id={`${id}-title`} className="text-lg leading-6 font-bold">
        Going with friends?
      </h2>
      <p className="body-s text-muted">Send them the event so you can go together.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {links.map((l) => (
          <a
            key={l.label}
            href={l.href}
            className={l.href.startsWith("sms:") ? `${chipClass} hidden pointer-coarse:inline-flex` : chipClass}
            {...(l.href.startsWith("https:") ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          >
            {l.href.startsWith("https:") ? `${l.label} ` : l.label}
            {l.href.startsWith("https:") && <span className="sr-only">(opens in a new tab)</span>}
          </a>
        ))}
        <button type="button" onClick={() => void copy()} className={chipClass}>
          Copy link
        </button>
      </div>
      <p role="status" className="body-s break-all text-muted">
        {copied === "copied" ? "Link copied" : copied === "failed" ? `Couldn’t copy. The link is ${link}` : ""}
      </p>
    </section>
  );
}
