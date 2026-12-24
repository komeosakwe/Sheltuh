import DotsMark from "@/components/brand/DotsMark";
import { StoryPreview, type StoryShareEvent } from "@/components/share/StoryShare";
import { initialsFor } from "@/lib/initials";
import type { StoryCardTemplate } from "@/lib/story-card";

/**
 * The story card as it'll look once it's posted: a plain story screen drawn round it (progress bars, "Your story", a
 * message box and a heart), no app's own marks or name. Decoration on our page only: the file that's shared is the
 * card alone. Drawn at the card's own 360 × 640 and scaled with it, inside the top 96 and bottom 112 the card keeps
 * clear (components/share/StoryArt.tsx), so it doesn't cover the card's words: a long title is set smaller
 * (storyTemplateTitleSize), as its lines push the card's own last line down into that space.
 */
export default function StoryFrame({
  event,
  template,
  width,
  name,
}: {
  event: StoryShareEvent;
  template: StoryCardTemplate;
  width: number;
  /** Whose story: initials in the round avatar; the two dots without one. */
  name: string | undefined;
}) {
  return (
    <div aria-hidden="true" data-story-frame="" className="relative overflow-hidden">
      <StoryPreview event={event} template={template} width={width} />
      <div className="absolute top-0 left-0 h-160 w-90 text-paper" style={{ transform: `scale(${width / 360})`, transformOrigin: "0 0" }}>
        <div data-story-frame-top="" className="absolute inset-x-0 top-0 flex h-23 flex-col gap-3 bg-linear-to-b from-ink/70 to-transparent px-4 pt-3">
          <div className="flex gap-1">
            <span className="h-0.75 flex-1 rounded-full bg-paper" />
            <span className="h-0.75 flex-1 rounded-full bg-paper/40" />
            <span className="h-0.75 flex-1 rounded-full bg-paper/40" />
          </div>
          <div className="flex items-center gap-2.5 text-base leading-5">
            <span className="flex size-10 items-center justify-center rounded-full bg-signal text-sm font-semibold text-ink">
              {name?.trim() ? initialsFor(name) : <DotsMark size="sm" />}
            </span>
            <span className="font-semibold">Your story</span>
            <span className="opacity-80">now</span>
          </div>
        </div>
        {/* Low on the card, as a long title pushes the card's last line down into the space it keeps clear. */}
        <div className="absolute inset-x-0 bottom-0 flex h-26 items-end bg-linear-to-t from-ink/70 to-transparent px-4 pb-3.5">
          <div data-story-frame-bottom="" className="flex flex-1 items-center gap-4">
            <span className="flex h-10 flex-1 items-center rounded-full border border-paper/80 px-5 text-base leading-5">Send message</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" className="size-7">
              <path d="M12 20.5S3.5 15.6 3.5 9.4A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8.5 2.4c0 6.2-8.5 11.1-8.5 11.1Z" />
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}
