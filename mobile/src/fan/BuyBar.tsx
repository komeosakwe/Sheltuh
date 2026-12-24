import { createContext, useContext, useRef, useState, type ReactNode, type Ref } from "react";
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type PressableInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatAudExact, FREE_TICKETS_LIMIT_TEXT, freeTicketsIn, MAX_FREE_TICKETS_PER_ORDER, promoDiscountCents, promoNote, type SheltuhEvent } from "~/shared";
import type { ApiClient } from "~/api/client";
import { usePalette } from "~/theme/palette";
import { radius, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { focusOn } from "~/ui/announce";
import { Button } from "~/ui/Button";
import { Icon } from "~/ui/Icon";
import type { TicketTarget } from "./checkout-link";
import { checkoutLook } from "./checkout/options";
import {
  CHOOSE_AGAIN_ON_WEB,
  CHOOSE_FIRST_MESSAGE,
  checkoutButton,
  checkoutSelection,
  chosenCount,
  feeInclusionLine,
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
/** The chevron's name; its expanded state says whether the ticket details show. */
export const DETAILS_TOGGLE_LABEL = "Ticket details";
/** The panel's heading, as a screen reader says it (it shows "Tickets"). */
export const PANEL_HEADING_LABEL = "Buy tickets";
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
  panel: TicketPanel | null;
  /** An external event's button (its host's site) and a seated event's (Choose seats): opens `target`. */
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
  /** Checks promo codes (the Tickets sheet of a general admission event with a paid ticket). Absent: no promo code field. */
  promoApi?: ApiClient | null;
  /**
   * Inside the action bar's Tickets sheet (App v8 E3; EventActionBar): the panel's content alone, always expanded,
   * with no card, no "Tickets" head (the sheet's title) and no chevron.
   */
  inSheet?: boolean;
}

/** Whether the panel is in the Tickets sheet (BuyBar `inSheet`). */
const InSheet = createContext(false);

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
 * The event page's buy panel (docs/design/app-fan-b4.md §5.3, over docs/design/app-fan-b1.md §6.3): a dark `card`
 * panel at the bottom, laid out below the page (never over it), with the fan side's one orange button.
 * - A general admission Sheltüh event: a row per ticket type with its − n + stepper, then Checkout carrying the live
 *   all-inclusive total ("Checkout · A$51.88"), the booking fee stated once above it. While Checkout opens the web's
 *   checkout (checkoutLook.opensWeb), it's plain "Checkout" with "You’ll choose tickets again on sheltuh.com.au." under it.
 * - Every type sold out: the rows, muted, over the waitlist.
 * - A seated event: B1's read-only panel and "Choose seats", to the app's seat picker (`onChooseSeats`), or the web's
 *   seat page without one.
 * - An external event: the button alone, to its host's site.
 *
 * The chevron collapses the details to the button alone.
 */
export function BuyBar(props: Props) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const { panel } = props;
  // Keyed by the event: another event's panel starts expanded, with nothing of this one's (its selection is kept
  // per event in checkout-store).
  const key = props.event.id;
  let body: ReactNode;
  if (panel?.kind === "select") body = <SelectPanel key={key} {...props} rows={panel.rows} />;
  else if (panel?.kind === "waitlist") body = <WaitlistPanel key={key} {...props} rows={panel.rows} />;
  else {
    const seated = panel?.kind === "seated" ? panel.seated : null;
    body = <OpenPanel key={key} target={props.target} seated={seated} onOpen={props.onOpen} onChooseSeats={seated ? props.onChooseSeats : undefined} />;
  }
  if (props.inSheet) {
    return (
      <InSheet.Provider value>
        <View testID="buy-panel" style={styles.sheetBody}>
          {body}
        </View>
      </InSheet.Provider>
    );
  }
  return (
    <View style={[styles.strip, { backgroundColor: palette.background, paddingBottom: insets.bottom + space(1.5) }]}>
      <View testID="buy-panel" style={[styles.card, { backgroundColor: palette.card, borderColor: palette.surfaceBorder }]}>
        {body}
      </View>
    </View>
  );
}

/**
 * The chevron and whether the details show. Collapsing or expanding moves the chevron (head row ↔ the button's row),
 * which remounts it, so screen-reader focus is put back on it once it has moved.
 */
function useDetails() {
  const inSheet = useContext(InSheet);
  const [shownExpanded, setExpanded] = useState(true);
  const expanded = inSheet || shownExpanded;
  const ref = useRef<PressableInstance>(null);
  const toggle = inSheet ? null : (
    <DetailsToggle
      ref={ref}
      expanded={expanded}
      onPress={() => {
        setExpanded((was) => !was);
        focusOn(ref);
      }}
    />
  );
  return { expanded, setExpanded, toggle };
}

/** The panel's head row: "Tickets" (a heading, said "Buy tickets") and the chevron. */
function Head({ toggle }: { toggle: ReactNode }) {
  if (useContext(InSheet)) return null;
  return (
    <View style={styles.headRow}>
      <AppText variant="itemTitle" accessibilityRole="header" accessibilityLabel={PANEL_HEADING_LABEL} style={styles.headTitle}>
        Tickets
      </AppText>
      {toggle}
    </View>
  );
}

/** A general admission event: steppers, the live total and Checkout (or, with no API, a line saying it can't). */
function SelectPanel({ event, rows: fullPriceRows, onCheckout, promoApi = null }: Props & { rows: PanelRow[] }) {
  const palette = usePalette();
  const { expanded, setExpanded, toggle } = useDetails();
  // With a promo code in use every price here is the server's for it, so the rows, limits and totals all follow.
  const box = usePromoCode(promoApi, event);
  const { promo, ticketTypes } = box;
  const { quantities, step } = useSelection({ id: event.id, ticketTypes });
  const rows = promo ? ticketTypes.map((ticket) => panelRow(ticket, ticketTypes)) : fullPriceRows;
  const firstPlus = useRef<PressableInstance>(null);
  const work = usePressWork(OPEN_FAILED_MESSAGE);
  const inSheet = useContext(InSheet);
  const large = useLargeText();
  const count = chosenCount(quantities);
  const chosen = count > 0;
  const totals = selectionTotals(ticketTypes, quantities);
  const button = checkoutButton(ticketTypes, quantities);
  const freeCapReached = freeTicketsIn(ticketTypes, quantities) >= MAX_FREE_TICKETS_PER_ORDER;

  const press = () => {
    if (!chosen) {
      // Nothing opens: focus goes to the first + there is, and the panel says why.
      setExpanded(true);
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
      {expanded ? (
        <>
          <Head toggle={toggle} />
          <View style={styles.rows}>
            <TicketRows rows={rows} ticketTypes={ticketTypes} quantities={quantities} onStep={step} firstPlusRef={firstPlus} rules={inSheet ? "below" : "above"} />
            {freeCapReached ? (
              <AppText variant="metaS" tone="muted">
                {FREE_TICKETS_LIMIT_TEXT}
              </AppText>
            ) : null}
            {/* App v8 E3: the promo code, then the refund line, before the total. */}
            {inSheet && promoApi && onCheckout && event.ticketTypes.some((ticket) => ticket.priceCents > 0) ? (
              <PromoCodeField box={box} note={promo && promoNote(promo.code, event.ticketTypes, ticketTypes, quantities)} />
            ) : null}
            {inSheet ? (
              <AppText testID="sheet-refund-line" variant="fBodyS" tone="muted">
                {refundLine(event)}
              </AppText>
            ) : null}
          </View>
          <View style={[styles.divider, { backgroundColor: palette.surfaceBorder }]} />
        </>
      ) : null}
      {work.failed ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.centred}>
          {OPEN_FAILED_MESSAGE}
        </AppText>
      ) : null}
      {inSheet ? (
        // App v8 E3's foot: the total (16 medium) over "2 tickets · incl. fees" (mono), Checkout at the right, 17 under
        // the bar's hairline.
        <View style={[styles.checkout, styles.sheetFoot]}>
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
                <Button
                  hug
                  variant="signal"
                  label="Checkout"
                  accessibilityLabel={button.label}
                  hint={button.hint}
                  busy={work.busy}
                  busyLabel="Opening…"
                  onPress={press}
                />
              </View>
            ) : (
              <AppText variant="bodyS" tone="muted">
                {CHECKOUT_UNAVAILABLE}
              </AppText>
            )}
          </View>
          {onCheckout && checkoutLook.opensWeb ? (
            <AppText variant="metaS" tone="muted">
              {CHOOSE_AGAIN_ON_WEB}
            </AppText>
          ) : null}
        </View>
      ) : (
        <View style={styles.checkout}>
          {expanded && chosen ? (
            // The button's hint says it: hidden here, so it isn't read twice.
            <AppText variant="metaS" tone="muted" style={styles.centred} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              {feeInclusionLine(totals)}
            </AppText>
          ) : null}
          <View style={styles.action}>
            <View style={styles.buttonSlot}>
              {onCheckout ? (
                <Button variant="signal" label={button.label} hint={button.hint} busy={work.busy} busyLabel="Opening…" onPress={press} />
              ) : (
                <AppText variant="bodyS" tone="muted" style={styles.centred}>
                  {CHECKOUT_UNAVAILABLE}
                </AppText>
              )}
            </View>
            {expanded ? null : toggle}
          </View>
          {onCheckout && checkoutLook.opensWeb ? (
            <AppText variant="metaS" tone="muted" style={styles.centred}>
              {CHOOSE_AGAIN_ON_WEB}
            </AppText>
          ) : null}
        </View>
      )}
    </>
  );
}

const NOT_ON_WAITLIST: WaitlistView = { state: { kind: "not-joined" }, busy: false, error: null };

/** Every type sold out: the rows (each "Sold out") over the waitlist (§5.4). */
function WaitlistPanel({ event, rows, onJoinWaitlist, waitlist = NOT_ON_WAITLIST, onLeaveWaitlist }: Props & { rows: PanelRow[] }) {
  const palette = usePalette();
  const { expanded, toggle } = useDetails();
  return (
    <>
      {expanded ? (
        <>
          <Head toggle={toggle} />
          <TicketRows rows={rows} ticketTypes={event.ticketTypes} quantities={{}} onStep={null} />
          <View style={[styles.divider, { backgroundColor: palette.surfaceBorder }]} />
        </>
      ) : null}
      <View style={styles.action}>
        <View style={styles.buttonSlot}>
          {onJoinWaitlist ? (
            <WaitlistAction
              state={waitlist.state}
              busy={waitlist.busy}
              error={waitlist.error}
              onJoin={onJoinWaitlist}
              onLeave={onLeaveWaitlist}
              compact={!expanded}
              outcome={waitlist.outcome}
              joinRef={waitlist.joinRef}
            />
          ) : (
            <AppText variant="bodyS" tone="muted" style={styles.centred}>
              {WAITLIST_UNAVAILABLE}
            </AppText>
          )}
        </View>
        {expanded ? null : toggle}
      </View>
    </>
  );
}

/**
 * An external event (the button alone) or a seated one (B1's panel, docs/design/app-fan-b1.md §6.3: one tier heads it
 * with its fee line; several are listed under "Tickets"): the button opens the host's site or the seat page.
 */
function OpenPanel({
  target,
  seated,
  onOpen,
  onChooseSeats,
}: {
  target: TicketTarget;
  seated: SeatedPanel | null;
  onOpen: (target: TicketTarget) => Promise<void>;
  onChooseSeats?: () => void;
}) {
  const palette = usePalette();
  const details = useDetails();
  const { expanded } = details;
  const work = usePressWork(OPEN_FAILED_MESSAGE);
  const toggle = seated ? details.toggle : null;
  return (
    <>
      {seated && expanded ? (
        <>
          <View style={styles.head}>
            <View style={styles.headText}>
              {seated.kind === "single" ? (
                <TierText tier={seated.tier} />
              ) : (
                <View accessible accessibilityLabel={`Tickets, ${seated.note}`} style={styles.textStack}>
                  <AppText variant="itemTitle">Tickets</AppText>
                  <AppText variant="metaS" tone="muted">
                    {seated.note}
                  </AppText>
                </View>
              )}
            </View>
            {toggle}
          </View>
          {seated.kind === "list" ? <TierList tiers={seated.tiers} /> : null}
          <View style={[styles.divider, { backgroundColor: palette.surfaceBorder }]} />
        </>
      ) : null}
      {work.failed ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.centred}>
          {OPEN_FAILED_MESSAGE}
        </AppText>
      ) : null}
      {target.kind === "external" ? (
        // Said before the button, so leaving Sheltüh for another site (Ticketmaster, Humanitix) is never a surprise.
        <AppText variant="metaS" tone="muted" style={styles.centred} testID="external-site-note">
          {`Tickets are sold on ${target.site}.`}
        </AppText>
      ) : null}
      <View style={styles.action}>
        <View style={styles.buttonSlot}>
          <Button
            hug
            variant="signal"
            label={target.buttonLabel}
            icon={target.kind === "external" ? "external" : undefined}
            busy={work.busy}
            busyLabel="Opening…"
            hint={target.kind === "external" ? `Opens ${target.site} in a browser` : onChooseSeats ? SEAT_PICKER_HINT : "Opens checkout in a browser"}
            onPress={() => (onChooseSeats ? onChooseSeats() : work.run(() => onOpen(target)))}
          />
        </View>
        {seated && !expanded ? toggle : null}
      </View>
    </>
  );
}

/** The chevron: down while the details show (hides them), up while they're hidden (shows them). */
function DetailsToggle({ expanded, onPress, ref }: { expanded: boolean; onPress: () => void; ref?: Ref<PressableInstance> }) {
  const palette = usePalette();
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={DETAILS_TOGGLE_LABEL}
      accessibilityState={{ expanded }}
      onPress={onPress}
      style={({ pressed }) => [styles.toggle, { borderColor: palette.surfaceBorder }, pressed && { backgroundColor: palette.hover }]}
    >
      <View style={expanded ? null : styles.flipped}>
        <Icon name="chevronDown" color={palette.foreground} />
      </View>
    </Pressable>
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
  sheetBody: { rowGap: space(1.5) },
  strip: { paddingTop: space(1), paddingHorizontal: space(2) },
  card: { width: "100%", maxWidth: 560, alignSelf: "center", borderWidth: 1, borderRadius: radius.card, padding: space(2), rowGap: space(1.5) },
  headRow: { flexDirection: "row", alignItems: "center", minHeight: TARGET_MIN, columnGap: space(1.5) },
  headTitle: { flex: 1 },
  head: { flexDirection: "row", alignItems: "flex-start", columnGap: space(1.5) },
  headText: { flex: 1 },
  textStack: { rowGap: 2 },
  rows: { rowGap: space(1) },
  toggle: { width: TARGET_MIN, height: TARGET_MIN, borderRadius: TARGET_MIN / 2, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  flipped: { transform: [{ rotate: "180deg" }] },
  tierRow: { flexDirection: "row", alignItems: "flex-start", columnGap: space(1.5), paddingVertical: space(1.5), borderTopWidth: 1 },
  tierRowStacked: { flexDirection: "column", rowGap: space(0.5) },
  tierText: { flex: 1 },
  // Edge to edge across the card, as B1's line between the ticket and the button.
  divider: { height: 1, marginHorizontal: -space(2) },
  centred: { textAlign: "center" },
  checkout: { rowGap: space(0.5) },
  sheetFoot: { paddingTop: 5 },
  action: { flexDirection: "row", alignItems: "center", columnGap: space(1.5) },
  // At large text: the total, then Checkout under it, so the total never splits.
  actionStacked: { flexDirection: "column", alignItems: "flex-start", rowGap: space(1) },
  buttonSlot: { flex: 1 },
});
