import { Image } from "expo-image";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type HostInstance,
  type LayoutChangeEvent,
  type PressableInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApiClient } from "~/api/useApiClient";
import { eventAlbumEnabled } from "~/config/env";
import { useOnline } from "~/door/useOnline";
import { focusSoon } from "~/fan/chat/focus-soon";
import { useChatState } from "~/fan/chat/useChatState";
import { useEvent } from "~/fan/useEvent";
import { albumGoneWords, eventZone, type EventPhoto } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space, TARGET_MIN } from "~/theme/tokens";
import { announceQueued, focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Dots } from "~/ui/Dots";
import { Icon, type IconName } from "~/ui/Icon";
import { IconButton } from "~/ui/IconButton";
import { StateMessage } from "~/ui/StateMessage";
import { TextLink } from "~/ui/TextLink";
import { useNow } from "~/ui/useNow";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { existingAlbum } from "./album-feed";
import {
  addedLine,
  CLOSE,
  counterText,
  FIRST_PHOTO,
  HIDDEN_NOTICE,
  HOST_MARK,
  LAST_PHOTO,
  LESS,
  LOAD_FAILED,
  MORE,
  NEXT,
  NOT_AVAILABLE,
  NOT_AVAILABLE_BODY,
  OPEN_IN,
  PHOTO_GONE,
  PHOTO_OPTIONS,
  PREVIOUS,
  SHARE,
  SHARE_FAILED,
  SHARING,
  TILE_FAILED,
  TILE_RETRY_HINT,
  TRY_AGAIN,
  UNHIDE,
} from "./album-words";
import { usePhotoMenu } from "./PhotoMenu";
import { clearSharedPhotos, SHARE_KIND, sharePhoto } from "./share-photo";
import { useAlbum, useAlbumPolling } from "./useAlbum";
import { MAX_ZOOM, ZoomablePhoto } from "./ZoomablePhoto";

/** A caption longer than this may run past 3 lines: it gets More. */
const LONG_CAPTION = 110;

/** A page of the viewer: a photo, or the place of one that went while it was open. */
type Page = { kind: "photo"; photo: EventPhoto } | { kind: "gone"; photoId: string };
const pageKey = (page: Page) => (page.kind === "photo" ? page.photo.photoId : `gone-${page.photoId}`);

/**
 * One photo of the album, full screen on black (docs/design/event-chat.md §3.1, §5.11): a top bar (Close, "12 of 48",
 * Photo options), the photo itself, whole, paging sideways through the album as the grid shows it and reading older
 * photos at the end of those loaded (the thumbnail first, then the 2048 px JPEG; pinch zooms to 3×, and on Android a
 * double tap to 2×), and under it the caption, who added it (the host's mark) and when, and Previous, Share and Next
 * (Share opens the file in another app on Android). Nothing is drawn on a photo. The host sees a hidden one with
 * "Hidden from members." and Unhide. A photo that goes while it's shown (deleted, hidden, reported) leaves "This photo
 * isn't available any more." in its place; your own, deleted here, gives way to the next (or closes the viewer after the
 * last). An image that doesn't load asks for fresh links, and a tap on it tries again. `/album/photo?eventId=&photoId=&slug=`.
 */
export function PhotoViewer() {
  const params = useLocalSearchParams<{ eventId: string; photoId: string; slug?: string }>();
  const eventId = typeof params.eventId === "string" ? params.eventId : "";
  const opened = typeof params.photoId === "string" ? params.photoId : "";
  const slug = typeof params.slug === "string" ? params.slug : "";
  const on = eventAlbumEnabled();
  const api = useApiClient();
  const router = useRouter();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const focused = useIsFocused();
  const online = useOnline();
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const { state: eventLoad } = useEvent(api, on ? slug : "");
  const zone = eventZone(eventLoad.status === "ready" ? eventLoad.event.timeZone : undefined);
  const { state: chatLoad } = useChatState(api, on && eventId ? eventId : null);
  const chat = chatLoad.status === "ready" ? chatLoad.chat : null;
  // The album the grid opened (at once), else once the chat's state says they're in it (opened from a link).
  const kept = on && eventId ? existingAlbum(eventId) : null;
  const member = chat !== null && chat.me.member && chat.album !== undefined && chat.album.photoCount !== null;
  const isHost = chat ? chat.me.isHost : (kept?.isHost ?? false);
  const init = member && chat ? { isHost, ...(chat.album ? { summary: chat.album } : {}) } : kept && chatLoad.status !== "ready" ? { isHost } : null;
  const { album, view } = useAlbum(api, on && eventId ? eventId : null, init);
  const snap = view.snap;
  useAlbumPolling(album, view, { focused, online });
  // Photos downloaded to share go when the viewer does (Android's viewer has had them by then).
  useEffect(() => () => clearSharedPhotos(), []);

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: "/album/[eventId]", params: { eventId, ...(slug ? { slug } : {}) } });
  };

  // The photo shown, and where it was (for the place of one that goes).
  const [currentId, setCurrentId] = useState(opened);
  const [lastAt, setLastAt] = useState(0);
  const [deletedHere, setDeletedHere] = useState<ReadonlySet<string>>(() => new Set());
  const [zoomed, setZoomed] = useState(false);
  const photos = snap.photos;
  const ready = view.load.status === "ready";
  const at = photos.findIndex((photo) => photo.photoId === currentId);
  if (at !== -1 && at !== lastAt) setLastAt(at);
  const pages: Page[] = useMemo(() => {
    const shown: Page[] = photos.map((photo) => ({ kind: "photo", photo }));
    if (at !== -1 || !ready || deletedHere.has(currentId)) return shown;
    const place = Math.min(lastAt, shown.length);
    return [...shown.slice(0, place), { kind: "gone", photoId: currentId }, ...shown.slice(place)];
  }, [photos, at, currentId, ready, deletedHere, lastAt]);
  const index = Math.max(
    0,
    pages.findIndex((page) => (page.kind === "photo" ? page.photo.photoId : page.photoId) === currentId),
  );
  const page = pages[index];
  const photo = page?.kind === "photo" ? page.photo : null;
  // The album's count, not just what's loaded (older photos are read as the end comes).
  const total = Math.max(snap.summary?.photoCount ?? 0, photos.length, 1);
  const shownNumber = photo ? at + 1 : Math.min(lastAt + 1, total);

  // Paging: swipes set the photo shown; Previous, Next and a delete scroll to it.
  const list = useRef<FlatList<Page>>(null);
  const [area, setArea] = useState<{ width: number; height: number } | null>(null);
  // The page the list is scrolled to, so a change in the pages (one deleted, one gone) keeps the photo shown in view.
  const scrolledTo = useRef(index);
  const goTo = (target: number, say: boolean) => {
    const next = pages[target];
    if (!next) return;
    scrolledTo.current = target;
    setCurrentId(next.kind === "photo" ? next.photo.photoId : next.photoId);
    list.current?.scrollToIndex({ index: target, animated: !reducedMotion });
    if (say) announceQueued(counterText(Math.min(target + 1, total), total));
  };
  // Next at the end of what's loaded: the older photos first, then on to the first of them.
  const [loadingNext, setLoadingNext] = useState(false);
  const next = () => {
    if (index + 1 < pages.length) return goTo(index + 1, true);
    if (!album || !snap.hasMore || loadingNext) return;
    setLoadingNext(true);
    void album.feed.loadOlder().then((added) => {
      setLoadingNext(false);
      const first = added?.[0];
      if (!first) return;
      const target = album.feed.getSnapshot().photos.findIndex((shown) => shown.photoId === first.photoId);
      scrolledTo.current = target;
      setCurrentId(first.photoId);
      announceQueued(counterText(target + 1, Math.max(album.feed.getSnapshot().summary?.photoCount ?? 0, target + 1)));
    });
  };
  useEffect(() => {
    if (scrolledTo.current === index) return;
    scrolledTo.current = index;
    list.current?.scrollToIndex({ index, animated: false });
  }, [index, pages.length]);

  // Screen reader focus on the counter once it's open.
  const counterRef = useRef<HostInstance | null>(null);
  const shown = ready && area !== null;
  useEffect(() => {
    if (shown) return focusOn(counterRef);
    return undefined;
  }, [shown]);

  const moreButton = useRef<PressableInstance>(null);
  const menu = usePhotoMenu(
    album && api
      ? {
          api,
          eventId,
          album,
          viewerIsHost: isHost,
          onRemoving: (gone) => {
            setDeletedHere((ids) => new Set(ids).add(gone.photoId));
            const from = photos.findIndex((shownPhoto) => shownPhoto.photoId === gone.photoId);
            const after = photos[from + 1] ?? photos[from - 1];
            if (!after) return close();
            setCurrentId(after.photoId);
            // Focus on the counter, which now says where they are.
            focusSoon(() => counterRef.current);
          },
        }
      : null,
  );

  const [sharing, setSharing] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);
  const share = () => {
    if (!api || !photo || sharing) return;
    setSharing(true);
    setShareFailed(false);
    sharePhoto(api, eventId, photo.photoId).then(
      () => setSharing(false),
      () => {
        setSharing(false);
        setShareFailed(true);
        AccessibilityInfo.announceForAccessibility(SHARE_FAILED);
      },
    );
  };

  const [expanded, setExpanded] = useState(false);
  const [shownFor, setShownFor] = useState(currentId);
  if (shownFor !== currentId) {
    setShownFor(currentId);
    setExpanded(false);
    setShareFailed(false);
  }

  const notHere = !on || !api || !eventId || (chatLoad.status === "ready" && !member) || chatLoad.status === "not-found" || chatLoad.status === "unavailable";
  let body;
  if (notHere) {
    body = <StateMessage title={NOT_AVAILABLE} body={NOT_AVAILABLE_BODY} action={{ label: CLOSE, onPress: close }} />;
  } else if (view.load.status === "gone") {
    const words = albumGoneWords(view.load.reason);
    body = <StateMessage title={words.title} body={words.line} action={{ label: CLOSE, onPress: close }} />;
  } else if (view.load.status === "error") {
    body = <StateMessage alert title={LOAD_FAILED} body={view.load.message} action={{ label: TRY_AGAIN, onPress: () => void album?.open() }} />;
  } else if (!ready || !area) {
    body = null;
  } else {
    body = (
      <FlatList
        ref={list}
        testID="photo-pages"
        horizontal
        pagingEnabled
        scrollEnabled={!zoomed}
        data={pages}
        keyExtractor={pageKey}
        initialScrollIndex={index}
        getItemLayout={(_, i) => ({ length: area.width, offset: area.width * i, index: i })}
        showsHorizontalScrollIndicator={false}
        onEndReached={() => {
          if (!snap.olderFailure) void album?.feed.loadOlder();
        }}
        onMomentumScrollEnd={({ nativeEvent }) => {
          const landed = Math.round(nativeEvent.contentOffset.x / area.width);
          const nextPage = pages[landed];
          scrolledTo.current = landed;
          if (nextPage) setCurrentId(nextPage.kind === "photo" ? nextPage.photo.photoId : nextPage.photoId);
        }}
        renderItem={({ item, index: i }) =>
          item.kind === "photo" ? (
            <PhotoPage
              photo={item.photo}
              label={item.photo.caption?.trim() || `Photo ${i + 1} of ${total}`}
              width={area.width}
              height={area.height}
              active={item.photo.photoId === currentId}
              onZoomChange={setZoomed}
              onLinkFailed={(fromUser) => album?.feed.linkFailed(item.photo.photoId, { fromUser })}
            />
          ) : (
            <View style={[styles.gone, { width: area.width, height: area.height }]}>
              <AppText variant="bodyS" tone="muted" style={styles.centred}>
                {PHOTO_GONE}
              </AppText>
            </View>
          )
        }
      />
    );
  }

  const first = index <= 0;
  const last = index >= pages.length - 1 && !snap.hasMore;
  const caption = photo?.caption?.trim() ?? "";
  const hiddenWho = photo ? (snap.hiddenBySheltuh.has(photo.photoId) ? " Sheltüh hid it." : snap.hiddenHere.has(photo.photoId) ? " You hid it." : "") : "";
  const counted = ready && photos.length > 0;
  return (
    <View style={[styles.fill, { backgroundColor: palette.background, paddingTop: insets.top }]}>
      <View style={[styles.topBar, { paddingLeft: space(1) + insets.left, paddingRight: space(1) + insets.right }]}>
        <IconButton icon="close" label={CLOSE} onPress={close} />
        <View
          ref={(node) => {
            counterRef.current = node;
          }}
          accessible
          accessibilityLabel={counted ? counterText(shownNumber, total) : undefined}
          style={styles.counter}
        >
          {counted ? (
            <AppText variant="metaM" style={styles.centred}>
              {counterText(shownNumber, total)}
            </AppText>
          ) : null}
        </View>
        {photo ? <IconButton ref={moreButton} icon="more" label={PHOTO_OPTIONS} onPress={() => menu.open(photo, moreButton.current)} /> : <View style={styles.balance} />}
      </View>
      <View
        testID="photo-area"
        style={styles.fill}
        onLayout={(event: LayoutChangeEvent) => {
          const { width, height } = event.nativeEvent.layout;
          if (!area || area.width !== width || area.height !== height) setArea({ width, height });
        }}
      >
        {body}
      </View>
      <View style={[styles.bottom, { paddingBottom: insets.bottom, paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}>
        {photo?.hidden && isHost ? (
          <View style={styles.hiddenRow}>
            <Icon name="hide" size={16} color={palette.foreground} />
            <AppText variant="bodyS" style={styles.fill}>
              {`${HIDDEN_NOTICE}${hiddenWho}`}
            </AppText>
            <TextLink label={UNHIDE} role="button" hint="Shows the photo to members again" onPress={() => menu.run("unhide", photo)} />
          </View>
        ) : null}
        {menu.failure ? (
          <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
            {menu.failure}
          </AppText>
        ) : null}
        {caption ? (
          <View>
            <AppText numberOfLines={expanded ? undefined : 3} selectable>
              {caption}
            </AppText>
            {caption.length > LONG_CAPTION ? <TextLink label={expanded ? LESS : MORE} role="button" onPress={() => setExpanded((open) => !open)} /> : null}
          </View>
        ) : null}
        {photo ? (
          <View style={styles.addedRow} accessible accessibilityLabel={`${photo.uploader.isHost && !photo.fromYou ? "From the host. " : ""}${addedLine(photo, now, zone)}`}>
            {photo.uploader.isHost ? (
              <View style={styles.hostMark}>
                <Dots />
                <AppText variant="tag">{HOST_MARK}</AppText>
              </View>
            ) : null}
            <AppText variant="metaS" tone="muted" style={styles.shrink}>
              {addedLine(photo, now, zone)}
            </AppText>
          </View>
        ) : null}
        {shareFailed ? (
          <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
            {SHARE_FAILED}
          </AppText>
        ) : null}
        <View style={styles.actions}>
          <ActionCell icon="chevronLeft" label={PREVIOUS} endLabel={FIRST_PHOTO} atEnd={first} onPress={() => goTo(index - 1, true)} />
          <ActionCell
            icon={SHARE_KIND === "share" ? "share" : "external"}
            label={sharing ? SHARING : SHARE_KIND === "share" ? SHARE : OPEN_IN}
            hint={SHARE_KIND === "share" ? "Opens the share sheet, where you can save it to Photos" : "Opens the photo in another app, where you can save or share it"}
            busy={sharing}
            atEnd={!photo}
            onPress={share}
          />
          <ActionCell icon="chevronRight" label={NEXT} endLabel={LAST_PHOTO} atEnd={last} busy={loadingNext} onPress={next} />
        </View>
      </View>
      {menu.sheets}
    </View>
  );
}

/**
 * One page: the photo whole on black (`contain`), the thumbnail shown scaled until the 2048 px JPEG is in, both kept by
 * the photo's id. On iPhones it sits in a zooming scroll view (pinch to 3×; swiping pages only while it isn't zoomed); on
 * Android, ZoomablePhoto (pinch to 3×, a double tap to 2×). One that doesn't load asks for fresh links (`onLinkFailed`),
 * tries again by itself when they come, and a tap tries at once.
 */
const PhotoPage = memo(function PhotoPage({
  photo,
  label,
  width,
  height,
  active,
  onZoomChange,
  onLinkFailed,
}: {
  photo: EventPhoto;
  label: string;
  width: number;
  height: number;
  active: boolean;
  onZoomChange: (zoomed: boolean) => void;
  onLinkFailed: (fromUser: boolean) => void;
}) {
  const palette = usePalette();
  const reducedMotion = useReducedMotion();
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  if (failed === photo.fullUrl) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}. ${TILE_FAILED}`}
        accessibilityHint={TILE_RETRY_HINT}
        onPress={() => {
          setFailed(null);
          setAttempt((n) => n + 1);
          onLinkFailed(true);
        }}
        style={[styles.gone, { width, height }]}
      >
        <Icon name="alert" size={20} color={palette.muted} />
        <AppText variant="bodyS" tone="muted" style={styles.centred}>
          {TILE_FAILED}
        </AppText>
      </Pressable>
    );
  }
  const image = (
    <Image
      key={attempt}
      source={{ uri: photo.fullUrl, cacheKey: `${photo.photoId}-full` }}
      placeholder={{ uri: photo.thumbUrl, cacheKey: `${photo.photoId}-thumb` }}
      placeholderContentFit="contain"
      contentFit="contain"
      transition={reducedMotion ? null : { duration: 150, skipOnCacheHit: "all" }}
      cachePolicy="memory-disk"
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={{ width, height }}
      onError={() => {
        setFailed(photo.fullUrl);
        onLinkFailed(false);
      }}
    />
  );
  if (Platform.OS !== "ios") {
    return (
      <ZoomablePhoto width={width} height={height} active={active} reducedMotion={reducedMotion} onZoomChange={onZoomChange}>
        {image}
      </ZoomablePhoto>
    );
  }
  return (
    <ScrollView
      style={{ width, height }}
      contentContainerStyle={{ width, height }}
      maximumZoomScale={MAX_ZOOM}
      minimumZoomScale={1}
      centerContent
      bouncesZoom
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
    >
      {image}
    </ScrollView>
  );
});

/**
 * A cell of the viewer's action row (§5.11): a 24 icon over its label, 64 tall. At the album's ends Previous and Next
 * take the disabled colour, stay focusable and say "First photo" or "Last photo".
 */
function ActionCell({ icon, label, endLabel, hint, atEnd, busy = false, onPress }: { icon: IconName; label: string; endLabel?: string; hint?: string; atEnd: boolean; busy?: boolean; onPress: () => void }) {
  const palette = usePalette();
  const colour = atEnd || busy ? palette.disabled : palette.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={atEnd && endLabel ? endLabel : label}
      accessibilityHint={atEnd ? undefined : hint}
      accessibilityState={{ disabled: atEnd, busy }}
      onPress={atEnd || busy ? undefined : onPress}
      style={({ pressed }) => [styles.cell, pressed && !atEnd && { backgroundColor: palette.hover }]}
    >
      <Icon name={icon} size={24} color={colour} />
      <AppText variant="metaS" style={[styles.centred, { color: atEnd || busy ? palette.disabled : palette.foreground }]}>
        {atEnd && endLabel ? endLabel : label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  topBar: { minHeight: 56, flexDirection: "row", alignItems: "center" },
  counter: { flex: 1, minHeight: TARGET_MIN, justifyContent: "center" },
  balance: { width: TARGET_MIN },
  centred: { textAlign: "center" },
  gone: { alignItems: "center", justifyContent: "center", rowGap: space(1), paddingHorizontal: space(4) },
  bottom: { paddingTop: space(2), rowGap: space(0.5) },
  hiddenRow: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  addedRow: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  hostMark: { flexDirection: "row", alignItems: "center", columnGap: space(0.5) },
  shrink: { flexShrink: 1 },
  actions: { flexDirection: "row", marginTop: space(1) },
  cell: { flex: 1, minHeight: 64, alignItems: "center", justifyContent: "center", rowGap: space(0.5), borderRadius: radius.control },
});
