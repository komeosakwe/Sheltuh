/**
 * The app's only door to the web repo's code (eslint.config.js enforces it; mobile/shared-modules.json lists
 * what may come through, and the web's tests/shared-with-mobile.test.ts keeps those files free of React, Next,
 * Node and server code). Metro resolves `@/…` to `../…` (tsconfig.json paths, metro.config.js watchFolders).
 * lib/api/types.ts and lib/api/public-events.ts are types only: nothing of them runs on the phone (lib/api/types.ts'
 * constants come through as types, for `typeof` checks that the app's own copies match).
 */
export type {
  AccountDeletionMode,
  AccountDeletionRequestErrorCode,
  AccountDeletionRequestState,
  AccountDeletionState,
  AdminEventRecord,
  AustralianTimeZone,
  CheckInInput,
  CheckInLogEntry,
  CheckInOutcome,
  CheckInResult,
  CheckInSummary,
  CheckInTicket,
  DeleteAccountErrorCode,
  DeleteAccountInput,
  ExternalGoingSummary,
  FavouriteEvent,
  FavouriteIds,
  FavouriteState,
  FollowingIds,
  FollowStatus,
  GoingSummary,
  MAX_UNDO_REASON_LENGTH,
  MIN_UNDO_REASON_LENGTH,
  OrganiserEventFilter,
  OrganiserEventSummary,
  OrganiserEventSummaryPage,
  OrganiserRecord,
  OrganiserSocialLinks,
  Paginated,
  PublicOrganiserProfile,
  StateCode,
  TicketingMode,
  TicketSeat,
  UndoCheckInInput,
  UndoCheckInOutcome,
  UndoCheckInResult,
  VenueLocation,
  ViewSource,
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
  formatDayTime,
  formatEventDateKey,
  formatEventDateShort,
  formatEventDateTimeRange,
  formatEventPageLastEntry,
  formatEventPageWhen,
  formatEventTime,
  formatLongWeekdayDate,
  formatMessageTime,
  zoneSuffix,
} from "@/lib/format";
export { localToUtcIso, PLATFORM_TIME_ZONE, zoneLabel } from "@/lib/time-zones";
export { EVENT_CATEGORIES, type EventCategory, type EventPoster, type PosterPattern, type SheltuhEvent, type TicketType } from "@/lib/types";
export { adaptPublicEvent } from "@/lib/live/adapt";
export { calculateOrderSummary } from "@/lib/fees";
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
export { admitsOf, groupSavingLabel, groupTicketsLabel } from "@/lib/ticket-groups";
export { isLow, opensWhenText, ownLimitHint } from "@/lib/ticket-limits";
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
export {
  ACCOUNT_DELETION_LOG_DAYS,
  CHECK_IN_LOG_MONTHS,
  RESOLVED_REPORT_YEARS,
  UNACCEPTED_TRANSFER_DAYS,
  USERNAME_HOLD_DAYS,
} from "@/lib/retention";
export {
  DELETE_ACCOUNT_CONFIRM,
  DELETED_WITH_ACCOUNT,
  deletedWithAccount,
  deletedWithHostAccount,
  HOST_DELETION_DAYS,
  HOST_KEPT_ITEM,
  KEPT_AFTER_DELETION,
  keptAfterDeletion,
  ORGANISER_APPLICATION_ITEM,
  RECENT_SIGN_IN_MINUTES,
} from "@/lib/account-deletion";
export { SUPPORT_EMAIL } from "@/lib/contact";
