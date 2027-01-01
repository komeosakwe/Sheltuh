import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, FlatList, Pressable, StyleSheet, useWindowDimensions, View, type HostInstance, type PressableInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ApiClient } from "~/api/client";
import { useApiClient } from "~/api/useApiClient";
import { eventAlbumEnabled } from "~/config/env";
import { useOnline } from "~/door/useOnline";
import { useBackTo } from "~/fan/back-to";
import { focusSoon } from "~/fan/chat/focus-soon";
import { useChatState } from "~/fan/chat/useChatState";
import { FanHeader } from "~/fan/FanHeader";
import { useLargeText } from "~/fan/large-text";
import { useEvent } from "~/fan/useEvent";
import { eventZone, type EventChatState, type EventPhoto, type SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Icon } from "~/ui/Icon";
import { IconButton } from "~/ui/IconButton";
import { StateMessage } from "~/ui/StateMessage";
import { useNow } from "~/ui/useNow";
import type { AlbumFeed, AlbumSnapshot } from "./album-feed";
import {
  ADD_PHOTOS,
  ALBUM_OPTIONS,
  albumMeta,
  ALL_SHOWN,
  BUSY_LOAD,
  EMPTY_TITLE,
  emptyBody,
  HOST_OFF_NOTICE,
  JOIN_TO_ADD,
  LOAD_FAILED,
  LOADING_MORE,
  MORE_FAILED,
  noRoomText,
  NOT_AVAILABLE,
  NOT_AVAILABLE_BODY,
  NOT_JOINED_BODY,
  NOT_JOINED_TITLE,
  noticeLine,
  OFF_BODY,
  OFF_TITLE,
  OFFLINE_NOTICE,
  onlyFirstText,
  PHOTOS,
  PICKER_FAILED,
  pickLimit,
  POLL_FAILED,
  uploadsOpen,
} from "./album-words";
import { AlbumOptions } from "./AlbumOptions";
import { AlbumSkeleton } from "./AlbumSkeleton";
import { AlbumTile } from "./AlbumTile";
import { ALBUM_GRID, albumColumns, TILE_GAP, tileSide } from "./options";
import { pickAlbumPhotos } from "./pick-photos";
import { photoActions } from "./photo-actions";
import { usePhotoMenu } from "./PhotoMenu";
import { ReviewSheet } from "./ReviewSheet";
import type { PickedPhoto } from "./upload-queue";
import { UploadTray } from "./UploadTray";
import { useAlbum, useUploads } from "./useAlbum";

/** While it's in front, the album is read again this often (new photos, hides, the counts). */
const REFRESH_MS = 60_000;

/**
 * An event's photo album (docs/design/event-chat.md §3.1, §5.9): the title block (Photos, the event and the count, Add
 * photos, the notice), the upload tray while photos are being added, then the grid, full bleed, three across on a phone,
 * newest first, 60 at a time. It's the chat's: someone not in it is sent to join, and a build without the album
 * (EXPO_PUBLIC_EVENT_ALBUM) never asks for it and says it isn't available. Opened with the event's slug
 * (`/album/{eventId}?slug=`), so its title and times come from the event page's copy.
 */
export function AlbumScreen() {
  const params = useLocalSearchParams<{ eventId: string; slug?: string }>();
  const eventId = typeof params.eventId === "string" ? params.eventId : "";
  const slug = typeof params.slug === "string" ? params.slug : "";
  const on = eventAlbumEnabled();
  const api = useApiClient();
  const router = useRouter();
  const backTo = useBackTo();
  const palette = usePalette();
  const { state: eventLoad } = useEvent(api, on ? slug : "");
  const event = eventLoad.status === "ready" ? eventLoad.event : null;
  const { state: chatLoad, reload: reloadChat, refresh: refreshChat } = useChatState(api, on && eventId ? eventId : null);
  const chat = chatLoad.status === "ready" ? chatLoad.chat : null;
  // In the album: a member of the chat (or its host) whose state carries the album.
  const inAlbum = chat !== null && chat.album !== undefined && chat.album.photoCount !== null && (chat.me.member || chat.me.isHost);
  const { feed, snap } = useAlbum(api, on && inAlbum ? eventId : null);

  const back = () => {
    if (router.canGoBack()) router.back();
    else if (slug) router.replace({ pathname: "/events/[slug]", params: { slug } });
    else router.replace("/");
  };
  const toChat = () => {
    if (!backTo("chat/[eventId]", { eventId, ...(slug ? { slug } : {}) })) router.push({ pathname: "/chat/[eventId]", params: { eventId, ...(slug ? { slug } : {}) } });
  };
  const unavailable = <StateMessage title={NOT_AVAILABLE} body={NOT_AVAILABLE_BODY} action={{ label: "Back", onPress: back }} />;

  let body: ReactNode;
  if (!on || !api || !eventId) body = unavailable;
  else if (chatLoad.status === "loading") body = <AlbumSkeleton />;
  else if (chatLoad.status === "error") {
    body = <StateMessage alert title={chatLoad.busy ? BUSY_LOAD : LOAD_FAILED} body={chatLoad.busy ? undefined : chatLoad.message} action={{ label: "Try again", onPress: reloadChat }} />;
  } else if (!chat || !chat.album) body = unavailable;
  else if (!chat.me.member && !chat.me.isHost) {
    body =
      chat.me.canJoin || chat.me.joinBlocked === "no_profile" ? (
        <StateMessage title={NOT_JOINED_TITLE} body={NOT_JOINED_BODY} action={{ label: JOIN_TO_ADD, onPress: toChat }} />
      ) : (
        unavailable
      );
  } else if (!chat.album.enabled && !chat.me.isHost) body = <StateMessage title={OFF_TITLE} body={OFF_BODY} />;
  else if (!feed || !inAlbum) body = unavailable;
  else if (snap.load.status === "loading") body = <AlbumSkeleton />;
  else if (snap.load.status === "error") {
    body = <StateMessage alert title={snap.load.busy ? BUSY_LOAD : LOAD_FAILED} body={snap.load.busy ? undefined : snap.load.message} action={{ label: "Try again", onPress: () => void feed.load() }} />;
  } else if (snap.load.status === "off") body = <StateMessage title={OFF_TITLE} body={OFF_BODY} />;
  else if (snap.load.status !== "ready") body = unavailable;
  else {
    return <AlbumOpen api={api} chat={chat} event={event} feed={feed} snap={snap} onBack={back} onChanged={refreshChat} />;
  }
  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      <FanHeader onBack={back} />
      <View style={styles.fill}>{body}</View>
    </View>
  );
}

interface OpenProps {
  api: ApiClient;
  chat: EventChatState;
  event: SheltuhEvent | null;
  feed: AlbumFeed;
  snap: AlbumSnapshot;
  onBack: () => void;
  onChanged: () => void;
}

function AlbumOpen({ api, chat, event, feed, snap, onBack, onChanged }: OpenProps) {
  const router = useRouter();
  const palette = usePalette();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const large = useLargeText();
  const online = useOnline();
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const zone = eventZone(event?.timeZone);
  const isHost = chat.me.isHost;
  const summary = snap.summary ?? chat.album ?? null;
  const { queue, uploads } = useUploads(api, chat.eventId);

  // Read again when the screen is back in front (after the viewer, the report page), and every minute while it is.
  const shownBefore = useRef(false);
  const opened = useRef<HostInstance | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (shownBefore.current) {
        void feed.refresh();
        // Back from the viewer: focus on the tile that opened it.
        const tile = opened.current;
        if (tile) focusSoon(() => tile);
      }
      shownBefore.current = true;
    }, [feed]),
  );
  useEffect(() => {
    if (!focused) return;
    const timer = setInterval(() => void feed.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [focused, feed]);

  // Screen reader focus on the title once the album is open.
  const titleRef = useRef<HostInstance | null>(null);
  useEffect(() => focusOn(titleRef), []);

  const menu = usePhotoMenu({ api, eventId: chat.eventId, feed, viewerIsHost: isHost });
  const [options, setOptions] = useState(false);
  const optionsButton = useRef<PressableInstance>(null);

  // Adding photos: the picker, then the review sheet, then the tray.
  const addButton = useRef<PressableInstance>(null);
  const [picking, setPicking] = useState(false);
  const [addNote, setAddNote] = useState<string | null>(null);
  const [review, setReview] = useState<PickedPhoto[] | null>(null);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const canAdd = summary !== null && summary.enabled && !summary.locked && !chat.locked && (chat.me.member || isHost) && uploadsOpen(summary, now);
  const add = () => {
    if (!summary || picking) return;
    const limit = pickLimit(summary);
    if (limit === 0) {
      const text = noRoomText(summary, now);
      setAddNote(text);
      AccessibilityInfo.announceForAccessibility(text);
      return;
    }
    setAddNote(null);
    setPicking(true);
    pickAlbumPhotos(limit).then(
      (picked) => {
        setPicking(false);
        if (!picked) return;
        setReviewNotice(picked.more ? onlyFirstText(limit) : null);
        setReview(picked.photos);
      },
      () => {
        setPicking(false);
        setAddNote(PICKER_FAILED);
        AccessibilityInfo.announceForAccessibility(PICKER_FAILED);
      },
    );
  };
  const startUploads = () => {
    if (!review || review.length === 0 || !queue) return;
    queue.start(review);
    setReview(null);
    setReviewNotice(null);
  };
  const dismissTray = useCallback(() => queue?.dismiss(), [queue]);

  const columns = albumColumns(width);
  const side = tileSide(width);
  const total = summary?.photoCount ?? snap.photos.length;
  const open = (photo: EventPhoto, from: HostInstance | null) => {
    opened.current = from;
    router.push({ pathname: "/album/photo", params: { eventId: chat.eventId, photoId: photo.photoId } });
  };

  const notice = !online ? OFFLINE_NOTICE : snap.refreshFailed ? POLL_FAILED : null;
  const header = (
    <View style={[styles.header, ALBUM_GRID === "bleed" && styles.headerBleed]}>
      <View style={styles.titleBlock}>
        <AppText
          ref={(node) => {
            titleRef.current = node;
          }}
          variant="title"
          accessibilityRole="header"
        >
          {PHOTOS}
        </AppText>
        {albumMeta(event?.title ?? null, summary?.photoCount ?? null) ? (
          <AppText variant="metaM" tone="muted">
            {albumMeta(event?.title ?? null, summary?.photoCount ?? null)}
          </AppText>
        ) : null}
      </View>
      {canAdd ? (
        // Alone (no Save all without expo-media-library), it hugs the start; full width at large text.
        <Button ref={addButton} variant="signal" icon="plus" label={ADD_PHOTOS} busy={picking} hug={large ? false : "start"} onPress={add} />
      ) : null}
      {addNote ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
          {addNote}
        </AppText>
      ) : null}
      {summary ? (
        <AppText variant="bodyS" tone="muted">
          {noticeLine(summary, now, zone)}
        </AppText>
      ) : null}
      {isHost && summary && !summary.enabled ? (
        <View style={styles.noticeRow}>
          <Icon name="hide" size={16} color={palette.foreground} />
          <AppText variant="bodyS" style={styles.fill}>
            {HOST_OFF_NOTICE}
          </AppText>
        </View>
      ) : null}
      {notice ? (
        <View style={styles.noticeRow} accessibilityLiveRegion="polite">
          <Icon name={online ? "recent" : "offline"} size={16} color={palette.muted} />
          <AppText variant="metaS" tone="muted" style={styles.fill}>
            {notice}
          </AppText>
        </View>
      ) : null}
      {uploads.items.length > 0 ? <UploadTray uploads={uploads} onCancel={() => queue?.cancel()} onRetry={(key) => queue?.retry(key)} onDismiss={dismissTray} /> : null}
    </View>
  );

  const footer =
    snap.photos.length === 0 ? undefined : snap.older.failed ? (
      <Pressable accessibilityRole="button" accessibilityLabel={MORE_FAILED} onPress={() => void feed.loadOlder()} style={styles.footer}>
        <AppText variant="metaS" tone="danger">
          {MORE_FAILED}
        </AppText>
      </Pressable>
    ) : snap.hasOlder ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={LOADING_MORE}
        accessibilityState={{ busy: snap.older.loading }}
        onPress={() => void feed.loadOlder()}
        style={styles.footer}
      >
        <AppText variant="metaS" tone="muted">
          {LOADING_MORE}
        </AppText>
      </Pressable>
    ) : (
      <View style={styles.footer}>
        <AppText variant="metaS" tone="muted">
          {ALL_SHOWN}
        </AppText>
      </View>
    );

  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      <FanHeader onBack={onBack} actions={<IconButton ref={optionsButton} glass={40} icon="more" label={ALBUM_OPTIONS} onPress={() => setOptions(true)} />} />
      <FlatList
        key={`grid-${columns}`}
        testID="album-grid"
        data={snap.photos}
        keyExtractor={(photo) => photo.photoId}
        numColumns={columns}
        columnWrapperStyle={styles.columns}
        ItemSeparatorComponent={Gap}
        style={styles.fill}
        contentContainerStyle={[{ paddingBottom: insets.bottom + space(2) }, ALBUM_GRID === "inset" && styles.inset]}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        ListEmptyComponent={
          <View style={styles.empty}>
            <AppText variant="heading" accessibilityRole="header" style={styles.centred}>
              {EMPTY_TITLE}
            </AppText>
            <AppText variant="bodyS" tone="muted" style={styles.centred}>
              {emptyBody(summary, now)}
            </AppText>
          </View>
        }
        onEndReached={() => void feed.loadOlder()}
        onEndReachedThreshold={0.5}
        renderItem={({ item: photo, index }) => (
          <AlbumTile
            photo={photo}
            index={index + 1}
            total={Math.max(total, snap.photos.length)}
            side={side}
            actions={photoActions(photo, isHost)}
            onOpen={(from) => open(photo, from)}
            onMenu={(from) => menu.open(photo, from)}
            onAction={(id, from) => menu.run(id, photo, from)}
            onFailed={() => void feed.refresh()}
          />
        )}
      />
      {menu.sheets}
      <AlbumOptions visible={options} api={api} chat={chat} onClose={() => setOptions(false)} onChanged={onChanged} returnFocusTo={optionsButton} />
      <ReviewSheet
        photos={review}
        notice={reviewNotice}
        onChange={(next) => setReview(next.length > 0 ? next : null)}
        onAdd={startUploads}
        onClose={() => setReview(null)}
        returnFocusTo={addButton}
      />
    </View>
  );
}

function Gap() {
  return <View style={styles.gap} />;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { paddingTop: space(1), paddingBottom: space(2), rowGap: space(1.5) },
  headerBleed: { paddingHorizontal: space(2) },
  titleBlock: { rowGap: space(0.5), marginBottom: space(0.5) },
  noticeRow: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  columns: { columnGap: TILE_GAP },
  gap: { height: TILE_GAP },
  inset: { paddingHorizontal: space(2) },
  empty: { alignItems: "center", paddingTop: space(6), paddingHorizontal: space(2), rowGap: space(1) },
  centred: { textAlign: "center" },
  footer: { minHeight: 48, alignItems: "center", justifyContent: "center" },
});
