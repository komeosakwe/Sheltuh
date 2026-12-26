import { useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, ScrollView, StyleSheet, useWindowDimensions, View, type PressableInstance } from "react-native";
import { formatAudExact, FREE_TICKETS_LIMIT_TEXT, freeTicketsIn, MAX_FREE_TICKETS_PER_ORDER, promoDiscountCents, promoNote, type SheltuhEvent } from "~/shared";
import type { ApiClient } from "~/api/client";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { focusOn } from "~/ui/announce";
import { Button } from "~/ui/Button";
import type { TicketTarget } from "./checkout-link";
import {
  CHOOSE_FIRST_MESSAGE,
  checkoutButton,
  checkoutSelection,
  chosenCount,
  selectionTotals,
  type CheckoutSelection,
} from "./checkout/selection";
import { PromoCodeField } from "./checkout/PromoCodeField";
import { TicketRows } from "./checkout/TicketRows";
import { usePromoCode } from "./checkout/usePromoCode";
import { useSelection } from "./checkout/useSelection";
import { WaitlistAction, WAITLIST_UNAVAILABLE, type WaitlistView } from "./checkout/WaitlistAction";
import { useLargeText } from "./large-text";
import { refundLine } from "./refund-line";
import { panelRow, type PanelRow, type PanelTier, type SeatedPanel, type TicketPanel } from "./ticket-panel";

export const OPEN_FAILED_MESSAGE = "Couldn’t open checkout. Try again.";
/** Choose seats' hint when it opens the app's own seat picker. */
export const SEAT_PICKER_HINT = "Opens the seat map";
/** In place of Checkout when the build has no API to check out against (a demo, or a dev build without an origin). */
export const CHECKOUT_UNAVAILABLE = "Checkout isn’t available in this demo.";

/** The most of the window the listed tiers take before they scroll, so the page above always shows. */
const LIST_MAX_SHARE = 0.3;

interface Props {
  event: SheltuhEvent;
  target: TicketTarget;
  /** What the panel shows for `event` and `target` (ticket-panel.ts ticketPanel), worked out once by the page. */
  panel: TicketPanel;
  /** A seated event's Choose seats without `onChooseSeats`: opens `target`. */
  onOpen: (target: TicketTarget) => Promise<void>;
  /**
   * Checkout with the chosen tickets (a general admission Sheltüh event). Undefined: there's nothing to check out
   * against (no API), so the panel says so in place of the button.
   */
  onCheckout?: (selection: CheckoutSelection) => Promise<void>;
  /**
   * A seated event's Choose seats in the app: the seat picker (src/app/(fan)/seats/[slug].tsx). Undefined: Choose
   * seats opens the web's seat page (`onOpen`), as without an API to check out against.
   */
  onChooseSeats?: () => void;
  /**
   * A sold-out event's Join waitlist (the page runs it: the sign-in gate, the join, its busy state and failure).
   * Undefined: there's no API to join with, so the panel says so in place of the button.
   */
  onJoinWaitlist?: () => void;
  /**
   * Where the buyer stands on the waitlist, and the join's or leave's progress. Absent: not on it (joining is
   * idempotent), nothing under way.
   */
  waitlist?: WaitlistView;
  onLeaveWaitlist?: () => void;
  /** Checks promo codes (a general admission event with a paid ticket). Absent: no promo code field. */
  promoApi?: ApiClient | null;
}

/**
 * Runs a press's work once at a time: busy while it runs; a failure is shown and said each time it happens (iOS has
 * no live regions, and a repeat failure leaves the text unchanged).
 */
function usePressWork(failedMessage: string) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    work().then(
      () => setBusy(false),
      () => {
        setBusy(false);
        setFailed(true);
        AccessibilityInfo.announceForAccessibility(failedMessage);
      },
    );
  };
  return { busy, failed, run };
}

/**
 * What the event page's Tickets sheet holds (App v8 E3; EventActionBar, whose sheet has the title), with the fan side's
 * one orange button:
 * - A general admission Sheltüh event: a row per ticket type with its − n + stepper, the promo code and the refund
 *   line, then the all-inclusive total beside Checkout.
 * - Every type sold out: the rows, muted, over the waitlist.
 * - A seated event: its price types and "Choose seats", to the app's seat picker (`onChooseSeats`), or the web's seat
 *   page without one.
 * An external event has no panel: its button in the action bar opens its host's site.
 */
export function BuyBar(props: Props) {
  const { panel } = props;
  // Keyed by the event: another event's panel starts with nothing of this one's (its selection is kept per event in
  // checkout-store).
  const key = props.event.id;
  let body: ReactNode;
  if (panel.kind === "select") body = <SelectPanel key={key} {...props} rows={panel.rows} />;
  else if (panel.kind === "waitlist") body = <WaitlistPanel key={key} {...props} rows={panel.rows} />;
  else body = <SeatedTickets key={key} target={props.target} seated={panel.seated} onOpen={props.onOpen} onChooseSeats={props.onChooseSeats} />;
  return (
    <View testID="buy-panel" style={styles.body}>
      {body}
    </View>
  );
}

/** A general admission event: steppers, the live total and Checkout (or, with no API, a line saying it can't). */
function SelectPanel({ event, rows: fullPriceRows, onCheckout, promoApi = null }: Props & { rows: PanelRow[] }) {
  const palette = usePalette();
  // With a promo code in use every price here is the server's for it, so the rows, limits and totals all follow.
  const box = usePromoCode(promoApi, event);
  const { promo, ticketTypes } = box;
  const { quantities, step } = useSelection({ id: event.id, ticketTypes });
  const rows = promo ? ticketTypes.map((ticket) => panelRow(ticket, ticketTypes)) : fullPriceRows;
  const firstPlus = useRef<PressableInstance>(null);
  const work = usePressWork(OPEN_FAILED_MESSAGE);
  const large = useLargeText();
  const count = chosenCount(quantities);
  const chosen = count > 0;
  const totals = selectionTotals(ticketTypes, quantities);
  const button = checkoutButton(ticketTypes, quantities);
  const freeCapReached = freeTicketsIn(ticketTypes, quantities) >= MAX_FREE_TICKETS_PER_ORDER;

  const press = () => {
    if (!chosen) {
      // Nothing opens: focus goes to the first + there is, and the panel says why.
      focusOn(firstPlus, () => AccessibilityInfo.announceForAccessibility(CHOOSE_FIRST_MESSAGE));
      return;
    }
    if (box.stopsCheckout()) return;
    // The code goes along only when it takes something off these tickets.
    const used = promo && promoDiscountCents(event.ticketTypes, ticketTypes, quantities) > 0 ? { promo } : {};
    if (onCheckout) work.run(() => onCheckout({ ...checkoutSelection(event.id, quantities), ...used }));
  };

  return (
    <>
      <View style={styles.rows}>
        <TicketRows rows={rows} ticketTypes={ticketTypes} quantities={quantities} onStep={step} firstPlusRef={firstPlus} rules="below" />
        {freeCapReached ? (
          <AppText variant="metaS" tone="muted">
            {FREE_TICKETS_LIMIT_TEXT}
          </AppText>
        ) : null}
        {/* App v8 E3: the promo code, then the refund line, before the total. */}
        {promoApi && onCheckout && event.ticketTypes.some((ticket) => ticket.priceCents > 0) ? (
          <PromoCodeField box={box} note={promo && promoNote(promo.code, event.ticketTypes, ticketTypes, quantities)} />
        ) : null}
        <AppText testID="sheet-refund-line" variant="fBodyS" tone="muted">
          {refundLine(event)}
        </AppText>
      </View>
      <View style={[styles.divider, { backgroundColor: palette.surfaceBorder }]} />
      {work.failed ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.centred}>
          {OPEN_FAILED_MESSAGE}
        </AppText>
      ) : null}
      {/* App v8 E3's foot: the total (16 medium) over "2 tickets · incl. fees" (mono), Checkout at the right, 17 under the
          bar's hairline. */}
      <View style={styles.foot}>
        <View testID="sheet-total-row" style={[styles.action, large && styles.actionStacked]}>
          {/* Checkout's name and hint say the total and the fee: hidden here, so they aren't read twice. */}
          <View style={large ? undefined : styles.buttonSlot} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {chosen ? (
              <>
                <AppText variant="fBodyMStrong">{totals.totalCents === 0 ? "Free" : formatAudExact(totals.totalCents)}</AppText>
                <AppText variant="fMono" tone="muted">
                  {`${count} ${count === 1 ? "ticket" : "tickets"} · ${totals.buyerFeeCents > 0 ? "incl. fees" : "no booking fee"}`}
                </AppText>
              </>
            ) : null}
          </View>
          {onCheckout ? (
            <View>
              <Button hug variant="signal" label="Checkout" accessibilityLabel={button.label} hint={button.hint} busy={work.busy} busyLabel="Opening…" onPress={press} />
            </View>
          ) : (
            <AppText variant="bodyS" tone="muted">
              {CHECKOUT_UNAVAILABLE}
            </AppText>
          )}
        </View>
      </View>
    </>
  );
}

const NOT_ON_WAITLIST: WaitlistView = { state: { kind: "not-joined" }, busy: false, error: null };

/** Every type sold out: the rows (each "Sold out") over the waitlist (§5.4). */
function WaitlistPanel({ event, rows, onJoinWaitlist, waitlist = NOT_ON_WAITLIST, onLeaveWaitlist }: Props & { rows: PanelRow[] }) {
  const palette = usePalette();
  return (
    <>
      <TicketRows rows={rows} ticketTypes={event.ticketTypes} quantities={{}} onStep={null} />
      <View style={[styles.divider, { backgroundColor: palette.surfaceBorder }]} />
      {onJoinWaitlist ? (
        <WaitlistAction
          state={waitlist.state}
          busy={waitlist.busy}
          error={waitlist.error}
          onJoin={onJoinWaitlist}
          onLeave={onLeaveWaitlist}
          outcome={waitlist.outcome}
          joinRef={waitlist.joinRef}
        />
      ) : (
        <AppText variant="bodyS" tone="muted" style={styles.centred}>
          {WAITLIST_UNAVAILABLE}
        </AppText>
      )}
    </>
  );
}

/** A seated event: its price types (one heads the panel with its fee line; several are listed), over Choose seats. */
function SeatedTickets({
  target,
  seated,
  onOpen,
  onChooseSeats,
}: {
  target: TicketTarget;
  seated: SeatedPanel;
  onOpen: (target: TicketTarget) => Promise<void>;
  onChooseSeats?: () => void;
}) {
  const palette = usePalette();
  const work = usePressWork(OPEN_FAILED_MESSAGE);
  return (
    <>
      {seated.kind === "single" ? (
        <TierText tier={seated.tier} />
      ) : (
        <>
          <View accessible accessibilityLabel={`Tickets, ${seated.note}`} style={styles.textStack}>
            <AppText variant="itemTitle">Tickets</AppText>
            <AppText variant="metaS" tone="muted">
              {seated.note}
            </AppText>
          </View>
          <TierList tiers={seated.tiers} />
        </>
      )}
      <View style={[styles.divider, { backgroundColor: palette.surfaceBorder }]} />
      {work.failed ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.centred}>
          {OPEN_FAILED_MESSAGE}
        </AppText>
      ) : null}
      <View style={styles.action}>
        <View style={styles.buttonSlot}>
          <Button
            hug
            variant="signal"
            label={target.buttonLabel}
            busy={work.busy}
            busyLabel="Opening…"
            hint={onChooseSeats ? SEAT_PICKER_HINT : "Opens checkout in a browser"}
            onPress={() => (onChooseSeats ? onChooseSeats() : work.run(() => onOpen(target)))}
          />
        </View>
      </View>
    </>
  );
}

/** What a seated tier says, joined for a screen reader: "Stalls, A$24.88, Incl. A$1.88 booking fee". */
function tierLabel(tier: PanelTier): string {
  return [tier.name, tier.price, tier.note].filter(Boolean).join(", ");
}

/** A seated event's lone tier as the panel's heading: its name, the all-inclusive price, then the fee inside it. */
function TierText({ tier }: { tier: PanelTier }) {
  const tone = tier.unavailable ? "muted" : "foreground";
  return (
    <View accessible accessibilityLabel={tierLabel(tier)} style={styles.textStack}>
      <AppText variant="itemTitle" tone={tone}>
        {tier.name}
      </AppText>
      <AppText variant="metaM" tone={tone}>
        {tier.price}
      </AppText>
      {tier.note ? (
        <AppText variant="metaS" tone="muted">
          {tier.note}
        </AppText>
      ) : null}
    </View>
  );
}

/** A seated event's tiers, a row each (name and note left, price right; stacked at large text). */
function TierList({ tiers }: { tiers: PanelTier[] }) {
  const palette = usePalette();
  const large = useLargeText();
  const { height } = useWindowDimensions();
  return (
    <ScrollView style={{ maxHeight: height * LIST_MAX_SHARE }}>
      {tiers.map((tier) => {
        const tone = tier.unavailable ? "muted" : "foreground";
        return (
          <View
            key={tier.id}
            accessible
            accessibilityLabel={tierLabel(tier)}
            style={[styles.tierRow, large && styles.tierRowStacked, { borderTopColor: palette.surfaceBorder }]}
          >
            <View style={[styles.textStack, !large && styles.tierText]}>
              <AppText variant="itemTitle" tone={tone}>
                {tier.name}
              </AppText>
              {tier.note ? (
                <AppText variant="metaS" tone="muted">
                  {tier.note}
                </AppText>
              ) : null}
            </View>
            <AppText variant="metaM" tone={tone}>
              {tier.price}
            </AppText>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { rowGap: space(1.5) },
  textStack: { rowGap: 2 },
  rows: { rowGap: space(1) },
  tierRow: { flexDirection: "row", alignItems: "flex-start", columnGap: space(1.5), paddingVertical: space(1.5), borderTopWidth: 1 },
  tierRowStacked: { flexDirection: "column", rowGap: space(0.5) },
  tierText: { flex: 1 },
  // Edge to edge across the sheet.
  divider: { height: 1, marginHorizontal: -space(2) },
  centred: { textAlign: "center" },
  foot: { paddingTop: 5 },
  action: { flexDirection: "row", alignItems: "center", columnGap: space(1.5) },
  // At large text: the total, then Checkout under it, so the total never splits.
  actionStacked: { flexDirection: "column", alignItems: "flex-start", rowGap: space(1) },
  buttonSlot: { flex: 1 },
});
