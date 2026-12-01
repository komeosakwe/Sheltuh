/**
 * The app's only door to the web repo's code (eslint.config.js enforces it; mobile/shared-modules.json lists
 * what may come through, and the web's tests/shared-with-mobile.test.ts keeps those files free of React, Next,
 * Node and server code). Metro resolves `@/…` to `../…` (tsconfig.json paths, metro.config.js watchFolders).
 * lib/api/types.ts is types only: nothing of it runs on the phone (its constants come through as types, for
 * `typeof` checks that the app's own copies match).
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
  MAX_UNDO_REASON_LENGTH,
  MIN_UNDO_REASON_LENGTH,
  OrganiserEventFilter,
  OrganiserEventSummary,
  OrganiserEventSummaryPage,
  Paginated,
  StateCode,
  TicketingMode,
  TicketSeat,
  UndoCheckInInput,
  UndoCheckInOutcome,
  UndoCheckInResult,
} from "@/lib/api/types";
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
  formatDayTime,
  formatEventDateKey,
  formatEventDateShort,
  formatEventDateTimeRange,
  formatEventTime,
  formatMessageTime,
  zoneSuffix,
} from "@/lib/format";
export { PLATFORM_TIME_ZONE } from "@/lib/time-zones";
export { emailError, passwordError, PASSWORD_RULES } from "@/lib/auth/password-rules";
