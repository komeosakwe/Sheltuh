import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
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
import { useChatState } from "~/fan/chat/useChatState";
import { useEvent } from "~/fan/useEvent";
import { eventZone, type EventPhoto } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space, TARGET_MIN } from "~/theme/tokens";
import { announceQueued, focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Icon, type IconName } from "~/ui/Icon";
import { IconButton } from "~/ui/IconButton";
import { StateMessage } from "~/ui/StateMessage";
import { TextLink } from "~/ui/TextLink";
import { useNow } from "~/ui/useNow";
import { useReducedMotion } from "~/ui/useReducedMotion";
import {
  addedLine,
  CLOSE,
  counterText,
  FIRST_PHOTO,
  HIDDEN_NOTICE,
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
  UNHIDE,
} from "./album-words";
import { usePhotoMenu } from "./PhotoMenu";
import { SHARE_KIND, sharePhoto } from "./share-photo";
import { useAlbum } from "./useAlbum";

/** A caption longer than this may run past 3 lines: it gets More. */
const LONG_CAPTION = 110;
/** The most a photo zooms (iOS's pinch). */
const MAX_ZOOM = 3;

/** A page of the viewer: a photo, or the place of one that went while it was open. */
type Page = { kind: "photo"; photo: EventPhoto } | { kind: "gone"; photoId: string };
const pageKey = (page: Page) => (page.kind === "photo" ? page.photo.photoId : `gone-${page.photoId}`);

/**
 * One photo of the album, full screen on black (docs/design/event-chat.md §3.1, §5.11): a top bar (Close, "12 of 48",
 * Photo options), the photo itself, whole, paging sideways through the album as the grid shows it (the thumbnail first,
 * then the 2048 px JPEG; pinch zooms to 3× on iPhones), and under it the caption, who added it and when, and Previous,
 * Share and Next (Share opens the file in another app on Android). Nothing is drawn on a photo. The host sees a hidden
 * one with "Hidden from members." and Unhide. A photo that goes while it's shown (deleted, hidden, reported) leaves
 * "This photo isn't available any more." in its place; your own, deleted here, gives way to the next (or closes the
 * viewer after the last). `/album/photo?eventId=&photoId=&slug=`.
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
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const { state: eventLoad } = useEvent(api, on ? slug : "");
  const zone = eventZone(eventLoad.status === "ready" ? eventLoad.event.timeZone : undefined);
  const { state: chatLoad } = useChatState(api, on && eventId ? eventId : null);
  const isHost = chatLoad.status === "ready" && chatLoad.chat.me.isHost;
  const { feed, snap } = useAlbum(api, on && eventId ? eventId : null);

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: "/album/[eventId]", params: { eventId, ...(slug ? { slug } : {}) } });
  };

  // The photo shown, and where it was (for the place of one that goes).
  const [currentId, setCurrentId] = useState(opened);
  const [lastAt, setLastAt] = useState(0);
  const [deletedHere, setDeletedHere] = useState<ReadonlySet<string>>(() => new Set());
  const photos = snap.photos;
  const at = photos.findIndex((photo) => photo.photoId === currentId);
  if (at !== -1 && at !== lastAt) setLastAt(at);
  const pages: Page[] = useMemo(() => {
    const shown: Page[] = photos.map((photo) => ({ kind: "photo", photo }));
    if (at !== -1 || snap.load.status !== "ready" || deletedHere.has(currentId)) return shown;
    const place = Math.min(lastAt, shown.length);
    return [...shown.slice(0, place), { kind: "gone", photoId: currentId }, ...shown.slice(place)];
  }, [photos, at, currentId, snap.load.status, deletedHere, lastAt]);
  const index = Math.max(
    0,
    pages.findIndex((page) => (page.kind === "photo" ? page.photo.photoId : page.photoId) === currentId),
  );
  const page = pages[index];
  const photo = page?.kind === "photo" ? page.photo : null;
  const total = photos.length;
  const shownNumber = photo ? at + 1 : Math.min(lastAt + 1, Math.max(total, 1));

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
    if (say) announceQueued(counterText(Math.min(target + 1, Math.max(total, 1)), Math.max(total, 1)));
  };
  useEffect(() => {
    if (scrolledTo.current === index) return;
    scrolledTo.current = index;
    list.current?.scrollToIndex({ index, animated: false });
  }, [index, pages.length]);

  // Screen reader focus on the counter once it's open.
  const counterRef = useRef<HostInstance | null>(null);
  const ready = snap.load.status === "ready" && area !== null;
  useEffect(() => {
    if (ready) return focusOn(counterRef);
    return undefined;
  }, [ready]);

  const moreButton = useRef<PressableInstance>(null);
  const menu = usePhotoMenu(
    feed && api
      ? {
          api,
          eventId,
          feed,
          viewerIsHost: isHost,
          onDeleting: (gone) => {
            setDeletedHere((ids) => new Set(ids).add(gone.photoId));
            const from = photos.findIndex((shown) => shown.photoId === gone.photoId);
            const next = photos[from + 1] ?? photos[from - 1];
            if (next) setCurrentId(next.photoId);
            else close();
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

  let body;
  if (!on || !api || !eventId || snap.load.status === "not-found" || snap.load.status === "unavailable" || snap.load.status === "off") {
    body = <StateMessage title={NOT_AVAILABLE} body={NOT_AVAILABLE_BODY} action={{ label: CLOSE, onPress: close }} />;
  } else if (snap.load.status === "error") {
    body = <StateMessage alert title={LOAD_FAILED} body={snap.load.message} action={{ label: "Try again", onPress: () => void feed?.load() }} />;
  } else if (snap.load.status === "loading" || !area) {
    body = null;
  } else {
    body = (
      <FlatList
        ref={list}
        testID="photo-pages"
        horizontal
        pagingEnabled
        data={pages}
        keyExtractor={pageKey}
        initialScrollIndex={index}
        getItemLayout={(_, i) => ({ length: area.width, offset: area.width * i, index: i })}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={({ nativeEvent }) => {
          const landed = Math.round(nativeEvent.contentOffset.x / area.width);
          const next = pages[landed];
          scrolledTo.current = landed;
          if (next) setCurrentId(next.kind === "photo" ? next.photo.photoId : next.photoId);
        }}
        renderItem={({ item, index: i }) =>
          item.kind === "photo" ? (
            <PhotoPage photo={item.photo} label={item.photo.caption?.trim() || `Photo ${i + 1} of ${total}`} width={area.width} height={area.height} onFailed={() => void feed?.refresh()} />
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
  const last = index >= pages.length - 1;
  const caption = photo?.caption?.trim() ?? "";
  return (
    <View style={[styles.fill, { backgroundColor: palette.background, paddingTop: insets.top }]}>
      <View style={[styles.topBar, { paddingLeft: space(1) + insets.left, paddingRight: space(1) + insets.right }]}>
        <IconButton icon="close" label={CLOSE} onPress={close} />
        <View
          ref={(node) => {
            counterRef.current = node;
          }}
          accessible
          accessibilityLabel={total > 0 ? counterText(shownNumber, total) : undefined}
          style={styles.counter}
        >
          {total > 0 ? (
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
              {HIDDEN_NOTICE}
            </AppText>
            <TextLink label={UNHIDE} role="button" hint="Shows the photo to members again" onPress={() => menu.run("unhide", photo)} />
          </View>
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
          <AppText variant="metaS" tone="muted">
            {addedLine(photo, now, zone)}
          </AppText>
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
          <ActionCell icon="chevronRight" label={NEXT} endLabel={LAST_PHOTO} atEnd={last} onPress={() => goTo(index + 1, true)} />
        </View>
      </View>
      {menu.sheets}
    </View>
  );
}

/**
 * One page: the photo whole on black (`contain`), the thumbnail shown scaled until the 2048 px JPEG is in, both kept by
 * the photo's id. On iPhones it sits in a zooming scroll view (pinch to 3×; swiping pages only while it isn't zoomed).
 */
const PhotoPage = memo(function PhotoPage({ photo, label, width, height, onFailed }: { photo: EventPhoto; label: string; width: number; height: number; onFailed: () => void }) {
  const palette = usePalette();
  const reducedMotion = useReducedMotion();
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === photo.fullUrl) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}. ${TILE_FAILED}`}
        onPress={() => {
          setFailed(null);
          onFailed();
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
      source={{ uri: photo.fullUrl, cacheKey: `${photo.photoId}-full` }}
      placeholder={{ uri: photo.thumbUrl, cacheKey: `${photo.photoId}-thumb` }}
      placeholderContentFit="contain"
      contentFit="contain"
      transition={reducedMotion ? null : { duration: 150, skipOnCacheHit: "all" }}
      cachePolicy="memory-disk"
      accessible
      accessibilityLabel={label}
      style={{ width, height }}
      onError={() => setFailed(photo.fullUrl)}
    />
  );
  if (Platform.OS !== "ios") return <View style={{ width, height }}>{image}</View>;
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
      <AppText variant="metaS" style={[styles.centred, { color: atEnd ? palette.disabled : palette.foreground }]}>
        {label}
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
  actions: { flexDirection: "row", marginTop: space(1) },
  cell: { flex: 1, minHeight: 64, alignItems: "center", justifyContent: "center", rowGap: space(0.5), borderRadius: radius.control },
});
