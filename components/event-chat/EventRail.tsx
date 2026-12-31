import Link from "next/link";
import EventArt from "@/components/EventArt";
import { assignPoster } from "@/lib/live/assign-poster";
import { eventWhen, type ChatEventInfo } from "@/lib/event-chat-view";
import { ChevronRightIcon } from "./ChatIcons";

const rowClass =
  "body-m flex min-h-11 w-full items-center justify-between gap-3 border-t border-surface-border text-start underline underline-offset-4 hover:decoration-2 lg-fine:min-h-10";

/**
 * "About this event" beside the messages (docs/design/event-chat.md §5.3): the event's image (16:9, radius 16), its
 * title, date and place, then link rows. Slice 1 has no album, so no Photos strip or "See all photos". Shown where
 * the chat's panel is at least 672 wide (a container query on the panel): the spec's frame is from 1280 without the
 * account sidebar, which takes 290 of the page here, so at 1440 it shows with the sidebar folded away. Absent
 * otherwise.
 */
export default function EventRail({
  event,
  onRules,
  onLeave,
}: {
  event: ChatEventInfo | null;
  /** `opener`: the row, for focus to come back to when the sheet closes. */
  onRules: (opener: HTMLElement) => void;
  /** Absent when they can't leave (not in it). */
  onLeave?: (opener: HTMLElement) => void;
}) {
  return (
    <aside
      aria-label="About this event"
      className="hidden w-80 shrink-0 flex-col overflow-y-auto border-l border-surface-border p-6 @2xl:flex"
    >
      {event && (
        <>
          <Link href={`/events/${event.slug}`} tabIndex={-1} aria-hidden="true" className="block">
            <EventArt
              poster={assignPoster(event.slug)}
              title={event.title}
              imageUrl={event.imageUrl}
              imageFocus={event.imageFocus}
              sizes="272px"
              className="aspect-video w-full overflow-hidden rounded-card"
            />
          </Link>
          <h2 className="heading-h4 mt-4 break-words">{event.title}</h2>
          <p className="mt-1 font-mono text-sm leading-5 text-muted">
            {eventWhen(event)}
            {(event.venueName || event.suburb) && (
              <>
                <br />
                {[event.venueName, event.suburb].filter(Boolean).join(", ")}
              </>
            )}
          </p>
        </>
      )}
      <div className={`${event ? "mt-6" : ""} flex flex-col`}>
        <button type="button" onClick={(event) => onRules(event.currentTarget)} className={rowClass}>
          Community rules
          <ChevronRightIcon className="size-4 shrink-0" />
        </button>
        {onLeave && (
          <button type="button" onClick={(event) => onLeave(event.currentTarget)} className={rowClass}>
            Leave chat
          </button>
        )}
      </div>
    </aside>
  );
}
