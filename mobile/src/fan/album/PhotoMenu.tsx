import { useRouter } from "expo-router";
import { useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View, type HostInstance } from "react-native";
import type { ApiClient } from "~/api/client";
import { deleteAlbumPhoto, hideAlbumPhoto, unhideAlbumPhoto } from "~/api/event-album";
import { focusSoon } from "~/fan/chat/focus-soon";
import { peopleStore } from "~/fan/people/people-store";
import { albumFailureText, type EventPhoto } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { DialogSheet } from "~/ui/DialogSheet";
import { Icon } from "~/ui/Icon";
import { Sheet } from "~/ui/Sheet";
import { albumFailure } from "./album-errors";
import type { AppAlbum } from "./album-feed";
import { DELETE, DELETE_BODY, DELETE_QUESTION, DELETED, DELETING, HIDDEN, hideFailedText, PHOTO_OPTIONS, UNHIDDEN } from "./album-words";
import { photoActions, type PhotoAction, type PhotoActionId } from "./photo-actions";

interface Options {
  api: ApiClient;
  eventId: string;
  album: AppAlbum;
  viewerIsHost: boolean;
  /** Just before a deleted photo leaves (the viewer moves on to the next; the grid's focus goes to the next tile). */
  onRemoving?: (photo: EventPhoto) => void;
}

/**
 * A photo's options and what they do (§5.11): `open` from a long press or the viewer's ⋯, `run` from a screen reader's
 * action (the same rows). Hide and Unhide act at once (they can be undone): a failure is `failure`, for the screen to
 * show (and said as an alert). Delete asks first; a photo under review (409 `under_review`) isn't deleted, and the
 * sheet says why. Report opens the app's report page. `sheets` is what to render. Focus goes back to the tile or button
 * a sheet came from when it closes without a change.
 */
export function usePhotoMenu(options: Options | null): {
  open: (photo: EventPhoto, from: HostInstance | null) => void;
  run: (id: PhotoActionId, photo: EventPhoto, from?: HostInstance | null) => void;
  sheets: ReactNode;
  /** Why the last Hide or Unhide didn't work, until the next action. */
  failure: string | null;
} {
  const router = useRouter();
  const [photo, setPhoto] = useState<EventPhoto | null>(null);
  const [step, setStep] = useState<"menu" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const opener = useRef<HostInstance | null>(null);

  const close = () => {
    if (busy) return;
    if (step === "delete") {
      const from = opener.current;
      focusSoon(() => from);
    }
    setStep(null);
    setFailed(null);
  };

  const run = (id: PhotoActionId, chosen: EventPhoto, from?: HostInstance | null) => {
    if (!options) return;
    const { api, eventId, album, viewerIsHost } = options;
    if (from !== undefined) opener.current = from;
    setPhoto(chosen);
    setFailed(null);
    setFailure(null);
    switch (id) {
      case "report":
        setStep(null);
        peopleStore.reportOn({
          albumPhoto: {
            eventId,
            photoId: chosen.photoId,
            name: chosen.uploader.displayName,
            hostView: viewerIsHost,
            // Block after reporting: never the host (in their own event), nor yourself, nor by the host.
            ...(!viewerIsHost && !chosen.uploader.isHost && !chosen.fromYou ? { blockable: chosen.uploader.chatMemberId } : {}),
          },
        });
        router.push("/people/report");
        return;
      case "hide":
      case "unhide": {
        setStep(null);
        const hiding = id === "hide";
        (hiding ? hideAlbumPhoto(api, eventId, chosen.photoId) : unhideAlbumPhoto(api, eventId, chosen.photoId)).then(
          () => {
            if (hiding) album.feed.hidHere(chosen.photoId);
            else album.feed.unhidHere(chosen.photoId);
            announceQueued(hiding ? HIDDEN : UNHIDDEN);
          },
          (error: unknown) => {
            const why = albumFailure(error, "moderate");
            if (why.kind === "hidden_by_sheltuh") album.feed.markHiddenBySheltuh(chosen.photoId);
            const text = hideFailedText(hiding, albumFailureText(why));
            setFailure(text);
            AccessibilityInfo.announceForAccessibility(text);
          },
        );
        return;
      }
      case "delete":
        setStep("delete");
        return;
    }
  };

  const open = (chosen: EventPhoto, from: HostInstance | null) => {
    if (!options) return;
    opener.current = from;
    setPhoto(chosen);
    setFailed(null);
    setStep("menu");
  };

  const remove = () => {
    if (!options || !photo || busy) return;
    const { api, eventId, album, onRemoving } = options;
    const gone = () => {
      setStep(null);
      onRemoving?.(photo);
      album.feed.deleted(photo.photoId);
    };
    setBusy(true);
    setFailed(null);
    deleteAlbumPhoto(api, eventId, photo.photoId).then(
      () => {
        setBusy(false);
        gone();
        announceQueued(DELETED);
      },
      (error: unknown) => {
        setBusy(false);
        const why = albumFailure(error, "delete");
        // Already gone is what they wanted; anything else (under review, offline) stays in the sheet, saying why.
        if (why.kind === "gone") {
          gone();
          return;
        }
        const text = albumFailureText(why);
        setFailed(text);
        AccessibilityInfo.announceForAccessibility(text);
      },
    );
  };

  const actions: PhotoAction[] = photo && options ? photoActions(photo, options.viewerIsHost) : [];
  const sheets = (
    <>
      <Sheet menu visible={step === "menu" && photo !== null} title={PHOTO_OPTIONS} onClose={close} returnFocusTo={opener}>
        {photo ? actions.map((action) => <MenuRowButton key={action.id} action={action} onPress={() => run(action.id, photo)} />) : null}
      </Sheet>
      <DialogSheet
        visible={step === "delete" && photo !== null}
        title={DELETE_QUESTION}
        body={DELETE_BODY}
        secondary={{ label: "Cancel", onPress: close }}
        primary={{ label: DELETE, variant: "danger", onPress: remove }}
        dismissLabel="Cancel"
        busyLabel={busy ? DELETING : undefined}
        onDismiss={close}
      >
        {failed ? (
          <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.failure}>
            {failed}
          </AppText>
        ) : null}
      </DialogSheet>
    </>
  );

  return { open, run, sheets, failure };
}

/** A menu row (§5.8's style): 56 tall, a 24 icon, the label, a line under it; Delete's in `danger`. */
function MenuRowButton({ action, onPress }: { action: PhotoAction; onPress: () => void }) {
  const palette = usePalette();
  const colour = action.danger ? palette.danger : palette.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: palette.surfaceBorder }, pressed && { backgroundColor: palette.hover }]}
    >
      <Icon name={action.icon} size={24} color={colour} />
      <View style={styles.rowWords}>
        <AppText style={{ color: colour }}>{action.label}</AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", columnGap: space(2), borderBottomWidth: 1, marginHorizontal: -space(1), paddingHorizontal: space(1) },
  rowWords: { flex: 1 },
  failure: { marginTop: space(1) },
});
