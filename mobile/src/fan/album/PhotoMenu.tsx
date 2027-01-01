import { useRouter } from "expo-router";
import { useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View, type HostInstance } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { deleteAlbumPhoto, hideAlbumPhoto, unhideAlbumPhoto } from "~/api/event-album";
import { NotFoundError } from "~/api/events";
import { focusSoon } from "~/fan/chat/focus-soon";
import { peopleStore } from "~/fan/people/people-store";
import type { EventPhoto } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { DialogSheet } from "~/ui/DialogSheet";
import { Icon } from "~/ui/Icon";
import { Sheet } from "~/ui/Sheet";
import type { AlbumFeed } from "./album-feed";
import { ACTION_FAILED, DELETE, DELETE_BODY, DELETE_QUESTION, DELETED, DELETING, HIDDEN, PHOTO_OPTIONS, UNHIDDEN } from "./album-words";
import { photoActions, type PhotoAction, type PhotoActionId } from "./photo-actions";

interface Options {
  api: ApiClient;
  eventId: string;
  feed: AlbumFeed;
  viewerIsHost: boolean;
  /** Just before a deleted photo leaves (the viewer moves on to the next). */
  onDeleting?: (photo: EventPhoto) => void;
}

/**
 * A photo's options and what they do (§5.11): `open` from a long press or the viewer's ⋯, `run` from a screen reader's
 * action (the same rows). Hide and Unhide act at once (they can be undone); Delete asks first; Report opens the app's
 * report page. `sheets` is what to render. Focus goes back to the tile or button a sheet came from when it closes.
 */
export function usePhotoMenu(options: Options | null): {
  open: (photo: EventPhoto, from: HostInstance | null) => void;
  run: (id: PhotoActionId, photo: EventPhoto, from?: HostInstance | null) => void;
  sheets: ReactNode;
} {
  const router = useRouter();
  const [photo, setPhoto] = useState<EventPhoto | null>(null);
  const [step, setStep] = useState<"menu" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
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
    const { api, eventId, feed, viewerIsHost } = options;
    if (from !== undefined) opener.current = from;
    setPhoto(chosen);
    setFailed(null);
    switch (id) {
      case "report":
        setStep(null);
        peopleStore.reportOn({ albumPhoto: { eventId, photoId: chosen.photoId, name: chosen.uploader.displayName, hostView: viewerIsHost } });
        router.push("/people/report");
        return;
      case "hide":
      case "unhide":
        setStep(null);
        (id === "hide" ? hideAlbumPhoto(api, eventId, chosen.photoId) : unhideAlbumPhoto(api, eventId, chosen.photoId)).then(
          () => {
            feed.setHidden(chosen.photoId, id === "hide");
            announceQueued(id === "hide" ? HIDDEN : UNHIDDEN);
          },
          (error: unknown) => {
            const conflict = error instanceof ApiError && (error.status === 409 || error.status === 429);
            AccessibilityInfo.announceForAccessibility(conflict && error.message ? error.message : ACTION_FAILED);
          },
        );
        return;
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
    const { api, eventId, feed, onDeleting } = options;
    setBusy(true);
    setFailed(null);
    deleteAlbumPhoto(api, eventId, photo.photoId).then(
      () => {
        setBusy(false);
        setStep(null);
        onDeleting?.(photo);
        feed.removed(photo.photoId);
        announceQueued(DELETED);
      },
      (error: unknown) => {
        setBusy(false);
        if (error instanceof NotFoundError || (error instanceof ApiError && error.status === 404)) {
          setStep(null);
          onDeleting?.(photo);
          feed.removed(photo.photoId);
          return;
        }
        const text = error instanceof ApiError && error.status < 500 && error.message ? error.message : ACTION_FAILED;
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

  return { open, run, sheets };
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
