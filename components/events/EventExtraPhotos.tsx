import { Panel } from "@/components/ui/Section";
import type { EventExtraPhoto } from "@/lib/event-extra-photos";

/**
 * "More photos" on the event page: the extra photos an admin added
 * (lib/event-extra-photos.ts), in order, as square crops. Each opens the whole
 * photo in a new tab, so a portrait poster can be read in full. Nothing
 * without any.
 */
export default function EventExtraPhotos({ photos, title }: { photos?: readonly EventExtraPhoto[]; title: string }) {
  if (!photos || photos.length === 0) return null;
  return (
    <Panel title="More photos" titleId="more-photos-title" variant="plain">
      <ul data-extra-photos="" className="grid max-w-2xl grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-4">
        {photos.map((photo, index) => (
          <li key={photo.photoId}>
            <a href={photo.url} target="_blank" rel="noopener" className="block overflow-hidden rounded-control">
              {/* eslint-disable-next-line @next/next/no-img-element -- never through the optimizer: its copies outlive a takedown (next.config.ts) */}
              <img
                src={photo.url}
                alt={photo.description ?? `${title}, extra photo ${index + 1}`}
                loading="lazy"
                decoding="async"
                className="aspect-square w-full bg-surface object-cover"
              />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
