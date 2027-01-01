/**
 * The app's only door to the web repo's code (eslint.config.js enforces it; mobile/shared-modules.json lists
 * what may come through, and the web's tests/shared-with-mobile.test.ts keeps those files free of React, Next,
 * Node and server code). Metro resolves `@/…` to `../…` (tsconfig.json paths, metro.config.js watchFolders).
 * lib/api/types.ts and lib/api/public-events.ts are types only: nothing of them runs on the phone (lib/api/types.ts'
 * constants come through as types, for `typeof` checks that the app's own copies match). lib/near-storage.ts is listed
 * only because lib/location.ts runs its parseNearParam: its browser-storage functions aren't for the app.
 */
export type {
  AccountDeletionMode,
  AccountDeletionRequestErrorCode,
  AccountDeletionRequestState,
  AccountDeletionState,
  AdminEventRecord,
  AustralianTimeZone,
  BlockInput,
  AccountSummary,
  BlockRecord,
  CancelOrderResult,
  CheckInInput,
  CheckInLogEntry,
  CheckInOutcome,
  CheckInResult,
  CheckInSummary,
  BeenToItem,
  CheckInTicket,
  CheckoutClosedReason,
  CheckoutErrorCode,
  CheckoutPaymentUi,
  CheckoutResult,
  CheckoutSeatsInput,
  CustomerOrder,
  CustomerOrderLookup,
  CustomerTicket,
  CustomerTicketOffer,
  DeleteAccountErrorCode,
  DeleteAccountInput,
  EventInput,
  EventRecord,
  ExternalGoingSummary,
  FavouriteEvent,
  FavouriteIds,
  FavouriteState,
  FollowedOrganiser,
  FollowingIds,
  FollowMember,
  FollowStatus,
  GoingAttendee,
  GoingSummary,
  JoinWaitlistResult,
  MAX_UNDO_REASON_LENGTH,
  MemberFollow,
  MemberPrivacy,
  MemberPrivacyInput,
  MemberProfile,
  MemberSocialCounts,
  MIN_UNDO_REASON_LENGTH,
  MyExternalGoing,
  MyGoingStatus,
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
  PlaceDetails,
  PlacesAutocompleteResponse,
  PlaceSuggestion,
  ProfileExtras,
  PromoCodeLookup,
  ProfileInput,
  ProfilePatchInput,
  ProfileRecord,
  PublicOrganiserProfile,
  PublishEventConflictCode,
  PublishEventResponse,
  ReceivedTicket,
  EventReportInput,
  EventReportReason,
  EventChatJoinBlocked,
  EventChatMe,
  EventChatMessage,
  EventChatMessagePage,
  EventChatMuteInput,
  EventChatMuteResult,
  EventChatReportInput,
  EventChatSender,
  EventChatSettings,
  EventChatState,
  EventAlbumAddInput,
  EventAlbumPage,
  EventAlbumSettings,
  EventAlbumSummary,
  EventAlbumUpload,
  EventAlbumUploadInput,
  EventPhoto,
  EventPhotoDownload,
  EventPhotoModerationInput,
  EventPhotoReportInput,
  EventPhotoUploader,
  PhotoReportReason,
  ReportInput,
  ReportReason,
  ReportReceipt,
  StateCode,
  TicketGroup,
  TicketingMode,
  TicketSeat,
  TicketTypeInput,
  UndoCheckInInput,
  UndoCheckInOutcome,
  UndoCheckInResult,
  VenueLocation,
  VenueLocationInput,
  ViewSource,
  WaitlistStatus,
  TicketTransferCancelled,
  TicketTransferCreated,
  TicketTransferErrorCode,
  TicketTransferInput,
} from "@/lib/api/types";
export { EVENT_PHOTO_REPORT_REASONS, EVENT_REPORT_REASONS } from "@/lib/api/types";
export { MAX_MEMBER_INTERESTS, MAX_PROFILE_LINKS, MEMBER_INTERESTS, type MemberInterest } from "@/lib/member-profile-extras";
export type { ListPublicEventsParams, PublicEvent, PublicTicketType } from "@/lib/api/public-events";
export { parseTicketCode, ticketQrPayload, TICKET_CODE_PATTERN, TICKET_QR_PREFIX } from "@/lib/ticket-code";
export { DOOR_TIMING } from "@/lib/check-in/timing";
export { FEW_SCANNED_MEANS, fewScannedAtDoor, fewScannedNotice } from "@/lib/check-in/low-scans";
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
  formatDayMonth,
  formatDayTime,
  formatDayWithYear,
  formatEventDateKey,
  formatEventDateShort,
  formatEventDateTimeRange,
  formatEventPageLastEntry,
  formatEventPageWhen,
  formatEventTime,
  formatEventWeekday,
  formatEventWhen,
  formatLongDate,
  formatLongDateAfterDays,
  formatLongWeekdayDate,
  formatMessageTime,
  zoneSuffix,
} from "@/lib/format";
export { localToUtcIso, PLATFORM_TIME_ZONE, zoneLabel } from "@/lib/time-zones";
export { EVENT_CATEGORIES, type Coordinates, type EventCategory, type EventGroupDate, type EventPoster, type PosterPattern, type SheltuhEvent, type TicketType } from "@/lib/types";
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
export { isSafeTicketUrl, organiserPageLink, publicEventUrl, reportEventHref } from "@/lib/event-url";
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
  TICKETS_STILL_HELD,
  type Quantities,
  type StepperLimit,
} from "@/lib/ticket-limits";
export { CHECKOUT_HOLD_MINUTES, CHECKOUT_PAY_MINUTES, MAX_FREE_TICKETS_PER_ORDER } from "@/lib/checkout-window";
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
export { promoDiscountCents, withPromoPrices } from "@/lib/promo-basket";
export { PROMO_TEXT, promoNotCovered, promoNote } from "@/lib/promo-text";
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
export { cardTitle, datesLabel, onePerGroup, onePerPlace, sameGroup, samePlace } from "@/lib/event-group";
export { eventPlaceName, placeName, venueLines } from "@/lib/place";
export { appleMapsHref, directionsHref, googlePlaceHref } from "@/lib/maps";
export { distanceKm, MELBOURNE_DEFAULT_CENTER, resolveMapCoordinates } from "@/lib/geo";
export { formatRuns, type TextRun } from "@/lib/formatted-text";
export { initialsFor } from "@/lib/initials";
export {
  cardState,
  cardDateLabel,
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
export { ageTagLabel } from "@/lib/age-tag";
export { playlistProviderName, type EventSection } from "@/lib/event-sections";
export { EVENT_ROW_MAX, moreFromOrganiser, similarNearby } from "@/lib/similar-events";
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
// Reserved seating (the app's seat picker, src/fan/seats): the map's shape and seat order, the availability bitmap, and
// the seat page's tier patterns, totals and seat sorting, exactly as the web's seat page and the API use them.
export type { SeatAvailability, SeatErrorDetails, SeatMapRecord } from "@/lib/api/types";
export {
  flattenSeats,
  MAX_SEATS_PER_ORDER,
  SEAT_PITCH,
  SEAT_SIZE,
  type FlatSeat,
  type SeatKind,
  type SeatMapStage,
  type SeatMapTemplate,
} from "@/lib/seating/template";
export { unavailablePositions } from "@/lib/seating/availability";
export {
  findBestSeats,
  generalAdmissionTiers,
  seatBounds,
  seatedTiers,
  seatOrderSummary,
  sortSeats,
  tierTreatments,
  type Bounds,
  type GeneralAdmissionLine,
  type SeatTreatment,
} from "@/lib/seating/selection";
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
  HOST_KEPT_ITEM,
  HOST_REPLY_DAYS,
  KEPT_AFTER_DELETION,
  keptAfterDeletion,
  ORGANISER_APPLICATION_ITEM,
  RECENT_SIGN_IN_MINUTES,
  SALES_RECORDS_KEPT,
  SUPPORT_CLOSES_ACCOUNT,
} from "@/lib/account-deletion";
export { SUPPORT_EMAIL } from "@/lib/contact";
export { DISPLAY_NAME_MAX, endSentence, validateDisplayName } from "@/lib/display-name";
export { PERSON_NAME_MAX_LENGTH } from "@/lib/person-name";
export { TICKET_TRANSFER_RULES } from "@/lib/ticket-transfer-rules";
// Event chat (src/api/event-chat.ts): the owner's rules and the poll timing, as the API applies them.
export {
  EVENT_CHAT_MAX_MUTE_MINUTES,
  EVENT_CHAT_MEMBER_COUNT_THRESHOLD,
  EVENT_CHAT_MEMBER_LINKS_ALLOWED,
  EVENT_CHAT_MESSAGE_MAX_LENGTH,
  EVENT_CHAT_OPENS_BEFORE_START_HOURS,
  EVENT_CHAT_PAGE_SIZE,
  EVENT_CHAT_POSTING_CLOSES_AFTER_END_HOURS,
  EVENT_CHAT_POLL_MS,
  EVENT_CHAT_REMOVALS_CAP,
  EVENT_CHAT_RULES,
  EVENT_CHAT_SINCE_MAX_AGE_SECONDS,
  EVENT_CHAT_UNREAD_CAP,
  EVENT_MEDIA_KEEP_DAYS,
  eventChatPhase,
  eventChatPollInterval,
  eventChatTimes,
  type EventChatPhase,
} from "@/lib/event-chat-rules";
// Event album (src/api/event-album.ts): its timing, caps and sizes, as the API applies them.
export {
  EVENT_ALBUM_CAPTION_MAX_LENGTH,
  EVENT_ALBUM_EVENT_PHOTO_CAP,
  EVENT_ALBUM_FULL_SIDE,
  EVENT_ALBUM_MAX_UPLOAD_BYTES,
  EVENT_ALBUM_MEMBER_PHOTO_CAP,
  EVENT_ALBUM_PAGE_SIZE,
  EVENT_ALBUM_THUMB_SIDE,
  EVENT_ALBUM_UPLOAD_TYPES,
  EVENT_ALBUM_UPLOADS_CLOSE_AFTER_END_HOURS,
  EVENT_ALBUM_UPLOADS_OPEN_BEFORE_START_HOURS,
  eventAlbumReportHidesAtOnce,
  eventAlbumTimes,
  type EventAlbumUploadType,
} from "@/lib/event-album-rules";
// Event album's shared engine (src/fan/album): what a failed request means and its words, the feed that polls and
// keeps links fresh, and the upload queue. The app's thin adapters are src/fan/album/album-errors.ts, album-feed.ts
// and upload-queue.ts.
export {
  ALBUM_FAILURE_WORDS,
  AlbumPhotoPrepError,
  albumFailureText,
  albumGoneWords,
  albumLoadOutcome,
  classifyAlbumError,
  type AlbumAction,
  type AlbumErrorInfo,
  type AlbumErrorReader,
  type AlbumFailure,
  type AlbumFailureKind,
  type AlbumGone,
  type AlbumLoadOutcome,
} from "@/lib/event-album-failures";
export {
  ALBUM_FEED_WORDS,
  ALBUM_POLL_MS,
  AlbumFeed,
  EMPTY_ALBUM_FEED_SNAPSHOT,
  type AlbumFeedApi,
  type AlbumFeedOptions,
  type AlbumFeedSnapshot,
} from "@/lib/event-album-feed";
export {
  ALBUM_UPLOAD_WORDS,
  AlbumUploadQueue,
  EMPTY_ALBUM_UPLOADS,
  type AlbumUploadItem,
  type AlbumUploadQueueDeps,
  type AlbumUploadSnapshot,
  type AlbumUploadStatus,
  type PreparedAlbumPhoto,
} from "@/lib/event-album-upload-queue";
// Event chat's feed and view rules (src/fan/chat): the polling and sending engine (the app's thin adapter is
// src/fan/chat/useEventChat.ts), the list's rows, the closed bar's reasons and words, and how a host's text links.
export {
  ArrivalAnnouncer,
  CHAT_FEED_WORDS,
  ChatFeed,
  EMPTY_CHAT_FEED_SNAPSHOT,
  type ChatFailure,
  type ChatFeedApi,
  type ChatFeedOptions,
  type ChatFeedSnapshot,
  type ChatFeedTimers,
} from "@/lib/event-chat-feed";
export {
  buildChatRows,
  closedReason,
  closedText,
  COUNTER_FROM,
  firstLine,
  hiddenNote,
  messageSegments,
  minutesUntil,
  newMessagesAnnouncement,
  newMessagesButtonLabel,
  RUN_GAP_MS,
  tooLongText,
  unreadText,
  type ChatRow,
  type ClosedReason,
  type PendingMessage,
  type PendingStatus,
} from "@/lib/event-chat-view";
export { isPlainHost, linkSegments, paragraphSegments, paragraphsOf, type LinkSegment, type TextSegment } from "@/lib/text-links";
