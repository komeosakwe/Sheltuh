/**
 * The app's only door to the web repo's code (eslint.config.js enforces it; mobile/shared-modules.json lists
 * what may come through, and the web's tests/shared-with-mobile.test.ts keeps those files free of React, Next,
 * Node and server code). Metro resolves `@/…` to `../…` (tsconfig.json paths, metro.config.js watchFolders).
 * lib/api/types.ts is types only: nothing of it runs on the phone.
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
  OrganiserEventFilter,
  OrganiserEventSummary,
  OrganiserEventSummaryPage,
  Paginated,
  StateCode,
  TicketingMode,
  UndoCheckInInput,
  UndoCheckInOutcome,
  UndoCheckInResult,
} from "@/lib/api/types";
export { parseTicketCode, ticketQrPayload, TICKET_CODE_PATTERN, TICKET_QR_PREFIX } from "@/lib/ticket-code";
export { DOOR_TIMING } from "@/lib/check-in/timing";
export { classifyDecode, SameCodeFilter, type DecodedScan } from "@/lib/check-in/frame-dedupe";
export { normaliseTypedCode } from "@/lib/check-in/manual-code";
export { isKnownOutcome, toneOf, type DoorResult, type DoorScan, type DoorTone, type UnverifiedReason } from "@/lib/check-in/door-outcome";
export { UnresolvedScans } from "@/lib/check-in/unresolved-scans";
export {
  eventZone,
  formatEventDateKey,
  formatEventDateShort,
  formatEventDateTimeRange,
  formatEventTime,
  zoneSuffix,
} from "@/lib/format";
export { PLATFORM_TIME_ZONE } from "@/lib/time-zones";
export { emailError, passwordError, PASSWORD_RULES } from "@/lib/auth/password-rules";
