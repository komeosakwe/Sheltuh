import { useKeepAwake } from "expo-keep-awake";
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Linking,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type PressableInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApiClient } from "~/api/useApiClient";
import { accountOf, useAuth } from "~/auth/AuthProvider";
import { eventZone, formatAudExact, formatDayTime, formatEventPageLastEntry, refundTermsLine, ticketNameWithGroup } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { PaletteScope, usePalette } from "~/theme/palette";
import { figma, radius, raisedPage, space, type } from "~/theme/tokens";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { displayFits } from "~/ui/display-fit";
import { Icon, type IconName } from "~/ui/Icon";
import { ResultScreen } from "~/ui/ResultScreen";
import { StateMessage } from "~/ui/StateMessage";
import { useNow } from "~/ui/useNow";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { EventImage } from "../EventImage";
import { eventShareContent, openShareSheet, SHARE_FAILED_MESSAGE } from "../share";
import { openSitePage, siteUrl } from "~/ui/legal";
import { useEvent } from "../useEvent";
import { IconButton } from "~/ui/IconButton";
import { Sheet } from "~/ui/Sheet";
import { KEYBOARD_BEHAVIOR, KEYBOARD_DISMISS_MODE, topBarTop } from "~/ui/Screen";
import { factColor } from "../fact-tone";
import { FanHeader } from "../FanHeader";
import { useLargeText } from "../large-text";
import { peopleStore } from "../people/people-store";
import { CommunityCard, useChatEntry } from "../chat/CommunityCard";
import { CachedNotice } from "./CachedNotice";
import { deviceTicketsCache } from "./device";
import { SendTicketForm, WaitingToAccept } from "./SendTicket";
import { liveTicket, nameFromEmail, sentBody, SENDING_CLOSED } from "./send-words";
import { TicketPass } from "./TicketPass";
import { passesOf, type PassTicket, type TicketView } from "./ticket-view";
import {
  cachedTicketNotice,
  cardWhenLine,
  LOAD_TICKET_FAILED,
  NO_MAIL_APP,
  orderWhenLine,
  oversoldBody,
  pagerLine,
  refundedBody,
  SUPPORT_EMAIL,
  venueLine,
  whenLine,
} from "./ticket-words";
import type { TicketsCache } from "./tickets-cache";
import { chosenTicket } from "./tickets-store";
import { useTicket } from "./useTicket";

/** App v8 F3's ticket card, 296 wide. */
const PASS_MAX = 296;
/** How much of each neighbour shows past the front card (F3: 24), and the deck's least margin outside that (20). */
const PEEK = 24;
const DECK_MARGIN = 20;
/** F3's cards behind: 272 of 296. */
const NEIGHBOUR_SCALE = 0.92;
/** How far a swipe goes before it moves to the next pass. */
const SWIPE_DISTANCE = 64;

/** F3's name. */
const PAGE_NAME = "Your tickets";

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
  const { state, reload, show } = useTicket(api, account, auth.status === "signed-out" ? null : item, cache, onSignedOut);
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
  const [index, setIndex] = useState(0);
  const shown = Math.min(index, Math.max(0, passes.length - 1));
  // What the order says now of the pass in view: whether it may be sent, or who it's on offer to.
  const order = state.status === "ready" ? state.order : null;
  const live = liveTicket(order, passes[shown]?.ticketCode);
  const [menu, setMenu] = useState(false);
  // H2 and H3 are their own screens over the ticket, opened from the menu; Back returns to the menu.
  const [detail, setDetail] = useState<DetailPage | null>(null);
  // Who a ticket was just sent to (H12), until "Back to my tickets".
  const [sentTo, setSentTo] = useState<string | null>(null);
  const backFromDetail = () => {
    if (sentTo !== null) {
      setSentTo(null);
      setDetail(null);
      return;
    }
    // H11 opens from Ticket information; H2 and H3 from the menu.
    if (detail === "send") {
      setDetail("tickets");
      return;
    }
    setDetail(null);
    setMenu(true);
  };
  const reducedMotion = useReducedMotion();
  const more = useRef<PressableInstance>(null);
  const [shareFailed, setShareFailed] = useState(false);
  // The poster: the event's photo, read like the event page reads it (the order itself carries none).
  const event = useEvent(api, view?.eventListed && view.eventSlug ? view.eventSlug : "").state;
  // The event's chat, when this account has a way in (docs/design/event-chat.md §5.1).
  const chat = useChatEntry(api, event.status === "ready" ? event.event : null, focused);
  const poster = (aspect: number) =>
    event.status === "ready" ? <EventImage event={event.event} uri={api?.assetUrl(event.event.imageUrl)} aspect={aspect} radius={0} /> : null;
  // The scroll view's height: the card fits it (its top padding and the body's top margin aside), QR in view.
  const [viewport, setViewport] = useState(0);
  const { width, fontScale } = useWindowDimensions();
  const centred = displayFits(PAGE_NAME, {
    fontSize: type.fDisplay.fontSize,
    scale: Math.min(fontScale, 1.4),
    room: width - insets.left - insets.right - space(4) - 2 * (40 + space(1)),
  });

  // Share shares the event's page, never the ticket: its QR is the way in.
  const share =
    event.status === "ready"
      ? () => {
          setShareFailed(false);
          openShareSheet(eventShareContent(event.event, siteUrl(""))).catch(() => setShareFailed(true));
        }
      : null;

  let content: ReactNode;
  if (state.status === "loading") content = <TicketPlaceholder />;
  else if (state.status === "pending") {
    content = (
      <StateMessage
        title="Your tickets are on their way"
        body="We’re still confirming your payment. Try again in a moment."
        action={{ label: "Try again", onPress: reload }}
      />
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
          <CachedNotice
            text={cachedTicketNotice(formatDayTime(new Date(state.cachedAt).toISOString(), now), state.refreshError !== null && auth.status !== "offline")}
            onRetry={retry}
          />
        ) : null}
        <TicketBody
          view={state.view}
          passes={passes}
          now={now}
          shown={shown}
          onShown={setIndex}
          poster={poster}
          room={viewport ? viewport - space(3) : undefined}
          community={
            chat && event.status === "ready" ? (
              <CommunityCard
                chat={chat}
                zone={eventZone(event.event.timeZone)}
                onOpenChat={() => router.push({ pathname: "/chat/[eventId]", params: { eventId: event.event.id, slug: event.event.slug } })}
                onOpenPhotos={() => router.push({ pathname: "/album/[eventId]", params: { eventId: event.event.id, slug: event.event.slug } })}
              />
            ) : null
          }
          waiting={
            api && item?.kind === "order" && live?.transfer ? (
              <WaitingToAccept key={live.transfer.transferId} api={api} orderId={item.orderId} offer={live.transfer} onCancelled={show} onUnsure={reload} />
            ) : null
          }
        />
      </>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      {/* App v8 F3's header: "Your tickets" in Bootzy, centred, and More (H1). */}
      <View
        style={[
          styles.header,
          {
            paddingTop: topBarTop(insets.top) + 2,
            paddingLeft: space(2) + insets.left,
            paddingRight: space(2) + insets.right,
          },
        ]}
      >
        {/* At large text on a narrow phone the name takes the empty left side, and stays on one line. */}
        {centred ? <View testID="tickets-balance" style={styles.balance} /> : null}
        <AppText variant="fDisplay" accessibilityRole="header" maxFontSizeMultiplier={1.4} style={[styles.flex, styles.centred]}>
          {PAGE_NAME}
        </AppText>
        {view ? <IconButton ref={more} glass={40} icon="more" label="More" onPress={() => setMenu(true)} /> : <View style={styles.balance} />}
      </View>
      {focused && passes.length > 0 ? <KeepAwake /> : null}
      <ScrollView
        style={styles.fill}
        onLayout={(e) => setViewport(e.nativeEvent.layout.height)}
        contentContainerStyle={[
          styles.content,
          {
            paddingBottom: insets.bottom + space(4),
            paddingLeft: space(2) + insets.left,
            paddingRight: space(2) + insets.right,
          },
        ]}
      >
        <View style={styles.column}>{content}</View>
      </ScrollView>
      {shareFailed ? (
        <AppText variant="fBodyS" tone="danger" accessibilityRole="alert" style={styles.centred}>
          {SHARE_FAILED_MESSAGE}
        </AppText>
      ) : null}
      {/* F3's line over the bottom row, when there's another ticket to swipe to: the hint, and which one is in view. */}
      {passes.length > 1 && passes[shown] ? (
        <View style={styles.hint}>
          <AppText variant="fMono" tone="muted" style={styles.hintWords}>
            Swipe for your next ticket
          </AppText>
          <AppText
            variant="fMono"
            tone="muted"
            style={styles.whole}
            accessibilityLabel={pagerLine(shown, passes.length, passes[shown].checkedInAt !== null)}
            accessibilityLiveRegion={Platform.OS === "android" ? "polite" : undefined}
          >
            {`${shown + 1} of ${passes.length}`}
          </AppText>
        </View>
      ) : null}
      {/* App v8 F3's bottom row: Share (the event's page) and Close, 48 squares 24 apart. No Add to wallet: the app
          can't sign a pass. Previous and Next ticket are screen reader actions on the card (WCAG 2.5.1). */}
      <View style={[styles.actions, { paddingBottom: Math.max(insets.bottom, space(2)) }]}>
        {share && event.status === "ready" ? <SquareButton icon="share" label={`Share ${event.event.title}`} onPress={share} /> : null}
        <SquareButton icon="close" label="Close" onPress={back} />
      </View>
      {view ? (
        <Sheet menu visible={menu} title={view.eventTitle} onClose={() => setMenu(false)} returnFocusTo={more}>
          <TicketMenu
            view={view}
            hasTickets={passes.length > 0}
            onOpen={(page) => {
              setMenu(false);
              setDetail(page);
            }}
            onHost={
              event.status === "ready" && event.event.organiserId
                ? () => {
                    setMenu(false);
                    router.push({ pathname: "/organisers/[organiserId]", params: { organiserId: event.event.organiserId ?? "" } });
                  }
                : null
            }
            onReport={
              // Also once the event's off the site: that's one worth reporting (the page offers an email then).
              view.eventSlug
                ? () => {
                    peopleStore.reportOn({
                      event: { ...(event.status === "ready" ? { eventId: event.event.id } : {}), slug: view.eventSlug ?? "", title: view.eventTitle },
                    });
                    setMenu(false);
                    router.push("/people/report");
                  }
                : null
            }
          />
        </Sheet>
      ) : null}
      {view ? (
        <Modal visible={detail !== null} animationType={reducedMotion ? "none" : "slide"} onRequestClose={backFromDetail}>
          {sentTo !== null ? (
            <ResultScreen title={`Ticket sent to ${sentTo}`} body={sentBody(sentTo)} action={{ label: "Back to my tickets", onPress: backFromDetail }} />
          ) : (
            <DetailScreen
              page={detail ?? "order"}
              view={view}
              passes={passes}
              now={now}
              cover={event.status === "ready" ? <EventImage event={event.event} uri={api?.assetUrl(event.event.imageUrl)} size={56} radius={radius.control} /> : null}
              subtitle={[view.eventTitle, `ticket ${shown + 1} of ${passes.length}`, passes[shown]?.ticketTypeName].filter(Boolean).join(" · ")}
              onEventPage={
                view.eventListed && view.eventSlug
                  ? () => {
                      setDetail(null);
                      router.push({ pathname: "/events/[slug]", params: { slug: view.eventSlug ?? "" } });
                    }
                  : null
              }
              sendable={(ticketCode) => order?.transfers?.canSend === true && liveTicket(order, ticketCode)?.canSend === true}
              sendingClosed={order?.transfers?.reason === "closed"}
              onSend={(at) => {
                setIndex(at);
                setDetail("send");
              }}
              send={
                api && item?.kind === "order" && live && !live.transfer ? (
                  <SendTicketForm
                    api={api}
                    orderId={item.orderId}
                    ticketNumber={live.ticketNumber ?? shown + 1}
                    senderName={(view.kind === "order" && view.buyerName) || nameFromEmail(auth.status === "signed-in" ? (auth.email ?? "") : "")}
                    onSent={(next, name) => {
                      show(next);
                      setSentTo(name.split(" ")[0] || name);
                    }}
                    onUnsure={reload}
                  />
                ) : live?.transfer ? (
                  // It had gone after all (an unsure answer, read again).
                  <AppText variant="fBodyM">{`Waiting for ${live.transfer.toName ?? "them"} to accept.`}</AppText>
                ) : (
                  // Accepted, or gone from the order, while the page was open.
                  <AppText variant="fBodyM">This ticket isn’t yours to send any more.</AppText>
                )
              }
              onBack={backFromDetail}
            />
          )}
        </Modal>
      ) : null}
    </View>
  );
}

function TicketBody({
  view,
  passes,
  now,
  shown,
  onShown,
  poster,
  room,
  waiting,
  community,
}: {
  view: TicketView;
  passes: PassTicket[];
  now: Date;
  shown: number;
  onShown: (index: number) => void;
  poster: (aspect: number) => ReactNode;
  room: number | undefined;
  /** Under the ticket in view while someone has yet to accept it: "Waiting", and Cancel the send. */
  waiting: ReactNode;
  /** The event's chat (src/fan/chat/CommunityCard.tsx), under the ticket, when this account has a way in. */
  community?: ReactNode;
}) {
  const zone = eventZone(view.eventTimeZone);
  let ended: ReactNode = null;
  if (view.kind === "order" && (view.status === "oversold_refund_required" || view.refundReason === "oversold")) {
    ended = <Ended title="We couldn’t reserve your tickets" body={oversoldBody(view.eventTitle)} />;
  } else if (view.kind === "order" && (view.status === "refunded" || view.refundReason === "refunded")) {
    ended = <Ended title="This order has been refunded" body={refundedBody(view.eventTitle)} />;
  } else if (view.kind === "received" && view.status === "void") {
    ended = <Ended title="This ticket no longer works" body="The order it came from was refunded, or it was sent on." />;
  } else if (passes.length === 0) {
    ended = <Ended title="These tickets were sent on" body="They’re now in the other person’s account." />;
  }
  if (ended) {
    return (
      <View>
        <EventBlock view={view} />
        <View style={styles.main}>{ended}</View>
      </View>
    );
  }
  const listed = view.eventListed && Boolean(view.eventStartsAt);
  const venue = venueLine(view);
  const lines = listed ? [cardWhenLine(view), venue].filter((line): line is string => Boolean(line)) : [];
  return (
    <View style={styles.main}>
      {listed ? null : <EventBlock view={view} />}
      <Passes
        passes={passes}
        holderName={view.kind === "order" ? view.buyerName : view.holderName}
        timeZone={zone}
        now={now}
        shown={shown}
        onShown={onShown}
        card={{ title: view.eventTitle, lines, poster, room }}
      />
      {waiting}
      {view.eventLastEntryAt && view.eventStartsAt ? (
        <AppText variant="fMono" tone="muted" style={styles.centred}>
          {`Last entry ${formatEventPageLastEntry(view.eventLastEntryAt, view.eventStartsAt, view.eventEndsAt, zone)}`}
        </AppText>
      ) : null}
      {view.ticketNote ? (
        <AppText variant="bodyS" style={styles.centred}>
          {view.ticketNote}
        </AppText>
      ) : null}
      {community ? <View style={styles.community}>{community}</View> : null}
    </View>
  );
}

/**
 * App v8's ticket menu (H1), its six rows. What the API can't do yet goes where it's dealt with today: Contact the
 * host opens the host's page, Refunds the website's refund policy, and Cancel order an email to Sheltüh. Report
 * this event is its own page (H9). A ticket someone sent has no order to refund or cancel.
 */
function TicketMenu({ view, hasTickets, onOpen, onHost, onReport }: { view: TicketView; hasTickets: boolean; onOpen: (page: DetailPage) => void; onHost: (() => void) | null; onReport: (() => void) | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  useAnnouncement(failed);
  const open = (href: string) => () => {
    setFailed(null);
    Linking.openURL(href).catch(() => setFailed(`${NO_MAIL_APP} ${SUPPORT_EMAIL}`));
  };
  const own = view.kind === "order" && view.status === "paid";
  return (
    <View style={styles.menuRows}>
      <MenuOption title="Order details" icon="receipt" onPress={() => onOpen("order")} />
      {hasTickets ? <MenuOption title="Ticket information" icon="ticket" onPress={() => onOpen("tickets")} /> : null}
      {onHost ? <MenuOption title="Contact the host" icon="mail" hint="Opens their page" onPress={onHost} /> : null}
      {own ? <MenuOption title="Refunds" icon="refund" hint="Opens our refund policy" onPress={() => openSitePage(siteUrl("/refunds"))} /> : null}
      {own ? (
        <MenuOption
          title="Cancel order"
          icon="cancel"
          hint="Writes an email to Sheltüh"
          onPress={open(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Cancel order ${view.reference}`)}`)}
        />
      ) : null}
      {onReport ? <MenuOption title="Report this event" icon="flag" danger onPress={onReport} /> : null}
      {failed ? (
        <AppText variant="fBodyS" tone="danger" accessibilityRole="alert" selectable>
          {failed}
        </AppText>
      ) : null}
    </View>
  );
}

/** App v8's `App / Option` as H1's rows: 57 tall, a 24 icon, the title, a line; no chevron. */
function MenuOption({ title, icon, danger = false, hint, onPress }: { title: string; icon: IconName; danger?: boolean; hint?: string; onPress: () => void }) {
  const palette = usePalette();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={hint} onPress={onPress} style={({ pressed }) => [styles.menuOption, pressed && { backgroundColor: palette.hover }]}>
      <Icon name={icon} color={palette.foreground} />
      <AppText variant="fBodyM" tone={danger ? "danger" : undefined} style={styles.flex}>
        {title}
      </AppText>
    </Pressable>
  );
}

type DetailPage = "order" | "tickets" | "send";

/**
 * App v8's Order details (H2) and Ticket information (H3) as their own screen on the raised surface: Back on the
 * left, the title centred, and under it the order's reference and state.
 */
function DetailScreen({
  page,
  view,
  passes,
  now,
  cover,
  subtitle,
  onEventPage,
  sendable,
  sendingClosed,
  onSend,
  send,
  onBack,
}: {
  page: DetailPage;
  view: TicketView;
  passes: PassTicket[];
  now: Date;
  cover: ReactNode;
  /** Send a ticket's line under its title: the event, and which ticket. */
  subtitle: string;
  /** The order's event card opens its page; null once it isn't listed. */
  onEventPage: (() => void) | null;
  /** Whether H3 offers "Send it to a friend" on a ticket, by its code. */
  sendable: (ticketCode: string) => boolean;
  /** Too near the start to send any. */
  sendingClosed: boolean;
  onSend: (at: number) => void;
  /** Send a ticket's content. */
  send: ReactNode;
  onBack: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <PaletteScope palette={raisedPage}>
    <View testID="ticket-detail" style={styles.detailScreen}>
      <FanHeader
        onBack={onBack}
        title={page === "order" ? "Order details" : page === "send" ? "Send a ticket" : "Ticket information"}
        subtitle={page === "send" ? subtitle : page === "order" ? `${view.reference} · ${orderState(view)}` : `${view.eventTitle} · ${passes.length} ${passes.length === 1 ? "ticket" : "tickets"}`}
        subtitleGap={page === "send" ? space(1) : 0}
      />
      <KeyboardAvoidingView style={styles.fill} behavior={KEYBOARD_BEHAVIOR}>
        <ScrollView
          style={styles.fill}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={KEYBOARD_DISMISS_MODE}
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={{
            paddingTop: space(2),
            paddingBottom: insets.bottom + space(4),
            paddingLeft: space(2) + insets.left,
            paddingRight: space(2) + insets.right,
          }}
        >
          {page === "send" ? send : page === "order" ? <OrderDetails view={view} now={now} cover={cover} onEventPage={onEventPage} /> : <TicketInformation view={view} passes={passes} sendable={sendable} sendingClosed={sendingClosed} onSend={onSend} />}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
    </PaletteScope>
  );
}

/** A label and its value on one line (App v8 H2/H3): the value in mono, read as one. */
function DetailRow({
  label,
  value,
  strong = false,
  last = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
  last?: boolean;
}) {
  const palette = usePalette();
  return (
    <View
      style={[
        styles.detail,
        !last && {
          borderBottomWidth: 1,
          borderBottomColor: palette.surfaceBorder,
        },
      ]}
      accessible
      accessibilityLabel={`${label}, ${value}`}
    >
      <AppText variant={strong ? "fBodySStrong" : "fBodyS"} tone={strong ? undefined : "muted"} style={styles.flex}>
        {label}
      </AppText>
      <AppText variant="fMono" selectable>
        {value}
      </AppText>
    </View>
  );
}

/** The order's state under H2/H3's title ("Confirmed", as App v8 draws a paid order). */
function orderState(view: TicketView): string {
  if (view.kind === "received") return view.status === "void" ? "Cancelled" : "Received";
  switch (view.status) {
    case "paid":
      return "Confirmed";
    case "refunded":
    case "oversold_refund_required":
      return "Refunded";
    case "failed":
      return "Not paid";
  }
}

/**
 * App v8's Order details (H2), line for line where the order carries the data: the event card, then the order's
 * tickets, booking fee and total, and its refund terms. H2's Ordered, Paid with, GST line and "Email me a receipt"
 * have no data or API yet (the order has no date, card or tax figures, and there's no way to resend a receipt).
 */
function OrderDetails({ view, now, cover, onEventPage }: { view: TicketView; now: Date; cover: ReactNode; onEventPage: (() => void) | null }) {
  const zone = eventZone(view.eventTimeZone);
  const venue = view.eventListed ? venueLine(view) : null;
  const card = (
    <Pressable
      style={styles.orderEvent}
      accessible
      accessibilityRole={onEventPage ? "link" : undefined}
      accessibilityLabel={[view.eventTitle, orderWhenLine(view), venue].filter(Boolean).join(", ")}
      accessibilityHint={onEventPage ? "Opens the event’s page" : undefined}
      disabled={!onEventPage}
      onPress={onEventPage ?? undefined}
    >
      {cover ? <View style={styles.orderCover}>{cover}</View> : null}
      <View style={styles.flex}>
        <AppText variant="fBodyMStrong" numberOfLines={2}>
          {view.eventTitle}
        </AppText>
        <AppText variant="fMonoRegular" tone="muted">
          {orderWhenLine(view)}
        </AppText>
        {venue ? (
          <AppText variant="fMonoRegular" tone="muted" numberOfLines={1}>
            {venue}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
  if (view.kind === "received") {
    return (
      <View style={styles.orderPage}>
        {card}
        <View>
          <DetailRow label="From" value={view.fromName} last />
        </View>
      </View>
    );
  }
  const refundLine = view.refundPolicy
    ? refundTermsLine(view.refundPolicy, view.refundDays, view.eventStartsAt, {
        timeZone: zone,
        now,
      })
    : null;
  const count = view.tickets.length;
  const kinds = [...new Set(view.tickets.map((ticket) => ticket.ticketTypeName))];
  const what = count > 0 ? `${count} × ${kinds.length === 1 ? kinds[0] : "tickets"}` : "Tickets";
  return (
    <View style={styles.orderPage}>
      {card}
      <View>
        <AppText variant="fLabel" tone="muted" style={styles.orderLabel}>
          Order
        </AppText>
        {view.subtotalCents !== undefined ? <DetailRow label={what} value={formatAudExact(view.subtotalCents)} /> : null}
        {view.buyerFeeCents !== undefined ? <DetailRow label="Booking fee" value={formatAudExact(view.buyerFeeCents)} /> : null}
        <DetailRow label="Total" value={view.totalCents === 0 ? "Free" : formatAudExact(view.totalCents)} strong last />
      </View>
      {refundLine ? (
        <AppText variant="fMonoRegular" tone="muted">
          {refundLine}
        </AppText>
      ) : null}
    </View>
  );
}

/** App v8's Ticket information (H3): each ticket's status, or "Send it to a friend", the name on it, its type and its backup code. */
function TicketInformation({
  view,
  passes,
  sendable,
  sendingClosed,
  onSend,
}: {
  view: TicketView;
  passes: PassTicket[];
  sendable: (ticketCode: string) => boolean;
  sendingClosed: boolean;
  onSend: (at: number) => void;
}) {
  const large = useLargeText();
  const holder = view.kind === "order" ? view.buyerName : view.holderName;
  return (
    <View style={styles.menu}>
      {passes.map((pass, at) => (
        <View key={pass.ticketCode} style={styles.ticketInfo}>
          <View testID="ticket-top" style={[styles.ticketTop, large && styles.ticketTopStacked]}>
            <AppText variant="fMonoRegular" tone="muted" style={large ? undefined : styles.flex}>
              {`Ticket ${at + 1} of ${passes.length}`}
            </AppText>
            {sendable(pass.ticketCode) ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Send ticket ${at + 1} to a friend`} hitSlop={SEND_SLOP} onPress={() => onSend(at)}>
                <AppText variant="fMono" style={styles.underline}>
                  Send it to a friend
                </AppText>
              </Pressable>
            ) : (
              <AppText variant="fMono">{pass.checkedInAt !== null ? "Checked in" : pass.offerTo !== undefined ? "Waiting" : "Ready"}</AppText>
            )}
          </View>
          <View>
            {holder ? <DetailRow label="Name on ticket" value={holder} /> : null}
            <DetailRow label="Type" value={ticketNameWithGroup(pass.ticketTypeName, pass.group)} />
            <DetailRow label="Backup code" value={pass.ticketCode} />
          </View>
        </View>
      ))}
      {sendingClosed ? (
        <AppText variant="fBodyS" tone="muted">
          {SENDING_CLOSED}
        </AppText>
      ) : null}
      {view.ticketNote ? (
        <AppText variant="fBodyS" tone="muted">
          {view.ticketNote}
        </AppText>
      ) : null}
    </View>
  );
}

/** "Send it to a friend" is one 16 line: its touch area grown to 48. */
const SEND_SLOP = { top: 16, bottom: 16, left: 16, right: 16 };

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

/**
 * The passes, as App v8 F3 stacks them: the one in view in front, the ones before and after behind it (smaller,
 * dimmed, 24 of each showing either side). A swipe across the front card moves to the next or the previous; a screen
 * reader steps with the card's actions instead.
 */
function Passes({
  passes,
  holderName,
  timeZone,
  now,
  shown,
  onShown,
  card,
}: {
  passes: PassTicket[];
  holderName?: string;
  timeZone: string;
  now: Date;
  shown: number;
  onShown: (index: number) => void;
  card: {
    title: string;
    lines: string[];
    poster: (aspect: number) => ReactNode;
    room?: number;
  };
}) {
  const reducedMotion = useReducedMotion();
  // The deck spans the window (out past the column's 16 margins), so the cards either side show, as F3 draws.
  const window = useWindowDimensions();
  const [width, setWidth] = useState(() => window.width);
  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);
  const passWidth = Math.min(PASS_MAX, Math.max(0, width - 2 * (PEEK + DECK_MARGIN)));
  // F3: a neighbour is the card at 0.92, its outer edge 24 past the front card's.
  const aside = passWidth / 2 + PEEK - (passWidth * NEIGHBOUR_SCALE) / 2;
  const [drag] = useState(() => new Animated.Value(0));

  /** To another pass: announced on iOS (Android says the header's live region). */
  const go = useCallback(
    (next: number) => {
      const ticket = passes[next];
      if (!ticket) return;
      onShown(next);
      if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(pagerLine(next, passes.length, ticket.checkedInAt !== null));
    },
    [passes, onShown],
  );
  const count = passes.length;
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => count > 1 && Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderTerminationRequest: () => false,
        onPanResponderMove: (_, g) => drag.setValue(g.dx),
        onPanResponderRelease: (_, g) => {
          const far = Math.abs(g.dx) > SWIPE_DISTANCE || Math.abs(g.vx) > 0.5;
          const to = far && g.dx < 0 && shown < count - 1 ? shown + 1 : far && g.dx > 0 && shown > 0 ? shown - 1 : shown;
          if (to === shown || reducedMotion) {
            if (to !== shown) go(to);
            if (reducedMotion) drag.setValue(0);
            else Animated.spring(drag, { toValue: 0, useNativeDriver: false, bounciness: 0 }).start();
            return;
          }
          Animated.timing(drag, { toValue: to > shown ? -passWidth : passWidth, duration: 160, easing: Easing.out(Easing.quad), useNativeDriver: false }).start(() => {
            go(to);
            drag.setValue(0);
          });
        },
        onPanResponderTerminate: () => drag.setValue(0),
      }),
    [drag, count, shown, passWidth, reducedMotion, go],
  );

  const pass = (ticket: PassTicket, at: number) => (
    <TicketPass
      ticket={ticket}
      holderName={[holderName, passes.length > 1 ? `${at + 1} of ${passes.length}` : null].filter(Boolean).join(" · ") || undefined}
      timeZone={timeZone}
      now={now}
      width={passWidth}
      card={{
        ...card,
        steps: passes.length > 1 ? { previous: at > 0 ? () => go(at - 1) : undefined, next: at < passes.length - 1 ? () => go(at + 1) : undefined } : undefined,
      }}
    />
  );
  // Only the pass in front is there for a screen reader (its card's actions step between them).
  const behind = (at: number, side: -1 | 1) => {
    const ticket = passes[at];
    if (!ticket) return null;
    return (
      <View
        key={`pass:${at}`}
        pointerEvents="none"
        style={styles.behind}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        testID={`pass-page-${at}`}
      >
        <View style={[styles.aside, { transform: [{ translateX: side * aside }, { scale: NEIGHBOUR_SCALE }] }]}>{pass(ticket, at)}</View>
      </View>
    );
  };
  const current = passes[shown];
  if (!current) return null;
  return (
    <View onLayout={onLayout} style={styles.bleed}>
      {width === 0 ? null : (
        <View style={styles.deck} {...swipe.panHandlers}>
          {behind(shown - 1, -1)}
          {behind(shown + 1, 1)}
          <Animated.View
            style={{ transform: [{ translateX: drag }] }}
            accessibilityElementsHidden={false}
            importantForAccessibility="auto"
            testID={`pass-page-${shown}`}
          >
            {pass(current, shown)}
          </Animated.View>
        </View>
      )}
    </View>
  );
}

/** F3's bottom row: a 48 square with its glyph (Share, Close). */
function SquareButton({ icon, label, onPress }: { icon: "share" | "close"; label: string; onPress: () => void }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.squareButton, pressed && { backgroundColor: palette.hover }]}
    >
      <Icon name={icon} color={palette.foreground} />
    </Pressable>
  );
}

function TicketPlaceholder() {
  const palette = usePalette();
  const bar = (height: number, width: `${number}%`) => (
    <View
      style={{
        height,
        width,
        borderRadius: radius.control,
        backgroundColor: palette.surface,
      }}
    />
  );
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
  flex: { flex: 1 },
  // F3: 43 tall from 50, 8 to the deck.
  header: { flexDirection: "row", alignItems: "center", columnGap: space(1), paddingBottom: space(1) },
  balance: { width: 40, height: 40 },
  content: { paddingTop: space(1) },
  column: { width: "100%", maxWidth: 560, alignSelf: "center" },
  event: { rowGap: space(0.5) },
  note: { marginTop: space(1) },
  link: { textDecorationLine: "underline" },
  main: { marginTop: space(2), rowGap: space(2) },
  // docs/design/event-chat.md §5.1: 32 above.
  community: { marginTop: space(2) },
  centred: { textAlign: "center" },
  menu: { rowGap: space(2) },
  // H1: 57 rows, 8 apart, the first 20 under the sheet's top.
  menuRows: { rowGap: space(1), paddingBottom: space(1) },
  menuOption: { minHeight: 57, flexDirection: "row", alignItems: "center", columnGap: space(2), borderBottomWidth: 1, borderBottomColor: figma.line },
  detailScreen: { flex: 1, backgroundColor: figma.raised },
  orderPage: { rowGap: space(3) },
  orderEvent: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(2),
    padding: space(2),
    borderRadius: radius.control,
    backgroundColor: "#1a1a1a",
  },
  orderCover: { width: 56, height: 56, borderRadius: radius.control, overflow: "hidden" },
  orderLabel: { marginBottom: space(0.5) },
  detail: {
    minHeight: 51,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(2),
    paddingVertical: space(1),
  },
  ticketInfo: {
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: figma.line,
    padding: space(2),
    rowGap: space(2),
  },
  ticketTop: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  underline: { textDecorationLine: "underline" },
  order: { rowGap: 2 },
  ended: { rowGap: space(1) },
  // App v8 F3's actions: 48 glass squares, 24 apart, centred.
  actions: {
    flexDirection: "row",
    justifyContent: "center",
    columnGap: space(3),
    paddingTop: space(2),
  },
  // F3: the hint at the left, "1 of 3" at the right, over the buttons.
  // At large text: "Send it to a friend" under which ticket it is.
  ticketTopStacked: { flexDirection: "column", alignItems: "flex-start", rowGap: space(1) },
  hint: { flexDirection: "row", justifyContent: "space-between", columnGap: space(2), paddingHorizontal: space(2) },
  // The hint wraps, never "1 of 2".
  hintWords: { flexShrink: 1 },
  whole: { flexShrink: 0 },
  bleed: { marginHorizontal: -space(2) },
  deck: { alignItems: "center" },
  behind: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center" },
  // F3's neighbours: smaller and dimmed behind the card in view.
  aside: { opacity: 0.45 },
  squareButton: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: figma.glassStroke,
    backgroundColor: figma.glass,
  },
  placeholder: { rowGap: space(1.5) },
  placeholderPass: {
    width: "100%",
    maxWidth: PASS_MAX,
    aspectRatio: 0.6,
    alignSelf: "center",
    borderRadius: 16,
  },
});
