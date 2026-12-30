import { useEffect, useRef, useState } from "react";
import { type GetToken } from "@/lib/api/client";
import type { BannerFit, EventRecord, ImageDisplayInput, ImageFocus } from "@/lib/api/types";

/** The saved event's photo settings, which discarding a new pick (or picking again after a removal) goes back to. */
type SavedPhoto = Pick<EventRecord, "imageFocus" | "bannerFit">;

/**
 * The event's main photo as chosen in the editor, until a save sends it: a new photo (or the saved one removed),
 * where its subject is, and how the home banner shows it. `syncImage` applies what's pending to a saved event.
 * `saveToken`: the token every request of a save uses (bound to the account the draft belongs to).
 */
export function useEventPhoto(initial: SavedPhoto | undefined, saveToken: GetToken) {
  const [imageFile, setImageFile] = useState<Blob | null>(null);
  const [imageRemoved, setImageRemoved] = useState(false);
  // Where the photo's subject is (null: the middle), and whether it's changed since the last save.
  const [imageFocus, setImageFocus] = useState<ImageFocus | null>(initial?.imageFocus ?? null);
  const [focusChanged, setFocusChanged] = useState(false);
  // How the home banner shows the photo (crop to fill, or whole), and whether it's changed since the last save.
  const [bannerFit, setBannerFit] = useState<BannerFit>(initial?.bannerFit ?? "crop");
  const [fitChanged, setFitChanged] = useState(false);
  // The new photo, focus and fit as now chosen, for a save that ends after they were changed again (syncImage): a
  // save marks them saved only if they're still what it sent.
  const chosenDisplay = useRef({
    imageFile,
    imageRemoved,
    imageFocus,
    bannerFit,
    fitChanged,
  });
  useEffect(() => {
    chosenDisplay.current = {
      imageFile,
      imageRemoved,
      imageFocus,
      bannerFit,
      fitChanged,
    };
  }, [imageFile, imageRemoved, imageFocus, bannerFit, fitChanged]);

  /**
   * Applies a pending photo change to a saved event through `upload` or
   * `remove` (the organiser's routes or the admin's, which answer with the
   * same kind of record they're given); returns the latest record. A new
   * photo goes up with its focus point; then a changed focus (on the saved
   * photo) and/or banner fit go in one `display` request. When that second
   * request fails after an upload, `kept` gets the uploaded record (the photo
   * is saved; the fit stays pending, sent again on the next save), to keep it
   * here and tell the page of an existing event, as syncClip's `kept` does.
   * A focus or fit changed again while this runs stays pending (it isn't what
   * this save sent), so the next save sends it.
   */
  async function syncImage<R extends EventRecord>(
    record: R,
    upload: (eventId: string, image: Blob, getToken: GetToken, focus?: ImageFocus | null) => Promise<R>,
    remove: (eventId: string, getToken: GetToken) => Promise<R>,
    display: (eventId: string, change: ImageDisplayInput, getToken: GetToken) => Promise<R>,
    kept: (record: R) => void,
  ): Promise<R> {
    let latest = record;
    let uploaded = false;
    // Still as this save sent it (the same focus object, the same fit), or changed again since.
    const focusSent = () => chosenDisplay.current.imageFocus === imageFocus;
    const fitSaved = (saved: BannerFit) => chosenDisplay.current.bannerFit === saved;
    /**
     * With no fit edit still to send, the control shows the fit now stored: a remove and a new pick made while
     * this save ran put it at the old record's fit, and the photo it replaces keeps this one's (CodeRabbit, PR #61).
     * Not while the photo is marked removed (no fit then).
     */
    const showStoredFit = (saved: BannerFit) => {
      const now = chosenDisplay.current;
      if (now.imageRemoved || (now.fitChanged && now.bannerFit !== saved)) return;
      setBannerFit(saved);
    };
    if (imageFile) {
      latest = await upload(record.eventId, imageFile, saveToken, imageFocus);
      uploaded = true;
      // Only the photo this upload saved is done: one picked while it went up stays pending (with its focus and
      // fit), for the next save.
      if (chosenDisplay.current.imageFile === imageFile) {
        setImageFile(null);
        if (focusSent()) setFocusChanged(false);
      }
    } else if (imageRemoved && record.imageUrl) {
      // The fit goes with the photo.
      const updated = await remove(record.eventId, saveToken);
      setImageRemoved(false);
      if (chosenDisplay.current.imageFile) {
        // A new photo was picked while the delete ran: it keeps the focus and fit chosen for it. The server has no
        // fit now (a new photo starts at crop), so any other fit is still to send.
        setFitChanged(chosenDisplay.current.bannerFit !== "crop");
      } else {
        setFocusChanged(false);
        setBannerFit("crop");
        setFitChanged(false);
      }
      return updated;
    }
    if (!latest.imageUrl || imageRemoved) return latest;
    const change: ImageDisplayInput = {};
    if (focusChanged && !uploaded) change.focus = imageFocus;
    // A replaced photo keeps its fit, so after an upload only a fit that differs is sent.
    if (fitChanged && (latest.bannerFit ?? "crop") !== bannerFit) change.bannerFit = bannerFit;
    if (change.focus === undefined && change.bannerFit === undefined) {
      if (fitChanged && fitSaved(latest.bannerFit ?? "crop")) setFitChanged(false);
      showStoredFit(latest.bannerFit ?? "crop");
      return latest;
    }
    try {
      const updated = await display(latest.eventId, change, saveToken);
      const saved = change.bannerFit ?? latest.bannerFit ?? "crop";
      if (focusSent()) setFocusChanged(false);
      if (fitSaved(saved)) setFitChanged(false);
      showStoredFit(saved);
      return updated;
    } catch (err) {
      if (uploaded) kept(latest);
      throw err;
    }
  }

  function changeFocus(focus: ImageFocus | null) {
    setImageFocus(focus);
    setFocusChanged(true);
  }

  function changeBannerFit(fit: BannerFit) {
    setBannerFit(fit);
    setFitChanged(true);
  }

  /** Discarding a new pick brings back the saved photo, and with it its saved focus and fit. */
  function changePending(image: Blob | null, saved: SavedPhoto | undefined) {
    setImageFile(image);
    if (image === null) {
      setImageFocus(saved?.imageFocus ?? null);
      setFocusChanged(false);
      setBannerFit(saved?.bannerFit ?? "crop");
      setFitChanged(false);
    }
  }

  /** Removing the saved photo drops its focus and fit with it. */
  function changeRemoved(removedNow: boolean, saved: SavedPhoto | undefined) {
    setImageRemoved(removedNow);
    if (removedNow) {
      setImageFocus(null);
      setFocusChanged(false);
      setBannerFit("crop");
      setFitChanged(false);
    } else if (imageRemoved) {
      // A new pick after removing: it replaces the saved photo, which keeps its fit.
      setBannerFit(saved?.bannerFit ?? "crop");
    }
  }

  return { imageFile, imageRemoved, imageFocus, bannerFit, syncImage, changeFocus, changeBannerFit, changePending, changeRemoved };
}
