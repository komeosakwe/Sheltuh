/**
 * The app's only door to the web repo's code (eslint.config.js enforces it; mobile/shared-modules.json lists
 * what may come through, and the web's tests/shared-with-mobile.test.ts keeps those files free of React, Next,
 * Node and server code). Metro resolves `@/…` to `../…` (tsconfig.json paths, metro.config.js watchFolders).
 * lib/api/types.ts and lib/api/public-events.ts are types only: nothing of them runs on the phone (lib/api/types.ts'
 * constants come through as types, for `typeof` checks that the app's own copies match).
 */
export type {
  AdminEventRecord,
  AustralianTimeZone,
  CancelOrderResult,
  CheckInInput,
  CheckInLogEntry,
  CheckInOutcome,
  CheckInResult,
  CheckInSummary,
  CheckInTicket,
  CheckoutClosedReason,
  CheckoutErrorCode,
  CheckoutPaymentUi,
  CheckoutResult,
  CheckoutSeatsInput,
  CustomerOrder,
  CustomerOrderLookup,
  CustomerTicket,
  ExternalGoingSummary,
  FavouriteEvent,
  FavouriteIds,
  FavouriteState,
  FollowingIds,
  FollowStatus,
  GoingSummary,
  JoinWaitlistResult,
  MAX_UNDO_REASON_LENGTH,
  MIN_UNDO_REASON_LENGTH,
  MyTicketItem,
  MyTicketOrderItem,
  MyTicketReceivedItem,
  MyTicketSection,
  MyTicketsPage,
  OrderPaymentLine,
  OrderPaymentLookup,
  OrderPaymentSheet,
  OrderPaymentSummary,
  OrganiserEventFilter,
  OrganiserEventSummary,
  OrganiserEventSummaryPage,
  OrganiserRecord,
  OrganiserSocialLinks,
  Paginated,
  PublicOrganiserProfile,
  ReceivedTicket,
  StateCode,
  TicketGroup,
  TicketingMode,
  TicketSeat,
  UndoCheckInInput,
  UndoCheckInOutcome,
  UndoCheckInResult,
  VenueLocation,
  ViewSource,
  WaitlistStatus,
} from "@/lib/api/types";
export type { ListPublicEventsParams, PublicEvent, PublicTicketType } from "@/lib/api/public-events";
export { parseTicketCode, ticketQrPayload, TICKET_CODE_PATTERN, TICKET_QR_PREFIX } from "@/lib/ticket-code";
export { DOOR_TIMING } from "@/lib/check-in/timing";
export {
  classifyDecode,
  isInsideReticle,
  RETICLE_MIN_RATIO,
  RETICLE_RATIO,
  SameCodeFilter,
  type DecodedScan,
  type DetectedBox,
} from "@/lib/check-in/frame-dedupe";
export { normaliseTypedCode } from "@/lib/check-in/manual-code";
export { isKnownOutcome, toneOf, type DoorResult, type DoorScan, type DoorTone, type UnverifiedReason } from "@/lib/check-in/door-outcome";
export { UnresolvedScans } from "@/lib/check-in/unresolved-scans";
export {
  canRetry,
  checkedInPercent,
  formatCheckedInAt,
  ownScanNote,
  recentRow,
  relativeAgo,
  resultAnnouncement,
  undoAbout,
  UNVERIFIED_DETAIL,
  UNVERIFIED_SPOKEN,
  type UndoTarget,
} from "@/lib/check-in/door-words";
export { formatSeatLine, speakSeatLine } from "@/lib/seating/format";
export {
  eventZone,
  formatAud,
  formatAudExact,
  formatDayTime,
  formatEventDateKey,
  formatEventDateShort,
  formatEventDateTimeRange,
  formatEventPageLastEntry,
  formatEventPageWhen,
  formatEventTime,
  formatEventWhen,
  formatLongWeekdayDate,
  formatMessageTime,
  zoneSuffix,
} from "@/lib/format";
export { localToUtcIso, PLATFORM_TIME_ZONE, zoneLabel } from "@/lib/time-zones";
export { EVENT_CATEGORIES, type EventCategory, type EventPoster, type PosterPattern, type SheltuhEvent, type TicketType } from "@/lib/types";
export { adaptPublicEvent } from "@/lib/live/adapt";
export { assignPoster } from "@/lib/live/assign-poster";
export {
  calculateBookingFeeCents,
  calculateOrderSummary,
  describeBookingFeeNote,
  sumOrderSummaries,
  type OrderSummary,
} from "@/lib/fees";
export {
  EXTERNAL_NO_PRICE_LABEL,
  externalProviderLabel,
  formatCardPriceLabel,
  formatFeedPriceParts,
  formatTicketHeadline,
  getMinBuyerTotalCents,
  getTicketBuyerTotalCents,
  isFreeEvent,
  isSoldOut,
  startingPrice,
} from "@/lib/pricing";
export { URL_DISALLOWED } from "@/lib/ticketing";
export { goesToSeatPage, quickBuyHref, quickBuyLabel, type QuickBuyLabel } from "@/lib/quick-buy";
export { isSafeTicketUrl, organiserPageLink, publicEventUrl } from "@/lib/event-url";
export { parseTrackingRef } from "@/lib/tracking-ref";
export { DEFAULT_REFUND_POLICY, refundPolicySummary, refundTermsLine, REFUND_ACL_STATEMENT } from "@/lib/refund-policy";
export {
  admitsOf,
  groupOfLabel,
  groupPositionLabel,
  groupSavingLabel,
  groupsIn,
  groupTicketsLabel,
  isGroupTicket,
  peopleFor,
  ticketNameWithGroup,
} from "@/lib/ticket-groups";
export {
  FREE_TICKETS_LIMIT_TEXT,
  freeTicketsIn,
  isLow,
  MAX_PEOPLE_PER_TYPE,
  MAX_QUANTITY_PER_TYPE,
  opensWhenText,
  ownLimit,
  ownLimitHint,
  remainingUnits,
  stepperLimit,
  type Quantities,
  type StepperLimit,
} from "@/lib/ticket-limits";
export { CHECKOUT_PAY_MINUTES, MAX_FREE_TICKETS_PER_ORDER } from "@/lib/checkout-window";
export {
  clockOffsetMs,
  COUNTDOWN_TIME_UP_ANNOUNCEMENT,
  COUNTDOWN_URGENT_MS,
  countdownAnnouncement,
  formatCountdown,
  isCountdownUrgent,
  localDeadline,
  msUntilNextSecond,
} from "@/lib/checkout-countdown";
export {
  canonicalBasket,
  CHECKOUT_KEY_TTL_MS,
  createCheckoutAttempts,
  IN_PROGRESS_RETRY,
  type CheckoutApiFailure,
  type CheckoutAttemptDeps,
  type CheckoutAttempts,
} from "@/lib/checkout-attempt-runner";
export {
  CHECKOUT_CLOSED_LABEL,
  CHECKOUT_TIME_UP_TITLE,
  CHECKOUT_UNAVAILABLE_BODY,
  CHECKOUT_UNCONFIRMED_BODY,
  CHECKOUT_UNCONFIRMED_TITLE,
  checkoutClosedBody,
  checkoutSoldOutBody,
  checkoutSoldOutLabel,
  checkoutTimeUpBody,
  formatHoldDeadline,
} from "@/lib/checkout-pay";
export { BUYER_NAME_MAX, buyerNameError, DETAILS_NOTICE } from "@/lib/buyer-details";
export {
  QR_LOGO_CLEAR_MODULES,
  QR_LOGO_MARK_MODULES,
  QR_QUIET_ZONE_MODULES,
  ticketQrLabel,
  ticketQrSvgPath,
  ticketQrSymbol,
  type QrSquare,
  type TicketQrSymbol,
} from "@/lib/ticket-qr";
export { eventPlaceName, venueLines } from "@/lib/place";
export { appleMapsHref, directionsHref, googlePlaceHref } from "@/lib/maps";
export { formatRuns, type TextRun } from "@/lib/formatted-text";
export { initialsFor } from "@/lib/initials";
export {
  cardState,
  cardWhenParts,
  cardWhereLabel,
  categoryLabel,
  hasEnded,
  type CardState,
} from "@/lib/event-labels";
export {
  ALL_ZONES,
  dateKeyPlusDays,
  isOnDate,
  isOpenThisWeekend,
  isTonight,
  latestWeekendEnd,
  matchesPricing,
  UNDER_PRICE_CENTS,
  zonedEndOfDay,
  type ScenePricingFilter,
} from "@/lib/event-filters";
export { emailError, passwordError, PASSWORD_RULES } from "@/lib/auth/password-rules";
export { isOAuthProvider, OAUTH_PROVIDERS, parseAuthProviders, type OAuthProvider } from "@/lib/auth/oauth-providers";
