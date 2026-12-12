import { useKeepAwake } from "expo-keep-awake";
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  FlatList,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApiClient } from "~/api/useApiClient";
import { accountOf, useAuth } from "~/auth/AuthProvider";
import { eventZone, formatAud, formatDayTime, formatEventPageLastEntry, refundTermsLine } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space, TARGET_MIN } from "~/theme/tokens";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { StateMessage } from "~/ui/StateMessage";
import { useNow } from "~/ui/useNow";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { FanHeader } from "../FanHeader";
import { factColor } from "../fact-tone";
import { MenuRow } from "../MenuRow";
import { CachedNotice } from "./CachedNotice";
import { deviceTicketsCache } from "./device";
import { TicketPass } from "./TicketPass";
import { passesOf, type PassTicket, type TicketView } from "./ticket-view";
import {
  AT_THE_DOOR,
  cachedTicketNotice,
  LOAD_TICKET_FAILED,
  NO_MAIL_APP,
  oversoldBody,
  pagerLine,
  paidLine,
  refundedBody,
  SUPPORT_EMAIL,
  venueLine,
  whenLine,
} from "./ticket-words";
import type { TicketsCache } from "./tickets-cache";
import { chosenTicket } from "./tickets-store";
import { useTicket } from "./useTicket";

/** The pass's widest (docs/design/app-fan-b4.md §5.10). */
const PASS_MAX = 360;

/** Keeps the screen on while it's mounted (a ticket's QR is showing, and the screen is in view). */
function KeepAwake() {
  useKeepAwake("ticket");
  return null;
}

/**
 * A ticket (docs/design/app-fan-b4.md §6.8): the event, its passes (a pager when there's more than one), and the
 * order. The chosen ticket comes from memory (src/fan/tickets/tickets-store.ts), never route params; with none (the
 * app was restored here), it goes to the list. The saved copy shows at once and offline. The screen stays on while a
 * QR shows.
 */
export function TicketScreen({ cache = deviceTicketsCache() }: { cache?: TicketsCache }) {
  const router = useRouter();
  const api = useApiClient();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const { state: auth, recheckSession, retrySession } = useAuth();
  const account = accountOf(auth);
  const [item] = useState(() => chosenTicket(account));
  const onSignedOut = useCallback(() => void recheckSession().catch(() => undefined), [recheckSession]);
  const { state, reload } = useTicket(api, account, auth.status === "signed-out" ? null : item, cache, onSignedOut);
  const focused = useIsFocused();
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);

  const back = useCallback(() => (router.canGoBack() ? router.back() : router.replace("/tickets")), [router]);
  // With a stored session that couldn't be refreshed, Try again reads the session again first.
  const retry = auth.status === "offline" ? () => void retrySession().catch(() => undefined) : reload;

  // Nothing chosen (restored here after the app was closed), or signed out: the list (which goes on to Me).
  useEffect(() => {
    if (!item || auth.status === "signed-out") router.replace("/tickets");
  }, [item, auth.status, router]);

  const view = state.status === "ready" ? state.view : null;
  const passes = view ? passesOf(view) : [];

  let content: ReactNode;
  if (state.status === "loading") content = <TicketPlaceholder />;
  else if (state.status === "pending") {
    content = (
      <StateMessage title="Your tickets are on their way" body="We’re still confirming your payment. Try again in a moment." action={{ label: "Try again", onPress: reload }} />
    );
  } else if (state.status === "error") {
    content = state.failure.notFound ? (
      <StateMessage title="We couldn’t find this ticket" action={{ label: "Back to Tickets", onPress: back }} />
    ) : (
      <StateMessage alert title={LOAD_TICKET_FAILED} body={state.failure.message} action={{ label: "Try again", onPress: retry }} />
    );
  } else {
    content = (
      <>
        {state.cachedAt !== null && (state.refreshError || auth.status === "offline") ? (
          <CachedNotice text={cachedTicketNotice(formatDayTime(new Date(state.cachedAt).toISOString(), now), state.refreshError !== null && auth.status !== "offline")} onRetry={retry} />
        ) : null}
        <TicketBody view={state.view} passes={passes} now={now} onEventPage={(slug) => router.push({ pathname: "/events/[slug]", params: { slug } })} />
      </>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      <FanHeader onBack={back} />
      {focused && passes.length > 0 ? <KeepAwake /> : null}
      <ScrollView
        style={styles.fill}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space(4), paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}
      >
        <View style={styles.column}>{content}</View>
      </ScrollView>
    </View>
  );
}

function TicketBody({ view, passes, now, onEventPage }: { view: TicketView; passes: PassTicket[]; now: Date; onEventPage: (slug: string) => void }) {
  const zone = eventZone(view.eventTimeZone);
  let main: ReactNode;
  if (view.kind === "order" && (view.status === "oversold_refund_required" || view.refundReason === "oversold")) {
    main = <Ended title="We couldn’t reserve your tickets" body={oversoldBody(view.eventTitle)} />;
  } else if (view.kind === "order" && (view.status === "refunded" || view.refundReason === "refunded")) {
    main = <Ended title="This order has been refunded" body={refundedBody(view.eventTitle)} />;
  } else if (view.kind === "received" && view.status === "void") {
    main = <Ended title="This ticket no longer works" body="The order it came from was refunded, or it was sent on." />;
  } else if (passes.length === 0) {
    main = <Ended title="These tickets were sent on" body="They’re now in the other person’s account." />;
  } else {
    main = (
      <>
        <Passes passes={passes} holderName={view.kind === "order" ? view.buyerName : view.holderName} timeZone={zone} now={now} />
        <AppText variant="bodyS" tone="muted" style={styles.atTheDoor}>
          {AT_THE_DOOR}
        </AppText>
      </>
    );
  }
  const refundLine =
    view.kind === "order" && view.refundPolicy ? refundTermsLine(view.refundPolicy, view.refundDays, view.eventStartsAt, { timeZone: zone, now }) : null;
  return (
    <View>
      <EventBlock view={view} />
      <View style={styles.main}>{main}</View>
      <View style={styles.order}>
        {view.kind === "order" ? (
          <>
            <AppText variant="label" tone="muted">{`Order ${view.reference}`}</AppText>
            <AppText variant="metaM" tone="muted">
              {paidLine(view.totalCents, formatAud)}
            </AppText>
            {refundLine ? (
              <AppText variant="bodyS" tone="muted">
                {refundLine}
              </AppText>
            ) : null}
          </>
        ) : (
          <>
            <AppText variant="label" tone="muted">{`From ${view.fromName}`}</AppText>
            <AppText variant="metaM" tone="muted">
              {view.reference}
            </AppText>
          </>
        )}
      </View>
      {view.eventListed && view.eventSlug ? (
        <View style={styles.eventPage}>
          <MenuRow title="Event page" last onPress={() => onEventPage(view.eventSlug ?? "")} />
        </View>
      ) : null}
    </View>
  );
}

function EventBlock({ view }: { view: TicketView }) {
  const palette = usePalette();
  const [noMail, setNoMail] = useState(false);
  useAnnouncement(noMail ? NO_MAIL_APP : null);
  const mail = () => {
    setNoMail(false);
    Linking.openURL(`mailto:${SUPPORT_EMAIL}`).catch(() => setNoMail(true));
  };
  const look = useFanLook();
  const zone = eventZone(view.eventTimeZone);
  const listed = view.eventListed && Boolean(view.eventStartsAt);
  const venue = venueLine(view);
  return (
    <View style={styles.event}>
      {listed ? (
        <AppText variant="metaM" style={{ color: factColor(look, palette) }}>
          {whenLine(view)}
        </AppText>
      ) : null}
      <AppText variant="title" accessibilityRole="header" maxFontSizeMultiplier={1.6}>
        {view.eventTitle}
      </AppText>
      {listed ? (
        <>
          {venue ? (
            <AppText variant="metaM" tone="muted">
              {venue}
            </AppText>
          ) : null}
          {view.eventLastEntryAt && view.eventStartsAt ? (
            <AppText variant="metaM" tone="muted">
              {`Last entry ${formatEventPageLastEntry(view.eventLastEntryAt, view.eventStartsAt, view.eventEndsAt, zone)}`}
            </AppText>
          ) : null}
          {view.ticketNote ? (
            <AppText variant="bodyS" style={styles.note}>
              {view.ticketNote}
            </AppText>
          ) : null}
        </>
      ) : (
        <>
          {/* Selectable, so the address can be copied when there's no mail app to open it. */}
          <AppText variant="bodyS" selectable>
            {"This event is no longer listed. Contact "}
            <AppText variant="bodyS" accessibilityRole="link" style={styles.link} onPress={mail}>
              {SUPPORT_EMAIL}
            </AppText>
            {" if you have questions."}
          </AppText>
          {noMail ? (
            <AppText variant="bodyS" tone="muted" accessibilityRole="alert" accessibilityLiveRegion="polite">
              {NO_MAIL_APP}
            </AppText>
          ) : null}
        </>
      )}
    </View>
  );
}

function Ended({ title, body }: { title: string; body: string }) {
  return (
    <View style={styles.ended}>
      <AppText variant="heading" accessibilityRole="header">
        {title}
      </AppText>
      <AppText tone="muted">{body}</AppText>
    </View>
  );
}

/** The passes: one, or a pager (a swipe, or Previous and Next, which move together). */
function Passes({ passes, holderName, timeZone, now }: { passes: PassTicket[]; holderName?: string; timeZone: string; now: Date }) {
  const reducedMotion = useReducedMotion();
  // The column's width (the window less its 16 margins, at most 560) until it's measured.
  const window = useWindowDimensions();
  const [width, setWidth] = useState(() => Math.max(0, Math.min(window.width - space(4), 560)));
  const [index, setIndex] = useState(0);
  const list = useRef<FlatList<PassTicket>>(null);
  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);
  const passWidth = Math.min(width, PASS_MAX);
  const shown = Math.min(index, passes.length - 1);

  const go = (next: number) => {
    const ticket = passes[next];
    if (!ticket) return;
    setIndex(next);
    list.current?.scrollToIndex({ index: next, animated: !reducedMotion });
    // Android says the line through its live region; iOS has none, so it's said here.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(pagerLine(next, passes.length, ticket.checkedInAt !== null));
  };
  // The page in view follows the scroll as it moves (a swipe, or the buttons' scroll), not only when it settles.
  const scrolled = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (width <= 0) return;
    const at = Math.max(0, Math.min(passes.length - 1, Math.round(event.nativeEvent.contentOffset.x / width)));
    setIndex((current) => (current === at ? current : at));
  };

  const pass = (ticket: PassTicket) => <TicketPass ticket={ticket} holderName={holderName} timeZone={timeZone} now={now} width={passWidth} />;
  const current = passes[shown];
  return (
    <View onLayout={onLayout}>
      {passes.length > 1 && current ? (
        <View style={styles.pager}>
          <PagerButton icon="chevronLeft" label="Previous ticket" disabled={shown === 0} onPress={() => go(shown - 1)} />
          <AppText variant="label" style={styles.pagerLine} accessibilityLiveRegion={Platform.OS === "android" ? "polite" : undefined}>
            {pagerLine(shown, passes.length, current.checkedInAt !== null)}
          </AppText>
          <PagerButton icon="chevronRight" label="Next ticket" disabled={shown === passes.length - 1} onPress={() => go(shown + 1)} />
        </View>
      ) : null}
      {width === 0 ? null : passes.length === 1 && current ? (
        pass(current)
      ) : (
        <FlatList
          ref={list}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          data={passes}
          keyExtractor={(_, at) => `pass:${at}`}
          getItemLayout={(_, at) => ({ length: width, offset: width * at, index: at })}
          onScroll={scrolled}
          scrollEventThrottle={16}
          extraData={shown}
          renderItem={({ item: ticket, index: at }) => (
            // Only the pass in view is there for a screen reader: the pager is the way between them.
            <View
              style={{ width }}
              accessibilityElementsHidden={at !== shown}
              importantForAccessibility={at !== shown ? "no-hide-descendants" : "auto"}
              testID={`pass-page-${at}`}
            >
              {pass(ticket)}
            </View>
          )}
        />
      )}
    </View>
  );
}

function PagerButton({ icon, label, disabled, onPress }: { icon: "chevronLeft" | "chevronRight"; label: string; disabled: boolean; onPress: () => void }) {
  const palette = usePalette();
  // Still focusable at the ends (said as dimmed), its glyph in `disabled`, so the pager's shape stays the same.
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      onPress={disabled ? undefined : onPress}
      style={({ pressed }) => [styles.pagerButton, pressed && !disabled && { backgroundColor: palette.hover }]}
    >
      <Icon name={icon} color={disabled ? palette.disabled : palette.foreground} />
    </Pressable>
  );
}

function TicketPlaceholder() {
  const palette = usePalette();
  const bar = (height: number, width: `${number}%`) => <View style={{ height, width, borderRadius: radius.control, backgroundColor: palette.surface }} />;
  return (
    <View accessible accessibilityLabel="Loading your ticket" accessibilityState={{ busy: true }} style={styles.placeholder}>
      <View style={[styles.placeholderPass, { backgroundColor: palette.surface }]} />
      {bar(20, "70%")}
      {bar(14, "50%")}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingTop: space(1) },
  column: { width: "100%", maxWidth: 560, alignSelf: "center" },
  event: { rowGap: space(0.5) },
  note: { marginTop: space(1) },
  link: { textDecorationLine: "underline" },
  main: { marginTop: space(3), rowGap: space(2) },
  atTheDoor: { textAlign: "center" },
  order: { marginTop: space(4), rowGap: 2 },
  eventPage: { marginTop: space(3) },
  ended: { rowGap: space(1) },
  pager: { minHeight: 48, flexDirection: "row", alignItems: "center", marginBottom: space(2) },
  pagerLine: { flex: 1, textAlign: "center", fontVariant: ["tabular-nums"] },
  pagerButton: { width: TARGET_MIN, height: TARGET_MIN, alignItems: "center", justifyContent: "center", borderRadius: radius.control },
  placeholder: { rowGap: space(1.5) },
  placeholderPass: { width: "100%", maxWidth: PASS_MAX, aspectRatio: 1, alignSelf: "center", borderRadius: radius.card },
});
