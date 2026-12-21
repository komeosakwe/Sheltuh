import type { Ref } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View, type TextInputInstance, type TextInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatEventWhen, refundTermsLine, BUYER_NAME_MAX, eventZone } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { IconButton } from "~/ui/IconButton";
import { openSitePage, privacyUrl, siteUrl } from "~/ui/legal";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { topBarTop } from "~/ui/Screen";
import { EventImage } from "../EventImage";
import { factColor } from "../fact-tone";
import { useLargeText } from "../large-text";
import {
  BACK_TO_EVENT,
  CARD_DETAILS_NOTE,
  CARD_PAYMENTS_OFF,
  CARD_PAYMENTS_UNAVAILABLE,
  CHECKOUT_TITLE,
  CLOSE_LABEL,
  CONFIRMING,
  CONFIRMING_OFFLINE,
  DONE,
  EMAIL_HINT,
  FREE_BUSY,
  FREE_LABEL,
  FREE_LEGAL_LEAD,
  NAME_LABEL,
  NOT_FOUND,
  OPENING_WEB_BODY,
  OPENING_WEB_TITLE,
  ORDER_FAILED,
  PAID_LEGAL_LEAD,
  PAY_BUSY,
  PROCESSING,
  START_AGAIN,
  TIME_UP,
  TRY_AGAIN,
  UNAVAILABLE,
  UNCONFIRMED,
  VIEW_IN_TICKETS,
  VIEW_TICKETS,
  YOUR_DETAILS,
  checkInboxCopy,
  checkoutSoldOutLabel,
  closedCopy,
  couldntReserveCopy,
  doneCopy,
  soldOutCopy,
  type OutcomeCopy,
} from "./checkout-copy";
import type { DraftEvent } from "./checkout-draft";
import { canClose, isFree, showsCountdown, type CheckoutState, type Outcome } from "./checkout-machine";
import { CheckoutCountdown } from "./CheckoutCountdown";
import { CheckoutFooter } from "./CheckoutFooter";
import { CheckoutOutcome, type OutcomeAction } from "./CheckoutOutcome";
import { OrderSummary } from "./OrderSummary";
import { payLabel } from "./payment-sheet";
import { HOST_DETAILS_NOTICE } from "./words";

/** The purchase terms on sheltuh.com.au (P2: the legal pages open in the phone's browser). */
export const purchaseTermsUrl = () => siteUrl("/purchase-terms");

export interface CheckoutViewActions {
  onPay: () => void;
  onClose: () => void;
  onNameChange: (name: string) => void;
  /** Back to the event page (Back to the event, Start again, Done, Change tickets). */
  onBackToEvent: () => void;
  /** A paid order's tickets: Me → Tickets, then the ticket. */
  onViewTickets: () => void;
  /** Confirming while offline: read the order again. */
  onRetryConfirm: () => void;
  onExpire: () => void;
}

interface Props extends CheckoutViewActions {
  event: DraftEvent;
  email: string | undefined;
  state: CheckoutState;
  name: string;
  titleRef?: Ref<TextInstance>;
  nameRef?: Ref<TextInputInstance>;
  noticeRef?: Ref<TextInstance>;
  now?: () => number;
}

/** "{n} tickets": the people a paid order admits (a group counts its people). */
function people(outcome: Extract<Outcome, { kind: "done" }>): number {
  return Math.max(outcome.order.tickets.length, 1);
}

/** What an outcome says and offers (§6.3). */
export function outcomeView(outcome: Outcome, event: DraftEvent, email: string | undefined, actions: CheckoutViewActions): { copy: OutcomeCopy; actions: OutcomeAction[] } {
  const back = { label: BACK_TO_EVENT, onPress: actions.onBackToEvent };
  switch (outcome.kind) {
    case "done":
      return {
        copy: doneCopy(people(outcome), outcome.order.eventTitle || event.title, email),
        actions: [
          { label: VIEW_IN_TICKETS, onPress: actions.onViewTickets, variant: "signal" },
          { label: DONE, onPress: actions.onBackToEvent, variant: "outline" },
        ],
      };
    case "processing":
      return { copy: PROCESSING, actions: [{ label: DONE, onPress: actions.onBackToEvent }] };
    case "time_up":
      return { copy: TIME_UP, actions: [{ label: START_AGAIN, onPress: actions.onBackToEvent }] };
    case "unconfirmed":
      return {
        copy: UNCONFIRMED,
        actions: [
          { label: VIEW_TICKETS, onPress: actions.onViewTickets, variant: "solid" },
          { label: BACK_TO_EVENT, onPress: actions.onBackToEvent, variant: "outline" },
        ],
      };
    case "sold_out":
      return { copy: soldOutCopy(outcome.seated), actions: [{ label: checkoutSoldOutLabel(outcome.seated), onPress: actions.onBackToEvent }] };
    case "unavailable":
      return { copy: UNAVAILABLE, actions: [back] };
    case "closed":
      return { copy: closedCopy(outcome.seated), actions: [back] };
    case "couldnt_reserve":
      return { copy: couldntReserveCopy(outcome.eventTitle || event.title), actions: [back] };
    case "order_failed":
      return { copy: ORDER_FAILED, actions: [back] };
    case "not_found":
      return { copy: NOT_FOUND, actions: [{ label: VIEW_TICKETS, onPress: actions.onViewTickets }] };
    case "card_payments_off":
      return { copy: CARD_PAYMENTS_OFF, actions: [back] };
    case "stripe_unavailable":
      return { copy: CARD_PAYMENTS_UNAVAILABLE, actions: [back] };
    case "check_inbox":
      return { copy: checkInboxCopy(email, outcome.hours), actions: [{ label: DONE, onPress: actions.onBackToEvent }] };
    case "opening_web":
      return { copy: { title: OPENING_WEB_TITLE, body: OPENING_WEB_BODY }, actions: [] };
  }
}

/**
 * The native checkout (docs/design/app-fan-b4.md §6.2), drawn from the machine's state: the header's Close, the
 * countdown once an order is open, the content (title, the event, the order, the buyer's details, the legal line) and
 * the footer; or, once the checkout has ended, its outcome in place of all but the header. No calls here: the screen
 * (CheckoutScreen.tsx) runs them.
 */
export function CheckoutView(props: Props) {
  const { event, email, state, name, titleRef, nameRef, noticeRef, now, onPay, onClose, onNameChange, onBackToEvent, onExpire } = props;
  const actions: CheckoutViewActions = {
    onPay,
    onClose,
    onNameChange,
    onBackToEvent,
    onViewTickets: props.onViewTickets,
    onRetryConfirm: props.onRetryConfirm,
    onExpire,
  };
  const palette = usePalette();
  const look = useFanLook();
  const insets = useSafeAreaInsets();
  const large = useLargeText();
  const free = isFree(state);
  const busy = state.phase === "starting";
  const zone = eventZone(event.timeZone);
  const when = formatEventWhen(event.startsAt, event.endsAt, event.timeZone, event.state);
  const venue = [event.venueName, event.suburb].filter(Boolean).join(", ");
  const refundLine = refundTermsLine(event.refundPolicy, event.refundDays, event.startsAt, { timeZone: zone });

  const footer = (
    <CheckoutFooter
      label={free ? FREE_LABEL : payLabel(state.figures.totalCents)}
      busy={busy}
      busyLabel={free ? FREE_BUSY : PAY_BUSY}
      onPay={onPay}
      notice={state.notice}
      noticeRef={noticeRef}
      onChangeTickets={state.changeTickets ? onBackToEvent : undefined}
      inline={large}
    />
  );

  const header = (
    <View style={[styles.header, { paddingTop: topBarTop(insets.top), paddingLeft: space(1) + insets.left }]}>
      {canClose(state) ? <IconButton icon="close" label={CLOSE_LABEL} onPress={onClose} /> : <View style={styles.headerSpace} />}
    </View>
  );

  if (state.phase === "outcome" && state.outcome) {
    const shown = outcomeView(state.outcome, event, email, actions);
    return (
      <View style={[styles.fill, { backgroundColor: palette.background }]}>
        {header}
        <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space(4) }]}>
          <View style={styles.column}>
            <CheckoutOutcome copy={shown.copy} actions={shown.actions}>
              {state.outcome.kind === "done" ? <DoneTickets outcome={state.outcome} /> : null}
            </CheckoutOutcome>
          </View>
        </ScrollView>
      </View>
    );
  }

  if (state.phase === "confirming") {
    return (
      <View style={[styles.fill, { backgroundColor: palette.background }]}>
        {header}
        <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space(4) }]}>
          <View style={styles.column}>
            <CheckoutOutcome copy={CONFIRMING} actions={[]} spinner>
              {state.confirmOffline ? (
                <View style={styles.offline}>
                  <AppText variant="bodyS" tone="muted" accessibilityRole="alert">
                    {CONFIRMING_OFFLINE}
                  </AppText>
                  <Button hug="start" size="m" variant="outline" label={TRY_AGAIN} onPress={actions.onRetryConfirm} />
                </View>
              ) : null}
            </CheckoutOutcome>
          </View>
        </ScrollView>
      </View>
    );
  }

  const hasOrder = state.orderId !== null;
  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      {header}
      {showsCountdown(state) && state.deadline !== null ? <CheckoutCountdown deadline={state.deadline} onExpire={onExpire} now={now} /> : null}
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingBottom: large ? insets.bottom + space(3) : space(3) }]} keyboardShouldPersistTaps="handled">
          <View style={styles.column}>
            <AppText ref={titleRef} variant="title" accessibilityRole="header" maxFontSizeMultiplier={1.6}>
              {CHECKOUT_TITLE}
            </AppText>

            <View accessible accessibilityLabel={[event.title, when, venue].filter(Boolean).join(", ")} style={styles.event}>
              <EventImage event={event} uri={event.imageUrl} size={80} radius={radius.control} />
              <View style={styles.eventText}>
                <AppText variant="metaM" style={{ color: factColor(look, palette) }}>
                  {when}
                </AppText>
                <AppText variant="itemTitle" numberOfLines={large ? 4 : 2}>
                  {event.title}
                </AppText>
                {venue ? (
                  <AppText variant="metaM" tone="muted">
                    {venue}
                  </AppText>
                ) : null}
              </View>
            </View>

            <View style={styles.section}>
              <OrderSummary figures={state.figures} refundLine={refundLine} />
            </View>

            <View style={styles.section}>
              <AppText variant="heading" accessibilityRole="header">
                {YOUR_DETAILS}
              </AppText>
              <View style={styles.details}>
                {hasOrder ? (
                  <View accessible accessibilityLabel={`${NAME_LABEL}, ${name}`}>
                    <AppText variant="label" tone="muted">
                      {NAME_LABEL}
                    </AppText>
                    <AppText variant="body" style={styles.value}>
                      {name}
                    </AppText>
                  </View>
                ) : (
                  <TextField
                    ref={nameRef}
                    testID="buyer-name"
                    label={NAME_LABEL}
                    value={name}
                    onChangeText={onNameChange}
                    error={state.nameError ?? undefined}
                    autoComplete="name"
                    textContentType="name"
                    autoCapitalize="words"
                    returnKeyType="done"
                    maxLength={BUYER_NAME_MAX}
                  />
                )}
                <View accessible accessibilityLabel={`Email, ${email ?? ""}`}>
                  <AppText variant="label" tone="muted">
                    Email
                  </AppText>
                  <AppText variant="body" selectable style={styles.value}>
                    {email ?? ""}
                  </AppText>
                  <AppText variant="bodyS" tone="muted" style={styles.hint}>
                    {EMAIL_HINT}
                  </AppText>
                </View>
                <AppText variant="bodyS" tone="muted">
                  {HOST_DETAILS_NOTICE}
                </AppText>
              </View>
            </View>

            <View style={styles.legal}>
              <AppText variant="bodyS" tone="muted">
                {free ? FREE_LEGAL_LEAD : PAID_LEGAL_LEAD}
              </AppText>
              <View style={styles.links}>
                <TextLink label="Purchase Terms" hint="Opens in your browser" onPress={() => openSitePage(purchaseTermsUrl())} />
                <TextLink label="Privacy Policy" hint="Opens in your browser" onPress={() => openSitePage(privacyUrl())} />
              </View>
              {free ? null : (
                <AppText variant="bodyS" tone="muted">
                  {CARD_DETAILS_NOTE}
                </AppText>
              )}
            </View>
            {large ? footer : null}
          </View>
        </ScrollView>
        {large ? null : footer}
      </KeyboardAvoidingView>
    </View>
  );
}

/** Under Done's actions: "Order #7C1F2E0A", then a row per ticket ("General", "Ticket 1 of 2"). */
function DoneTickets({ outcome }: { outcome: Extract<Outcome, { kind: "done" }> }) {
  const palette = usePalette();
  const { tickets, reference } = outcome.order;
  return (
    <View style={styles.doneTickets} testID="done-tickets">
      <AppText variant="label" tone="muted">{`Order ${reference}`}</AppText>
      {tickets.map((ticket, index) => (
        <View
          key={ticket.ticketCode || index}
          accessible
          accessibilityLabel={`${ticket.ticketTypeName}, ticket ${index + 1} of ${tickets.length}`}
          style={[styles.ticketRow, { borderTopColor: palette.surfaceBorder }]}
        >
          <AppText variant="itemTitle">{ticket.ticketTypeName}</AppText>
          <AppText variant="metaM" tone="muted">{`Ticket ${index + 1} of ${tickets.length}`}</AppText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { minHeight: 56, justifyContent: "flex-end", paddingBottom: space(0.5) },
  headerSpace: { height: 48 },
  content: { paddingHorizontal: space(2), paddingTop: space(3) },
  column: { width: "100%", maxWidth: 560, alignSelf: "center" },
  event: { flexDirection: "row", columnGap: space(2), marginTop: space(3), alignItems: "center" },
  eventText: { flex: 1, rowGap: 2 },
  section: { marginTop: space(4) },
  details: { marginTop: space(1.5), rowGap: space(2) },
  value: { marginTop: space(1) },
  hint: { marginTop: space(0.5) },
  legal: { marginTop: space(3) },
  links: { flexDirection: "row", flexWrap: "wrap", columnGap: space(2) },
  offline: { marginTop: space(2), rowGap: space(1) },
  doneTickets: { marginTop: space(4), rowGap: space(0.5) },
  ticketRow: { borderTopWidth: 1, paddingVertical: space(1.5), rowGap: 2 },
});
