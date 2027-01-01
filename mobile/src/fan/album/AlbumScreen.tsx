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
import {
  ALBUM_FAILURE_WORDS,
  ALBUM_FEED_WORDS,
  ALBUM_UPLOAD_WORDS,
  albumFailureText,
  albumGoneWords,
  eventZone,
  type EventChatState,
  type EventPhoto,
  type SheltuhEvent,
} from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { announceQueued, focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Icon } from "~/ui/Icon";
import { IconButton } from "~/ui/IconButton";
import { StateMessage } from "~/ui/StateMessage";
import { useNow } from "~/ui/useNow";
import type { AlbumView, AppAlbum } from "./album-feed";
import {
  ADD_PHOTOS,
  ALBUM_OPTIONS,
  albumMeta,
  ALL_SHOWN,
  BUSY_LOAD,
  canAddPhotos,
  EMPTY_TITLE,
  emptyBody,
  HOST_OFF_NOTICE,
  JOIN_TO_ADD,
  JOIN_TO_SEE,
  LOAD_FAILED,
  LOAD_MORE,
  LOADING_MORE,
  MORE_FAILED,
  noRoomText,
  NOT_AVAILABLE,
  NOT_AVAILABLE_BODY,
  NOT_JOINED_BODY,
  NOT_JOINED_BODY_CLOSED,
  NOT_JOINED_TITLE,
  noticeLine,
  OFF_BODY,
  OFF_TITLE,
  OFFLINE_NOTICE,
  onlyFirstText,
  PHOTOS,
  photosText,
  PICKER_FAILED,
  pickLimit,
  TRY_AGAIN,
  addingSaid,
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
import { discardCopy } from "./upload-steps";
import { UploadTray } from "./UploadTray";
import { useAlbum, useAlbumPolling, useUploads } from "./useAlbum";

/**
 * An event's photo album (docs/design/event-chat.md §3.1, §5.9): the title block (Photos, the event and the count, Add
 * photos, the notice), the upload tray while photos are being added, then the grid, full bleed, three across on a phone,
 * newest first, 60 at a time. It's the chat's: someone not in it (the host too) is sent to join, and a build without the
 * album (EXPO_PUBLIC_EVENT_ALBUM) never asks for it and says it isn't available. Opened with the event's slug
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
  const nowMs = useNow();
  const { state: eventLoad } = useEvent(api, on ? slug : "");
  const event = eventLoad.status === "ready" ? eventLoad.event : null;
  const { state: chatLoad, reload: reloadChat, refresh: refreshChat } = useChatState(api, on && eventId ? eventId : null);
  const chat = chatLoad.status === "ready" ? chatLoad.chat : null;
  // In the album: a member of the chat (the host joins it too) whose state carries the album.
  const inAlbum = chat !== null && chat.album !== undefined && chat.album.photoCount !== null && chat.me.member;
  const { album, view } = useAlbum(api, on && inAlbum ? eventId : null, inAlbum && chat ? { isHost: chat.me.isHost, ...(chat.album ? { summary: chat.album } : {}) } : null);

  // Not in the album any more, or it was switched off (a poll's 404, 403, 409): the chat's state says which.
  useEffect(() => album?.onGone(refreshChat), [album, refreshChat]);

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
    body = <StateMessage alert title={chatLoad.busy ? BUSY_LOAD : LOAD_FAILED} body={chatLoad.busy ? undefined : chatLoad.message} action={{ label: TRY_AGAIN, onPress: reloadChat }} />;
  } else if (!chat || !chat.album) body = unavailable;
  else if (!chat.me.member) {
    // Photos are the chat's, for its host as much as anyone (as on the web): join first. Once adding has closed,
    // joining is to see them.
    const open = nowMs < Date.parse(chat.album.uploadsCloseAt);
    body =
      chat.me.canJoin || chat.me.joinBlocked === "no_profile" ? (
        <StateMessage title={NOT_JOINED_TITLE} body={open ? NOT_JOINED_BODY : NOT_JOINED_BODY_CLOSED} action={{ label: open ? JOIN_TO_ADD : JOIN_TO_SEE, onPress: toChat }} />
      ) : (
        unavailable
      );
  } else if (!chat.album.enabled && !chat.me.isHost) body = <StateMessage title={OFF_TITLE} body={OFF_BODY} />;
  else if (!album || !inAlbum) body = unavailable;
  else if (view.load.status === "loading") body = <AlbumSkeleton />;
  else if (view.load.status === "error") {
    body = <StateMessage alert title={LOAD_FAILED} body={view.load.message} action={{ label: TRY_AGAIN, onPress: () => void album.open() }} />;
  } else if (view.load.status === "gone") {
    const words = albumGoneWords(view.load.reason);
    body = <StateMessage title={words.title} body={words.line} action={{ label: "Back", onPress: back }} />;
  } else {
    return <AlbumOpen api={api} chat={chat} event={event} album={album} view={view} onBack={back} onChanged={refreshChat} />;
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
  album: AppAlbum;
  view: AlbumView;
  onBack: () => void;
  onChanged: () => void;
}

function AlbumOpen({ api, chat, event, album, view, onBack, onChanged }: OpenProps) {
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
  const { snap } = view;
  const feed = album.feed;
  const summary = snap.summary ?? chat.album ?? null;
  const { queue, uploads } = useUploads(api, chat.eventId);
  useAlbumPolling(album, view, { focused, online });

  // Back in front (after the viewer, the report page): focus on the tile that opened it.
  const shownBefore = useRef(false);
  const opened = useRef<HostInstance | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (shownBefore.current) {
        const tile = opened.current;
        if (tile) focusSoon(() => tile);
      }
      shownBefore.current = true;
    }, []),
  );

  // Screen reader focus on the title once the album is open.
  const titleRef = useRef<HostInstance | null>(null);
  useEffect(() => focusOn(titleRef), []);

  // Each tile, by photo, for focus after a delete.
  const tiles = useRef(new Map<string, HostInstance>());
  const menu = usePhotoMenu({
    api,
    eventId: chat.eventId,
    album,
    viewerIsHost: isHost,
    onRemoving: (gone) => {
      // Focus goes to the next tile (else the one before), or the title when it was the last.
      const photos = feed.getSnapshot().photos;
      const at = photos.findIndex((photo) => photo.photoId === gone.photoId);
      const next = photos[at + 1] ?? photos[at - 1];
      focusSoon(() => (next ? (tiles.current.get(next.photoId) ?? titleRef.current) : titleRef.current));
    },
  });
  const [options, setOptions] = useState(false);
  const optionsButton = useRef<PressableInstance>(null);

  // Adding photos: the picker, then the review sheet, then the tray.
  const addButton = useRef<PressableInstance>(null);
  const trayTitle = useRef<HostInstance | null>(null);
  const [picking, setPicking] = useState(false);
  const [addNote, setAddNote] = useState<string | null>(null);
  const [review, setReview] = useState<PickedPhoto[] | null>(null);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const canAdd = summary !== null && !chat.locked && canAddPhotos(summary, now);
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
    // Each its own object: the queue knows a photo by it. The picker's copy is the tray's picture, deleted with it.
    queue.start(review.map((photo) => ({ file: { ...photo }, caption: photo.caption, preview: photo.uri })));
    announceQueued(addingSaid(review.length));
    setReview(null);
    setReviewNotice(null);
    focusSoon(() => trayTitle.current);
  };
  const closeReview = () => {
    // Nothing was added: the picker's copies go.
    for (const photo of review ?? []) discardCopy(photo.uri);
    setReview(null);
  };
  const changeReview = (next: PickedPhoto[]) => {
    for (const photo of review ?? []) if (!next.some((kept) => kept.uri === photo.uri)) discardCopy(photo.uri);
    setReview(next.length > 0 ? next : null);
  };
  const cancelUploads = () => {
    if (!queue) return;
    const { finishing } = queue.cancel();
    announceQueued(finishing > 0 ? ALBUM_UPLOAD_WORDS.finishing(finishing) : ALBUM_UPLOAD_WORDS.cancelled);
    // Cancel goes with the photos it stopped: focus to what's left of the tray, else Add photos.
    focusSoon(() => (queue.getSnapshot().items.length > 0 ? trayTitle.current : (addButton.current ?? titleRef.current)), 0);
  };
  const dismissTray = useCallback(() => {
    if (!queue) return;
    queue.clear();
    // The tray folds away: focus to Add photos (else the title), while this screen is the one in front.
    if (focused) focusSoon(() => addButton.current ?? titleRef.current, 0);
  }, [queue, focused]);

  const columns = albumColumns(width);
  const side = tileSide(width);
  const total = Math.max(summary?.photoCount ?? 0, snap.photos.length);
  const open = (photo: EventPhoto, from: HostInstance | null) => {
    opened.current = from;
    router.push({ pathname: "/album/photo", params: { eventId: chat.eventId, photoId: photo.photoId, ...(event ? { slug: event.slug } : {}) } });
  };

  // The connection and polling, said politely as they change.
  const notice = !online
    ? uploads.items.length > 0
      ? OFFLINE_NOTICE
      : ALBUM_FEED_WORDS.offline
    : snap.sessionExpired
      ? ALBUM_FAILURE_WORDS.session
      : snap.pollProblem === "unreachable"
        ? ALBUM_FEED_WORDS.unreachable
        : snap.pollProblem === "rate_limited"
          ? ALBUM_FEED_WORDS.rateLimited
          : null;
  const meta = albumMeta(event?.title ?? null, summary?.photoCount ?? null);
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
        {meta ? (
          <AppText variant="metaM" tone="muted">
            {meta}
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
      {menu.failure ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
          {menu.failure}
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
      {uploads.items.length > 0 ? (
        <UploadTray
          uploads={uploads}
          titleRef={(node) => {
            trayTitle.current = node;
          }}
          onCancel={cancelUploads}
          onRetry={(id) => (id ? queue?.retry(id) : queue?.retryFailed())}
          onDismiss={dismissTray}
        />
      ) : null}
    </View>
  );

  const loadMore = async () => {
    const added = await feed.loadOlder();
    if (added) announceQueued(added.length === 0 ? "No more photos." : `${photosText(added.length)} more loaded.`);
  };
  const more = snap.olderFailure;
  const footer =
    snap.photos.length === 0 ? undefined : (
      <View style={styles.footer}>
        {more ? (
          <AppText variant="metaS" tone="danger" accessibilityRole="alert" style={styles.centred}>
            {`${MORE_FAILED} ${albumFailureText(more)}`}
          </AppText>
        ) : null}
        {snap.hasMore ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={snap.loadingOlder ? LOADING_MORE : more ? `${TRY_AGAIN}: ${LOAD_MORE}` : LOAD_MORE}
            accessibilityState={{ busy: snap.loadingOlder }}
            onPress={() => {
              if (!snap.loadingOlder) void loadMore();
            }}
            style={styles.moreButton}
          >
            <AppText variant="metaS" style={styles.underline}>
              {snap.loadingOlder ? LOADING_MORE : more ? TRY_AGAIN : LOAD_MORE}
            </AppText>
          </Pressable>
        ) : (
          <AppText variant="metaS" tone="muted">
            {ALL_SHOWN}
          </AppText>
        )}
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
        // Older photos as the end comes near (not after a failure: that waits for Try again).
        onEndReached={() => {
          if (!snap.olderFailure) void feed.loadOlder();
        }}
        onEndReachedThreshold={0.5}
        renderItem={({ item: photo, index }) => (
          <AlbumTile
            photo={photo}
            index={index + 1}
            total={total}
            side={side}
            actions={photoActions(photo, isHost)}
            tileRef={(node) => {
              if (node) tiles.current.set(photo.photoId, node);
              else tiles.current.delete(photo.photoId);
            }}
            onOpen={(from) => open(photo, from)}
            onMenu={(from) => menu.open(photo, from)}
            onAction={(id, from) => menu.run(id, photo, from)}
            onLinkFailed={(fromUser) => feed.linkFailed(photo.photoId, { fromUser })}
          />
        )}
      />
      {menu.sheets}
      <AlbumOptions visible={options} api={api} chat={chat} onClose={() => setOptions(false)} onChanged={onChanged} returnFocusTo={optionsButton} />
      <ReviewSheet photos={review} notice={reviewNotice} onChange={changeReview} onAdd={startUploads} onClose={closeReview} returnFocusTo={addButton} />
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
  footer: { minHeight: 48, alignItems: "center", justifyContent: "center", rowGap: space(1), paddingHorizontal: space(2), paddingTop: space(1) },
  moreButton: { minHeight: 48, justifyContent: "center", paddingHorizontal: space(2) },
  underline: { textDecorationLine: "underline" },
});
