/**
 * The app's only door to the web repo's code (eslint.config.js enforces it; mobile/shared-modules.json lists
 * what may come through, and the web's tests/shared-with-mobile.test.ts keeps those files free of React, Next,
 * Node and server code). Metro resolves `@/…` to `../…` (tsconfig.json paths, metro.config.js watchFolders).
 * lib/api/types.ts and lib/api/public-events.ts are types only: nothing of them runs on the phone (lib/api/types.ts'
 * constants come through as types, for `typeof` checks that the app's own copies match). lib/near-storage.ts is listed
 * only because lib/location.ts runs its parseNearParam: its browser-storage functions aren't for the app.
 */
export type {
  AdminEventRecord,
  AustralianTimeZone,
  CheckInInput,
  CheckInLogEntry,
  CheckInOutcome,
  CheckInResult,
  CheckInSummary,
  CheckInTicket,
  EventInput,
  EventRecord,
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
  PlaceDetails,
  PlacesAutocompleteResponse,
  PlaceSuggestion,
  PublicOrganiserProfile,
  PublishEventConflictCode,
  PublishEventResponse,
  StateCode,
  TicketingMode,
  TicketSeat,
  TicketTypeInput,
  UndoCheckInInput,
  UndoCheckInOutcome,
  UndoCheckInResult,
  VenueLocation,
  VenueLocationInput,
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
export {
  admitsPatch,
  cleanTicketType,
  draftErrors,
  EDITOR_STEPS,
  errorFieldLabel,
  EXTERNAL_PRICE_FROM_MESSAGE,
  formKeyedFieldErrors,
  GROUP_NEEDS_PRICE,
  GROUP_NEEDS_WHOLE_GROUPS,
  GROUP_PRESET_SIZE,
  groupDisabledReason,
  groupSizeOptions,
  groupTicketPreset,
  LOCATION_REQUIRED_TEXT,
  MAX_TICKET_DESCRIPTION_LENGTH,
  parseExternalPriceFrom,
  PLATFORM_FREE_ONLY,
  stepOfErrorKey,
  type DraftCheckInput,
  type EditorStep,
  type VenuePlace,
  type VenueResolution,
} from "@/lib/event-draft";
export { draftToPreviewEvent, type PreviewDraft, type PreviewMissing } from "@/lib/event-preview";
export {
  beforeYouGoErrorsAfterRemove,
  beforeYouGoItems,
  emptyBeforeYouGoRow,
  firstBeforeYouGoError,
  initialBeforeYouGoRows,
  withoutBeforeYouGoError,
  type BeforeYouGoRow,
  type BeforeYouGoRowErrors,
} from "@/lib/before-you-go-rows";
export {
  BEFORE_YOU_GO_LABEL_MAX_LENGTH,
  BEFORE_YOU_GO_MAX_ITEMS,
  BEFORE_YOU_GO_SUGGESTED_LABELS,
  BEFORE_YOU_GO_TITLE,
  BEFORE_YOU_GO_VALUE_MAX_LENGTH,
  normaliseBeforeYouGo,
  validateBeforeYouGo,
  type BeforeYouGoItem,
  type BeforeYouGoPart,
  type BeforeYouGoRowError,
} from "@/lib/before-you-go";
export { containsEmailAddress, containsWebAddress } from "@/lib/contact-detail";
export { normaliseTicketNote, TICKET_NOTE_LABEL, TICKET_NOTE_MAX_LENGTH, ticketNoteLength, validateTicketNote } from "@/lib/ticket-note";
export {
  lastEntryInput,
  lastEntryNeedsDate,
  lastEntryProblem,
  resolveLastEntry,
  type LastEntryTyped,
  type LocalDateTimeInput,
} from "@/lib/last-entry";
export {
  didYouMean,
  findLocality,
  isBareCityCentre,
  isPinNearLocality,
  nearestLocality,
  parseNearParam,
  sameNameElsewhere,
  suggestLocalities,
  type Locality,
} from "@/lib/location";
export { isOAuthProvider, OAUTH_PROVIDERS, parseAuthProviders, type OAuthProvider } from "@/lib/auth/oauth-providers";
