import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AppState, Platform, RefreshControl, ScrollView, StyleSheet, View, type HostInstance, type PressableInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { recordOutbound } from "~/api/events";
import { useApiClient } from "~/api/useApiClient";
import { useNow } from "~/ui/useNow";
import { viewBeacons } from "~/fan/beacons";
import { useBackTo } from "~/fan/back-to";
import { CommunityCard, useChatEntry } from "~/fan/chat/CommunityCard";
import { EndedBar, EventActionBar, type EventActionBarHandle } from "~/fan/EventActionBar";
import { ticketTarget, type TicketTarget } from "~/fan/checkout-link";
import { openNativeCheckout } from "~/fan/checkout/checkout-draft";
import { useWaitlist } from "~/fan/checkout/useWaitlist";
import { EventDetails } from "~/fan/EventDetails";
import { EventMenu } from "~/fan/EventMenu";
import { FanHeader } from "~/fan/FanHeader";
import { GoingPrompt } from "~/fan/GoingPrompt";
import { useMember } from "~/fan/member/MemberProvider";
import { MoreEvents } from "~/fan/MoreEvents";
import { soonestOther, useSimilarNearby } from "~/fan/more-events";
import { WhosGoingSheet } from "~/fan/people/WhosGoingSheet";
import { RefreshNotice } from "~/fan/FeedParts";
import { SaveButton } from "~/fan/SaveButton";
import { requestSearchScene } from "~/fan/search-focus";
import { eventShareContent, openShareSheet, SHARE_FAILED_MESSAGE } from "~/fan/share";
import { trackingRefs } from "~/fan/tracking-refs";
import { useEvent } from "~/fan/useEvent";
import { ticketPanel } from "~/fan/ticket-panel";
import { useGoing } from "~/fan/useGoing";
import { useImGoing } from "~/fan/useImGoing";
import { useMissedOut } from "~/fan/useMissedOut";
import { useOrganiserProfile } from "~/fan/useOrganiserProfile";
import { eventZone, goesToSeatPage, hasEnded, parseTrackingRef } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { IconButton } from "~/ui/IconButton";
import { siteUrl } from "~/ui/legal";
import { StateMessage } from "~/ui/StateMessage";

/**
 * An event (docs/design/app-fan-b1.md §6.3, frames B1 and F1): shown at once from the feed's copy, then read again.
 * The buy panel chooses tickets (docs/design/app-fan-b4.md §5.3); its Checkout opens the app's own checkout, and a
 * seated event's Choose seats the app's seat picker, whose Continue opens the same checkout. A sold-out event's Join waitlist is
 * the app's own (§5.4: useWaitlist, with the sign-in prompt first when signed out); Share sends the page's
 * public address; Save keeps it in Saved; ⋯ adds it to a calendar or reports it. An ended one leads to the host's next. A view is counted once per event per run of the app, crediting a
 * tracking link's code.
 */
export default function EventScreen() {
  const router = useRouter();
  const api = useApiClient();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const params = useLocalSearchParams<{ slug: string; ref?: string }>();
  const slug = typeof params.slug === "string" ? params.slug : "";
  // A tracking link's code the app was opened with, if it's well formed: passed on to checkout and the view count.
  const linkRef = parseTrackingRef(params.ref);
  const { state, reload } = useEvent(api, slug);
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const [scrolled, setScrolled] = useState(false);
  // The slug whose Share failed: another event's page (the same screen, new params) starts without the notice.
  const [shareFailedFor, setShareFailedFor] = useState<string | null>(null);
  const shareFailed = shareFailedFor === slug;
  const event = state.status === "ready" ? state.event : null;
  const imGoing = useImGoing(api, event, now);
  const going = useGoing(api, event, imGoing.changes);
  const { refresh: refreshGoing } = imGoing;
  const backTo = useBackTo();
  const member = useMember();
  // The going row's "Are you going too?", and the bar whose tickets it can lead to.
  const [asking, setAsking] = useState(false);
  const goingRow = useRef<HostInstance | null>(null);
  const [listing, setListing] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<PressableInstance>(null);
  const ended = event !== null && hasEnded(event, now);
  // One read of the host's public page: the facts on their card, "More from", and an ended event's "Next one".
  const { state: host, reload: reloadHost } = useOrganiserProfile(api, event?.organiserId ?? "");
  const profile = host.status === "ready" ? host.profile : null;
  const nextOne = ended && event && profile ? soonestOther(profile.upcomingEvents, event, now) : null;
  const similar = useSimilarNearby(api, event);
  const missedOut = useMissedOut(api, ended && member.signedIn ? event : null);
  const bar = useRef<EventActionBarHandle>(null);
  const askGoing = (opener: RefObject<HostInstance | null>) => {
    // Signed out (a session that ended here): sign in first, then the question, on this event.
    if (!member.requireMember("going", opener, () => setAsking(true))) return;
    setAsking(true);
  };

  // Back from checkout on Android (Custom Tabs put the app in the background): read the event again, quietly.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") reload({ silent: true });
    });
    return () => subscription.remove();
  }, [reload]);

  // Back on this page from the checkout (a modal over it, so no AppState change): read the event again, quietly, for
  // what's left, and the going: a buyer shown as going has joined Who's Going. Not on the first focus, which the load
  // itself covers.
  const focusedBefore = useRef(false);
  // Times back on this page: the chat's row reads its unread count again.
  const [visits, setVisits] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (focusedBefore.current) {
        reload({ silent: true });
        refreshGoing();
        setVisits((n) => n + 1);
      }
      focusedBefore.current = true;
    }, [reload, refreshGoing]),
  );
  // The event's chat, when this account has a way in (hidden otherwise: signed out, before it opens, sold elsewhere).
  const chat = useChatEntry(api, event, visits);

  // The view, once per event per run of the app (beacons.ts), credited to the link it was opened from.
  const eventId = event?.id ?? null;
  useEffect(() => {
    if (api && eventId) viewBeacons.record(api, eventId, linkRef);
  }, [api, eventId, linkRef]);

  // The link's code, kept for this event for the rest of the run (tracking-refs.ts): back from the host's page, or
  // anywhere else that opens the event without it, checkout still credits the link. Never in Share's address.
  useEffect(() => {
    if (eventId && linkRef) trackingRefs.remember(eventId, linkRef);
  }, [eventId, linkRef]);
  const ref = linkRef ?? (eventId ? trackingRefs.get(eventId) : null);

  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const target = event ? ticketTarget(event, siteUrl(""), ref, now) : null;
  // Every type sold out: the panel shows the waitlist, whose status is read for a signed-in fan.
  const panel = event && target ? ticketPanel(event, target) : null;
  const waitlist = useWaitlist(api, eventId, panel?.kind === "waitlist");

  const open = async (chosen: TicketTarget) => {
    // An external event's tap is counted before its ticket site opens (never waited on, never shown if it fails).
    if (chosen.kind === "external" && api && event) recordOutbound(api, event.id).catch(() => undefined);
    await WebBrowser.openBrowserAsync(chosen.url);
    // iOS: the browser has closed, and the event (what's left, sold out) may have changed. Android resolves as the
    // browser opens: the AppState listener above reads it again on the way back.
    if (Platform.OS !== "android") reload({ silent: true });
  };

  // Save, then Share, beside the event's type and time (App v8 E1); a tap on either clears the last one's notice.
  const actions = event ? (
    <>
      <SaveButton compact eventId={event.id} title={event.title} onPress={() => setShareFailedFor(null)} />
      <IconButton
        compact
        icon="share"
        label={`Share ${event.title}`}
        onPress={() => {
          setShareFailedFor(null);
          openShareSheet(eventShareContent(event, siteUrl(""))).catch(() => setShareFailedFor(slug));
        }}
      />
    </>
  ) : undefined;

  // Opened from this host's page: back to it, rather than another copy on top.
  const openHost = (organiserId: string) => {
    if (!backTo("organisers/[organiserId]", { organiserId })) router.push({ pathname: "/organisers/[organiserId]", params: { organiserId } });
  };

  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      <FanHeader
        onBack={back}
        // No menu until there's an event (not while loading, nor for one that isn't available).
        actions={event ? <IconButton ref={menuButton} glass={40} icon="more" label={`More about ${event.title}`} onPress={() => setMenu(true)} /> : undefined}
        divided={scrolled}
      />
      {state.status === "ready" && event ? (
        <>
          <ScrollView
            style={styles.fill}
            contentContainerStyle={[
              styles.content,
              // The buy panel sits below the scroll view (not over it, whatever its height) and keeps the bottom inset itself.
              { paddingBottom: target ? space(4) : insets.bottom + space(6) },
            ]}
            onScroll={(scroll) => setScrolled(scroll.nativeEvent.contentOffset.y > 8)}
            scrollEventThrottle={50}
            refreshControl={
              <RefreshControl refreshing={state.refreshing} onRefresh={reload} tintColor={palette.foreground} colors={[palette.foreground]} />
            }
          >
            <View style={styles.column}>
              {state.refreshError ? <RefreshNotice onRetry={() => reload()} /> : null}
              {shareFailed ? <RefreshNotice alert text={SHARE_FAILED_MESSAGE} /> : null}
              <EventDetails
                event={event}
                assetUrl={(path) => api?.assetUrl(path)}
                now={now}
                going={going}
                imGoing={imGoing}
                actions={actions}
                // Signed in, only once there's something to offer (what this account can do is read).
                onGoingRow={!member.signedIn || imGoing.ask ? askGoing : undefined}
                goingRowRef={goingRow}
                missedOut={missedOut}
                // Each date is an event of its own, on its own screen (so no ticket choice comes with it). Opened from
                // that date: back to it.
                onDate={(date) => {
                  if (!backTo("events/[slug]", { slug: date })) router.push({ pathname: "/events/[slug]", params: { slug: date } });
                }}
                hostFacts={profile}
                onHost={openHost}
                community={
                  chat ? (
                    <CommunityCard
                      chat={chat}
                      zone={eventZone(event.timeZone)}
                      onOpenChat={() => router.push({ pathname: "/chat/[eventId]", params: { eventId: event.id, slug: event.slug } })}
                      onOpenPhotos={() => router.push({ pathname: "/album/[eventId]", params: { eventId: event.id, slug: event.slug } })}
                    />
                  ) : undefined
                }
              />
              <MoreEvents
                key={event.id}
                event={event}
                now={now}
                assetUrl={(path) => api?.assetUrl(path)}
                host={host}
                onRetryHost={reloadHost}
                similar={similar.state}
                onRetrySimilar={similar.retry}
                onEvent={(other) => router.push({ pathname: "/events/[slug]", params: { slug: other.slug } })}
                onSeeHost={() => event.organiserId && openHost(event.organiserId)}
                onSeeCategory={() => {
                  requestSearchScene(event.category);
                  router.dismissTo("/search");
                }}
              />
            </View>
          </ScrollView>
          {target ? (
            <EventActionBar
              ref={bar}
              event={event}
              now={now}
              target={target}
              panel={panel}
              onOpen={open}
              // The chosen tickets' checkout: the app's own (src/app/(fan)/checkout.tsx, Stripe's card field and wallets), with
              // the tracking code. Switched off on the server, it opens the web's checkout itself.
              promoApi={api}
              onCheckout={api ? (selection) => openNativeCheckout(router, event, selection, ref) : undefined}
              // A seated event on sale: the app's seat picker (src/app/(fan)/seats/[slug].tsx), behind the same
              // sign-in as this page; its Continue opens the same native checkout. No API: the web's seat page.
              onChooseSeats={api && goesToSeatPage(event) ? () => router.push({ pathname: "/seats/[slug]", params: { slug: event.slug } }) : undefined}
              waitlist={waitlist.view}
              onJoinWaitlist={waitlist.join}
              onLeaveWaitlist={waitlist.leave}
            />
          ) : ended ? (
            <EndedBar event={event} next={nextOne} now={now} onNext={(next) => router.push({ pathname: "/events/[slug]", params: { slug: next.slug } })} />
          ) : null}
          {event.ticketingMode !== "external" ? (
            <WhosGoingSheet visible={listing} eventId={event.id} count={going.going} onClose={() => setListing(false)} returnFocusTo={goingRow} />
          ) : null}
          <EventMenu visible={menu} event={event} ended={ended} onClose={() => setMenu(false)} returnFocusTo={menuButton} />
          {imGoing.ask ? (
            <GoingPrompt
              visible={asking}
              ask={imGoing.ask}
              external={event.ticketingMode === "external"}
              ticketsOnSale={Boolean(target)}
              title={event.title}
              via={imGoing.via}
              blocked={imGoing.blocked}
              ticketName={imGoing.ticketName}
              onAddYourself={imGoing.addYourself}
              onClose={() => setAsking(false)}
              onGoing={() => imGoing.press(goingRow)}
              onTickets={() => bar.current?.openTickets()}
              // The list of names is a Sheltüh-ticketed event's only (one sold elsewhere has just a count).
              onList={event.ticketingMode !== "external" && going.list ? () => setListing(true) : undefined}
              returnFocusTo={goingRow}
            />
          ) : null}
        </>
      ) : (
        <ScrollView style={styles.fill} contentContainerStyle={styles.content}>
          <View style={styles.column}>
            <Status state={state} onRetry={reload} onBackToScene={() => router.replace("/")} />
          </View>
        </ScrollView>
      )}
    </View>
  );
}

function Status({
  state,
  onRetry,
  onBackToScene,
}: {
  state: ReturnType<typeof useEvent>["state"];
  onRetry: () => void;
  onBackToScene: () => void;
}) {
  const palette = usePalette();
  if (state.status === "not-found") {
    return (
      <StateMessage
        title="This event isn’t available"
        body="It may have been taken down, or the link is wrong."
        action={{ label: "Back to Scene", onPress: onBackToScene }}
      />
    );
  }
  if (state.status === "error") {
    return <StateMessage alert title="Couldn’t load this event" body={state.message} action={{ label: "Try again", onPress: onRetry }} />;
  }
  const bar = (height: number, width: `${number}%`) => <View style={{ height, width, borderRadius: radius.control, backgroundColor: palette.surface }} />;
  return (
    <View accessible accessibilityLabel="Loading event" accessibilityState={{ busy: true }} style={styles.placeholder}>
      <View style={{ width: "100%", aspectRatio: 4 / 3, borderRadius: radius.card, backgroundColor: palette.surface }} />
      {bar(24, "30%")}
      {bar(32, "80%")}
      {bar(14, "50%")}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: space(2) },
  column: { width: "100%", maxWidth: 560, alignSelf: "center" },
  placeholder: { rowGap: space(1.5) },
});
