import type { ReactNode, Ref } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View, type TextInputInstance, type TextInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BUYER_NAME_MAX, eventZone, formatAudExact, formatEventDateShort, zoneSuffix } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { DialogSheet } from "~/ui/DialogSheet";
import { IconButton } from "~/ui/IconButton";
import { openSitePage, privacyUrl, siteUrl, termsUrl } from "~/ui/legal";
import { KEYBOARD_BEHAVIOR, KEYBOARD_DISMISS_MODE, topBarTop } from "~/ui/Screen";
import { TextField } from "~/ui/TextField";
import { ToggleRow } from "~/ui/Toggle";
import { EventImage } from "../EventImage";
import { timeRange } from "../figma-labels";
import { useLargeText } from "../large-text";
import type { AddYourselfFailure } from "../people/AddYourself";
import { refundLine } from "../refund-line";
import { BankCheckSheet } from "./BankCheckSheet";
import {
  BACK_LABEL,
  BACK_TO_EVENT,
  BOOKED_FREE,
  CARD_DECLINED,
  CARD_PAYMENTS_OFF,
  CARD_PAYMENTS_UNAVAILABLE,
  CHECKOUT_TITLE,
  BUY_ON_WEB,
  CONFIRMING,
  CONFIRMING_FREE,
  CONFIRMING_OFFLINE,
  DONE,
  EMAIL_HINT,
  EMAIL_LABEL,
  FREE_BUSY,
  FREE_LABEL,
  FREE_LEGAL_LEAD,
  HOST_DETAILS_LEAD,
  INCL_FEE_LINE,
  KEEP_BUYING,
  LEAVE,
  LEAVE_TITLE,
  NAME_LABEL,
  NO_FEE_LINE,
  NOT_FOUND,
  NOT_FOUND_FREE,
  ORDER_FAILED,
  ORDER_FAILED_FREE,
  PAID_LEGAL_LEAD,
  PAY_BUSY,
  PAY_BY_CARD,
  PRIVACY_POLICY,
  PROCESSING,
  PURCHASE_TERMS,
  SHOW_GOING_HELP,
  SHOW_GOING_TITLE,
  START_AGAIN,
  TERMS_OF_USE,
  TIME_UP,
  TRY_AGAIN,
  UNAVAILABLE,
  UNCONFIRMED,
  VIEW_TICKETS,
  WEB_ONLY,
  YOUR_DETAILS,
  checkInboxCopy,
  checkoutSoldOutLabel,
  closedCopy,
  couldntReserveCopy,
  leaveBody,
  leaveHint,
  soldOutCopy,
  ticketCount,
  walletFailedBody,
  walletFailedTitle,
  type OutcomeCopy,
} from "./checkout-copy";
import type { DraftEvent, SummaryFigures } from "./checkout-draft";
import { canClose, isFree, showsCountdown, type CheckoutState, type Outcome } from "./checkout-machine";
import { CheckoutCountdown } from "./CheckoutCountdown";
import { CheckoutFooter } from "./CheckoutFooter";
import { CheckoutOutcome, type OutcomeAction } from "./CheckoutOutcome";
import { payLabel, type PayMethod } from "./native-pay";
import { OrderSummary } from "./OrderSummary";
import { PaymentOptions } from "./PaymentOptions";
import type { GoingNote } from "./show-going";
import { YoureGoing } from "./YoureGoing";

/** The purchase terms on sheltuh.com.au (the legal pages open in the in-app browser). */
export const purchaseTermsUrl = () => siteUrl("/purchase-terms");

export interface CheckoutViewActions {
  onPay: () => void;
  /** The header's Back (and Android back): the screen decides (straight out, or "Leave checkout?" first). */
  onClose: () => void;
  onNameChange: (name: string) => void;
  /** Back to the event page (Back to the event, Start again, Done, Change tickets, E5's Close). */
  onBackToEvent: () => void;
  /** A paid order's tickets: Me → Tickets, then the ticket. */
  onViewTickets: () => void;
  /** The website's checkout, in the browser, when paying in the app is switched off. */
  onBuyOnWeb: () => void;
  /** Confirming while offline: read the order again. */
  onRetryConfirm: () => void;
  onExpire: () => void;
}

/** How the buyer pays, as the screen has it set up (CheckoutScreen.tsx: Stripe, the wallet, the card field). */
export interface PayView {
  method: PayMethod;
  onMethod: (method: PayMethod) => void;
  /** "Apple Pay" / "Google Pay" when the wallet is offered here; null for Card only. */
  wallet: string | null;
  /** Stripe's card field (null until Stripe is set up). */
  cardField: ReactNode | null;
  /** The card box pressed (its label, its padding): the card field takes the focus. */
  onCardBoxPress: () => void;
  cardFocused: boolean;
  cardError: string | null;
  /** The wallet's own button (Apple's or Google's, from Stripe's module), for the footer when the wallet is chosen. */
  walletButton: ReactNode | null;
}

/** The questions over the checkout: "Leave checkout?" (X1), the wallet's refusal (AP3), the bank's check (C3). */
export interface CheckoutDialogs {
  leaving: boolean;
  onKeepBuying: () => void;
  onLeave: () => void;
  /** AP3's Try again and Pay by card. */
  onWalletRetry: () => void;
  onWalletToCard: () => void;
  /** AP3 put away (the scrim, Android back): nothing else changes. */
  onWalletDismiss: () => void;
  bankCheck: boolean;
  /** The time left on the hold, as the countdown shows it ("9:42"), for X1's words. */
  timeLeft: string;
}

/** E5's actions (the story card, sharing, the calendar). */
export interface DoneActions {
  storyCardUrl: string;
  imageUrl: string | undefined;
  onShareStory: () => Promise<void>;
  onShareEvent: () => void;
  onAddToCalendar: () => void;
  shareFailed: string | null;
  onCopyLink: () => Promise<boolean>;
  /** The buyer wasn't shown on Who's Going: no profile (Add yourself), or it failed (show-going.ts). */
  goingNote?: GoingNote | null;
  onAddYourself?: (displayName: string) => Promise<AddYourselfFailure | null>;
}

interface Props extends CheckoutViewActions {
  event: DraftEvent;
  email: string | undefined;
  state: CheckoutState;
  name: string;
  /** The event photo's absolute address (the API client's assetUrl). */
  imageUrl: string | undefined;
  pay: PayView;
  showGoing: boolean;
  /** Why "Show me as going" can't work (it's off and can't be turned on), or null. */
  showGoingUnavailable?: string | null;
  onShowGoing: (value: boolean) => void;
  dialogs: CheckoutDialogs;
  done: DoneActions;
  /** The wallet's name on this phone, for AP3's title ("Apple Pay didn't go through"). */
  walletName: string;
  titleRef?: Ref<TextInstance>;
  nameRef?: Ref<TextInputInstance>;
  noticeRef?: Ref<TextInstance>;
  now?: () => number;
}

/** The people an order's lines admit (a group counts its people): the footer's "2 tickets". */
export function peopleIn(figures: SummaryFigures): number {
  return Math.max(
    figures.lines.reduce((sum, line) => sum + line.quantity * (line.admits ?? 1), 0),
    1,
  );
}

/** The people a paid order admits (a group counts its people). */
function people(outcome: Extract<Outcome, { kind: "done" }>): number {
  return Math.max(outcome.order.tickets.length, 1);
}

/** E4's mono date line: "Sat 14 Nov · 5–9 pm" (with the city when the clock isn't Melbourne's). */
export function checkoutWhen(event: Pick<DraftEvent, "startsAt" | "endsAt" | "timeZone" | "state">): string {
  const zone = eventZone(event.timeZone);
  return `${formatEventDateShort(event.startsAt, zone)} · ${timeRange(event)}${zoneSuffix(event.timeZone, event.state, event.startsAt)}`;
}

/** What an outcome other than Done says and offers (§6.3). `free`: a free order's, which says nothing of a payment. */
export function outcomeView(outcome: Exclude<Outcome, { kind: "done" }>, event: Pick<DraftEvent, "title">, email: string | undefined, actions: Pick<CheckoutViewActions, "onBackToEvent" | "onViewTickets" | "onBuyOnWeb">, free = false): { copy: OutcomeCopy; actions: OutcomeAction[] } {
  const back = { label: BACK_TO_EVENT, onPress: actions.onBackToEvent };
  // Nothing can be paid in the app: the website's checkout, only when the buyer picks it.
  const onWeb: OutcomeAction[] = [
    { label: BUY_ON_WEB, onPress: actions.onBuyOnWeb, variant: "solid" },
    { ...back, variant: "outline" },
  ];
  switch (outcome.kind) {
    case "processing":
      if (free) {
        return {
          copy: BOOKED_FREE,
          actions: [
            { label: VIEW_TICKETS, onPress: actions.onViewTickets, variant: "solid" },
            { ...back, variant: "outline" },
          ],
        };
      }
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
    case "declined":
      return { copy: CARD_DECLINED, actions: [{ label: START_AGAIN, onPress: actions.onBackToEvent }] };
    case "closed":
      return { copy: closedCopy(outcome.seated), actions: [back] };
    case "couldnt_reserve":
      return { copy: couldntReserveCopy(outcome.eventTitle || event.title), actions: [back] };
    case "order_failed":
      return { copy: free ? ORDER_FAILED_FREE : ORDER_FAILED, actions: [back] };
    case "not_found":
      return { copy: free ? NOT_FOUND_FREE : NOT_FOUND, actions: [{ label: VIEW_TICKETS, onPress: actions.onViewTickets }] };
    case "card_payments_off":
      return { copy: CARD_PAYMENTS_OFF, actions: [back] };
    case "stripe_unavailable":
      return { copy: CARD_PAYMENTS_UNAVAILABLE, actions: onWeb };
    case "check_inbox":
      return { copy: checkInboxCopy(email, outcome.hours), actions: [{ label: DONE, onPress: actions.onBackToEvent }] };
    case "web_only":
      return { copy: WEB_ONLY, actions: onWeb };
  }
}

/** E4's header: Back (App v8's 40 glass square) at the left, "Checkout" centred; Back only while it can be used. */
function Header({ title, onBack, backShown, titleRef }: { title: string; onBack: () => void; backShown: boolean; titleRef?: Ref<TextInstance> }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: topBarTop(insets.top) + space(1), paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}>
      <View style={styles.headerSide}>{backShown ? <IconButton glass={40} icon="back" label={BACK_LABEL} onPress={onBack} /> : null}</View>
      <AppText ref={titleRef} variant="fH3" accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={1.6} style={styles.headerTitle}>
        {title}
      </AppText>
      <View style={styles.headerSide} />
    </View>
  );
}

/** Words with links in them, as one paragraph: each link a tappable, underlined run a screen reader calls a link. */
function LinkedText({ runs }: { runs: (string | { label: string; onPress: () => void })[] }) {
  const palette = usePalette();
  return (
    <AppText variant="fBodyS" tone="muted">
      {runs.map((run, index) =>
        typeof run === "string" ? (
          run
        ) : (
          <Text key={index} accessibilityRole="link" accessibilityHint="Opens a web page in the app" onPress={run.onPress} style={[styles.underline, { color: palette.muted }]}>
            {run.label}
          </Text>
        ),
      )}
    </AppText>
  );
}

/**
 * The native checkout (App v8 E4, docs/design/app-fan-b4.md §6.2), drawn from the machine's state: the header (Back,
 * "Checkout"), then, scrolling, the hold bar once tickets are held, the event, "Your order", "Your details", "Show me as
 * going", "Payment" and the terms; the footer fixed under them (the count, and Pay). Over it, as they come up: "Leave
 * checkout?" (X1), the wallet's refusal (AP3) and the bank's check (C3). Done is "You're in.", then E5; any other ending
 * replaces the content with its outcome. No calls here: the screen (CheckoutScreen.tsx) runs them.
 */
export function CheckoutView(props: Props) {
  const { event, email, state, name, titleRef, nameRef, noticeRef, now, onPay, onClose, onNameChange, onBackToEvent, onExpire, pay, dialogs, done } = props;
  const actions: CheckoutViewActions = {
    onPay,
    onClose,
    onNameChange,
    onBackToEvent,
    onViewTickets: props.onViewTickets,
    onBuyOnWeb: props.onBuyOnWeb,
    onRetryConfirm: props.onRetryConfirm,
    onExpire,
  };
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const large = useLargeText();
  const free = isFree(state);
  const busy = state.phase === "starting" || state.phase === "paying";
  const venue = [event.venueName, event.suburb].filter(Boolean).join(", ");
  const when = checkoutWhen(event);

  if (state.phase === "outcome" && state.outcome?.kind === "done") {
    return (
      <YoureGoing
        event={event}
        when={when}
        email={email}
        buyerName={name}
        shareable={state.outcome.order.eventListed !== false}
        people={people(state.outcome)}
        storyCardUrl={done.storyCardUrl}
        imageUrl={done.imageUrl}
        onClose={onBackToEvent}
        onShareStory={done.onShareStory}
        onShareEvent={done.onShareEvent}
        onCopyLink={done.onCopyLink}
        onAddToCalendar={done.onAddToCalendar}
        onViewTickets={props.onViewTickets}
        shareFailed={done.shareFailed}
        goingNote={done.goingNote ?? null}
        onAddYourself={done.onAddYourself}
      />
    );
  }

  const ending = state.phase === "outcome" ? state.outcome : null;
  if (ending && ending.kind !== "done") {
    const shown = outcomeView(ending, event, email, actions, free);
    return (
      <View style={[styles.fill, { backgroundColor: palette.background }]}>
        <Header title={CHECKOUT_TITLE} onBack={onClose} backShown={canClose(state)} />
        <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space(4) }]}>
          <View style={styles.column}>
            <CheckoutOutcome copy={shown.copy} actions={shown.actions} />
          </View>
        </ScrollView>
      </View>
    );
  }

  if (state.phase === "confirming") {
    return (
      <View style={[styles.fill, { backgroundColor: palette.background }]}>
        <Header title={CHECKOUT_TITLE} onBack={onClose} backShown={canClose(state)} />
        <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space(4) }]}>
          <View style={styles.column}>
            <CheckoutOutcome copy={free ? CONFIRMING_FREE : CONFIRMING} actions={[]} spinner>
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
  const count = ticketCount(peopleIn(state.figures));
  const total = formatAudExact(state.figures.totalCents);
  const wallet = !free && pay.method === "wallet" && pay.wallet !== null;
  let payButton: ReactNode;
  if (free) {
    payButton = <Button hug variant="signal" label={FREE_LABEL} busy={busy} busyLabel={FREE_BUSY} onPress={onPay} />;
  } else if (wallet && pay.walletButton) {
    payButton = <View style={busy && styles.paying}>{pay.walletButton}</View>;
  } else {
    // App v8 C2: "Paying…" on the orange at 60%, still the one button (a press does nothing until it's done).
    payButton = (
      <View style={busy && styles.paying}>
        <Button hug variant="signal" label={busy ? PAY_BUSY : payLabel(state.figures.totalCents)} pending={busy} onPress={onPay} />
      </View>
    );
  }

  const footer = (
    <CheckoutFooter
      count={count}
      feeLine={state.figures.buyerFeeCents > 0 ? INCL_FEE_LINE : NO_FEE_LINE}
      pay={payButton}
      notice={state.notice}
      noticeRef={noticeRef}
      onChangeTickets={state.changeTickets ? onBackToEvent : undefined}
      inline={large}
    />
  );

  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      <Header title={CHECKOUT_TITLE} onBack={onClose} backShown={canClose(state)} titleRef={titleRef} />
      <KeyboardAvoidingView style={styles.fill} behavior={KEYBOARD_BEHAVIOR}>
        <ScrollView
          style={styles.fill}
          contentContainerStyle={[styles.content, { paddingBottom: large ? insets.bottom + space(3) : space(3) }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={KEYBOARD_DISMISS_MODE}
          automaticallyAdjustKeyboardInsets
        >
          <View style={styles.column}>
            {showsCountdown(state) && state.deadline !== null ? (
              <View style={styles.hold}>
                <CheckoutCountdown deadline={state.deadline} hold={state.hold} onExpire={onExpire} now={now} />
              </View>
            ) : null}

            <View accessible accessibilityLabel={[event.title, when, venue].filter(Boolean).join(", ")} style={styles.event}>
              <EventImage event={event} uri={props.imageUrl} size={64} radius={radius.control} />
              <View style={styles.eventText}>
                <AppText variant="fBodyMStrong" numberOfLines={large ? 4 : 2}>
                  {event.title}
                </AppText>
                <AppText variant="fMono" tone="muted">
                  {when}
                </AppText>
                {venue ? (
                  <AppText variant="fMono" tone="muted">
                    {venue}
                  </AppText>
                ) : null}
              </View>
            </View>

            <View style={styles.section}>
              <OrderSummary figures={state.figures} />
            </View>

            <View style={styles.section}>
              <AppText variant="fH4" accessibilityRole="header">
                {YOUR_DETAILS}
              </AppText>
              <View style={styles.details}>
                <TextField
                  ref={nameRef}
                  testID="buyer-name"
                  label={NAME_LABEL}
                  value={name}
                  onChangeText={onNameChange}
                  error={state.nameError ?? undefined}
                  // Once the order exists, its name is the one sent: shown, never changed.
                  editable={!hasOrder && !busy}
                  autoComplete="name"
                  textContentType="name"
                  autoCapitalize="words"
                  returnKeyType="done"
                  maxLength={BUYER_NAME_MAX}
                  minHeight={60}
                />
                {/* The account's email: the order's (Me → Tickets finds tickets by it), so shown, never a field to change. */}
                <TextField testID="buyer-email" label={EMAIL_LABEL} value={email ?? ""} editable={false} minHeight={60} />
              </View>
              <AppText variant="fBodyS" tone="muted" style={styles.hint}>
                {EMAIL_HINT}
              </AppText>
              <View style={styles.hostLine}>
                <LinkedText runs={[`${HOST_DETAILS_LEAD} `, { label: PRIVACY_POLICY, onPress: () => openSitePage(privacyUrl()) }]} />
              </View>
            </View>

            <View style={styles.section}>
              {/* Read when the tickets are issued, so it can change while paying (App v8 C2 keeps it at full strength). */}
              <ToggleRow
                title={SHOW_GOING_TITLE}
                help={props.showGoingUnavailable ? undefined : SHOW_GOING_HELP}
                value={props.showGoing}
                onChange={props.onShowGoing}
                disabled={Boolean(props.showGoingUnavailable)}
              />
              {/* At full strength under the dimmed row: why it's off (no Who's going profile, or Who's going is off). */}
              {props.showGoingUnavailable ? (
                <AppText testID="show-going-reason" variant="fBodyS" tone="muted">
                  {props.showGoingUnavailable}
                </AppText>
              ) : null}
            </View>

            {free ? null : (
              <View style={styles.section}>
                <PaymentOptions
                  method={pay.method}
                  onMethod={pay.onMethod}
                  wallet={pay.wallet}
                  cardField={pay.cardField}
                  onCardBoxPress={pay.onCardBoxPress}
                  cardFocused={pay.cardFocused}
                  cardError={pay.cardError}
                  busy={busy}
                />
              </View>
            )}

            <View style={styles.section}>
              <LinkedText
                runs={[
                  `${free ? FREE_LEGAL_LEAD : PAID_LEGAL_LEAD} `,
                  { label: TERMS_OF_USE, onPress: () => openSitePage(termsUrl()) },
                  " and ",
                  { label: PURCHASE_TERMS, onPress: () => openSitePage(purchaseTermsUrl()) },
                  `. ${refundLine(event)}`,
                ]}
              />
            </View>
            {large ? footer : null}
          </View>
        </ScrollView>
        {large ? null : footer}
      </KeyboardAvoidingView>

      <DialogSheet
        visible={dialogs.leaving}
        title={LEAVE_TITLE}
        body={leaveBody(peopleIn(state.figures), dialogs.timeLeft, state.hold)}
        secondary={{ label: LEAVE, onPress: dialogs.onLeave, hint: leaveHint(state.hold) }}
        primary={{ label: KEEP_BUYING, onPress: dialogs.onKeepBuying }}
        onDismiss={dialogs.onKeepBuying}
      />
      <DialogSheet
        visible={state.walletFailure !== null}
        title={walletFailedTitle(props.walletName)}
        body={walletFailedBody(state.walletFailure?.message ?? null)}
        secondary={{ label: PAY_BY_CARD, onPress: dialogs.onWalletToCard }}
        primary={{ label: TRY_AGAIN, onPress: dialogs.onWalletRetry }}
        onDismiss={dialogs.onWalletDismiss}
      />
      <BankCheckSheet visible={dialogs.bankCheck} total={total} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", paddingBottom: space(3) },
  headerSide: { width: 40, height: 40 },
  headerTitle: { flex: 1, textAlign: "center" },
  content: { paddingHorizontal: space(2) },
  column: { width: "100%", maxWidth: 560, alignSelf: "center" },
  hold: { marginBottom: space(3) },
  event: { flexDirection: "row", columnGap: space(2), alignItems: "center" },
  eventText: { flex: 1, rowGap: space(1) },
  section: { marginTop: space(3) },
  details: { marginTop: space(2), rowGap: space(2) },
  hint: { marginTop: space(2) },
  hostLine: { marginTop: space(1) },
  underline: { textDecorationLine: "underline" },
  offline: { marginTop: space(2), rowGap: space(1) },
  paying: { opacity: 0.6 },
});
