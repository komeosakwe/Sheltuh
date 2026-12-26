"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import DashFrame from "@/components/dashboard/ui/DashFrame";
import { useAuth } from "@/lib/auth/AuthContext";
import { useOrganiser } from "@/lib/auth/useOrganiser";
import { rememberFramed, useFramedHint } from "@/lib/organiser-frame-hint";
import { isFullScreenOrganiserPath, pathNeedsPicture } from "@/lib/organiser-nav";
import { OrganiserSidebar, OrganiserTabs } from "./OrganiserNav";
import PictureRequired from "./PictureRequired";

/**
 * Every organiser page's frame (app/dashboard/layout.tsx), in Latte's FINAL dashboard frames: the
 * shared dashboard frame (DashFrame, the customer account area's too) with the organiser's black
 * side panel from 768px (expanded or collapsed to its » on a desktop, the » opening it as a drawer
 * below 1024px: OrganiserSidebar), and the tab row above the panel on a phone, then the page.
 *
 * Only a signed-in approved organiser gets it. Anyone else (signed out, an applicant, the demo,
 * still loading) gets the page alone: each page says why there's nothing to manage, and the nav
 * would only lead to more of the same. The door scanner and the seat-map editor are full-screen
 * surfaces with their own way back, so they're never framed.
 *
 * An approved organiser without a profile picture gets the picture field in place of the page
 * (PictureRequired), but at the door scanner and on the Profile page (pathNeedsPicture).
 *
 * On a fresh load the organiser's record arrives a moment after the page: for an account this browser
 * last showed the frame (lib/organiser-frame-hint.ts) the frame is kept in place meanwhile, with
 * the places but no name yet, so the page doesn't jump into it.
 *
 * Inside the frame the page's own container (ui/Section `Page`) gives up its gutters and width
 * (globals.css, [data-organiser-main] > [data-page]): the frame's main column spaces the page.
 */
/** The frame's side panel while the organiser's record loads: the places, no name or mark yet. */
const LOADING_ORGANISER = { displayName: "" };

export default function OrganiserShell({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const pathname = usePathname() ?? "";
  const { organiser, loading } = useOrganiser();
  const signedIn = auth.configured && auth.status === "signed-in";
  const userId = signedIn ? auth.userId : undefined;
  const approved = signedIn && organiser?.status === "approved";
  const fullScreen = isFullScreenOrganiserPath(pathname);
  const hinted = useFramedHint(userId);

  useEffect(() => {
    if (signedIn && !loading) rememberFramed(userId, approved);
  }, [signedIn, loading, userId, approved]);

  const shown = approved && organiser ? organiser : signedIn && loading && hinted ? LOADING_ORGANISER : null;
  const framed = shown !== null && !fullScreen;
  const hasPicture = approved && Boolean(organiser?.logoUrl);
  // A page already open with a picture stays open if it's removed meanwhile (the event editor may hold unsaved
  // work, and asks for one itself): the next page is the one that waits.
  const [openPath, setOpenPath] = useState<string | null>(null);
  if (hasPicture && openPath !== pathname) setOpenPath(pathname);
  const needsPicture = approved && organiser !== null && !hasPicture && openPath !== pathname && pathNeedsPicture(pathname);

  // Once it's saved the field gives way to the page: focus goes to the page, not nowhere.
  const pictureSaved = useRef(false);
  useEffect(() => {
    if (needsPicture || !pictureSaved.current) return;
    pictureSaved.current = false;
    document.querySelector("main")?.focus();
  }, [needsPicture]);

  // Always the same frame, `bare` when unframed, so the page isn't remounted when the organiser's
  // record arrives (the Overview's one-time welcome after joining would be lost).
  return (
    <DashFrame
      area="organiser"
      bare={!framed}
      sidebar={framed && shown ? <OrganiserSidebar organiser={shown} pathname={pathname} /> : null}
      strip={framed ? <OrganiserTabs pathname={pathname} /> : null}
    >
      {needsPicture ? (
        <PictureRequired
          organiser={organiser}
          onSaved={() => {
            pictureSaved.current = true;
          }}
        />
      ) : (
        children
      )}
    </DashFrame>
  );
}
