import { EVENT_SECTION_GAP } from "@/components/events/spacing";
import { Panel } from "@/components/ui/Section";
import { playlistProviderName, type EventSection } from "@/lib/event-sections";

/** "example.com": a link's host as shown beside it (no "www."), so people see where it goes before they follow it. */
export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Every link out is the organiser's, not ours: no referrer, no ranking credit, no access to this page. */
const LINK_REL = "noopener noreferrer nofollow ugc";

const SECTION_TITLE: Record<Exclude<EventSection["type"], "custom">, string> = {
  links: "Links",
  lineup: "Lineup",
  playlist: "Playlist",
};

/**
 * The organiser's sections on the event page (lib/event-sections.ts), under About this event, in the
 * organiser's order: links (each with the site it goes to), the lineup, the playlist (a link out to
 * Spotify, Apple Music, SoundCloud or YouTube, never embedded) and their own titled sections. Plain
 * text, escaped by React; a custom section's paragraphs keep their line breaks. Each link opens in a
 * new tab. Nothing without sections.
 */
export default function EventSections({ sections, className = "" }: { sections?: readonly EventSection[]; className?: string }) {
  if (!sections || sections.length === 0) return null;
  return (
    <div data-event-sections="" className={`flex flex-col ${EVENT_SECTION_GAP} ${className}`.trim()}>
      {sections.map((section, index) => {
        const titleId = `event-section-${index}-title`;
        const title = section.type === "custom" ? section.title : SECTION_TITLE[section.type];
        return (
          <Panel key={index} title={title} titleId={titleId} variant="plain" className="max-w-2xl break-words">
            <div data-event-section={section.type}>
              <SectionBody section={section} />
            </div>
          </Panel>
        );
      })}
    </div>
  );
}

function SectionBody({ section }: { section: EventSection }) {
  switch (section.type) {
    case "links":
      return (
        <ul className="flex flex-col divide-y divide-surface-border border-y border-surface-border">
          {section.items.map((item, index) => (
            <li key={index}>
              <a
                href={item.url}
                target="_blank"
                rel={LINK_REL}
                className="flex min-h-11 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-foreground hover:underline"
              >
                <span className="body-l min-w-0 break-words">{item.label}</span>
                <span className="font-mono text-sm text-muted">
                  {linkHost(item.url)}
                  <span className="sr-only"> (opens in a new tab)</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      );
    case "lineup":
      return (
        <ul className="flex flex-col divide-y divide-surface-border border-y border-surface-border">
          {section.items.map((item, index) => (
            <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
              <span className="body-l min-w-0 break-words text-foreground">{item.name}</span>
              {item.detail && <span className="font-mono text-sm break-words text-muted">{item.detail}</span>}
            </li>
          ))}
        </ul>
      );
    case "playlist": {
      const site = playlistProviderName(section.url) ?? linkHost(section.url);
      return (
        <a
          href={section.url}
          target="_blank"
          rel={LINK_REL}
          className="body-l inline-flex min-h-11 items-center gap-1 text-foreground underline underline-offset-4 hover:decoration-2"
        >
          Listen on {site}
          <span aria-hidden="true">→</span>
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      );
    }
    case "custom":
      return <p className="body-l break-words whitespace-pre-line text-foreground">{section.body}</p>;
  }
}
