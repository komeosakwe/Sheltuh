"use client";

import { useState, useSyncExternalStore } from "react";
import { useDashFrame } from "@/components/dashboard/ui/DashFrameContext";
import SeatDialog from "@/components/seating/SeatDialog";
import { Button } from "@/components/ui/Button";
import type { SheltuhEvent } from "@/lib/types";
import PreviewFrame from "./PreviewFrame";
import type { PreviewMissing } from "./preview-event";

/** Tailwind's `xl` (1280px) and up: the preview is a panel beside the form. */
const XL_QUERY = "(min-width: 80rem)";

function subscribe(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const mql = window.matchMedia(XL_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}
const getSnapshot = () => typeof window.matchMedia === "function" && window.matchMedia(XL_QUERY).matches;

/** True from 1280px: where the preview is a panel. It's mounted in one place only, so a hidden copy never runs. */
function useIsXl(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

/**
 * Where the preview goes. From 1280px it's a panel beside the form, except inside the organiser
 * dashboard's frame (DashFrame), whose page column is at most 960px: three columns don't fit there,
 * so the preview stays in its sheet at every width. `besideFrom` hides what only belongs below
 * 1280px (the Preview button) where the panel takes over; inside the frame it's never hidden.
 */
export function usePreviewPlacement(): { beside: boolean; besideFrom: string } {
  const framed = useDashFrame() !== null;
  const xl = useIsXl();
  return { beside: xl && !framed, besideFrom: framed ? "" : "xl:hidden" };
}

interface PreviewProps {
  event: SheltuhEvent;
  missing: PreviewMissing;
}

/**
 * The preview beside the form (docs/design/event-editor.md §5.10), from 1280px: a 320px phone in a framed
 * column, sticky under the header, with Hide / Show (one button, so focus stays on it). The choice is per visit. Hidden, only the Show button
 * remains. Below 1280px the same preview is in a sheet (PreviewButton).
 */
export function PreviewPanel({ event, missing }: PreviewProps) {
  const { beside } = usePreviewPlacement();
  const [shownPanel, setShownPanel] = useState(true);
  if (!beside) return null;

  return (
    <aside
      aria-label="Event page preview"
      id="event-preview"
      className={`hidden xl:sticky xl:top-(--header-h) xl:block xl:shrink-0 ${shownPanel ? "xl:w-88" : ""}`}
    >
      <div className="flex items-center justify-between gap-3 pb-3">
        {shownPanel && <p className="eyebrow text-muted">Preview</p>}
        <Button
          variant="outline"
          size="sm"
          className="min-h-11"
          aria-controls={shownPanel ? "event-preview-frame" : undefined}
          onClick={() => setShownPanel(!shownPanel)}
        >
          {shownPanel ? "Hide preview" : "Show preview"}
        </Button>
      </div>
      {shownPanel && (
        <>
          <p className="meta pb-3 text-muted">Phone, 320px wide. Not clickable.</p>
          <div
            id="event-preview-frame"
            // A picture of the event page, not a second copy of it to read: the caption says what it is.
            aria-hidden="true"
            className="flex justify-center overflow-hidden rounded-card border border-foreground bg-surface"
          >
            <PreviewFrame
              event={event}
              missing={missing}
              className="h-[calc(100dvh-17rem)] max-h-[48rem] min-h-[20rem] w-80 bg-background"
            />
          </div>
        </>
      )}
    </aside>
  );
}

/**
 * Below 1280px: a "Preview" button that opens the same preview in a sheet (a bottom sheet on phones, centred from 640px),
 * a phone-width frame at most 384px wide. Its content is mounted only while it's open, so it always shows the current draft.
 * `label` and `className` restyle the button (the Manage event page's 48px "Preview").
 */
export function PreviewButton({ event, missing, label = "Preview", className }: PreviewProps & { label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const { besideFrom } = usePreviewPlacement();
  return (
    <>
      <Button
        variant="outline"
        size={className ? "md" : "sm"}
        className={className ?? `min-h-11 ${besideFrom}`.trim()}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      <PreviewSheet event={event} missing={missing} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** The preview's sheet on its own, for a page that opens it from elsewhere (the Manage event page's More ⋯ menu). */
export function PreviewSheet({ event, missing, open, onClose }: PreviewProps & { open: boolean; onClose: () => void }) {
  return (
    <SeatDialog open={open} title="Preview" onClose={onClose}>
      {/* The picture is hidden from screen readers: this says what it is. */}
      <p className="sr-only">A picture of your event page, not clickable. Closing this brings you back to your form.</p>
      <div aria-hidden="true" className="overflow-hidden rounded-card border border-foreground bg-surface">
        <PreviewFrame
          event={event}
          missing={missing}
          className="mx-auto h-[calc(90dvh-12rem)] min-h-[20rem] w-full max-w-sm bg-background"
        />
      </div>
    </SeatDialog>
  );
}
