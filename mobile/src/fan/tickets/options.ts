/**
 * The Tickets screens' owner-pending choices (docs/design/app-fan-b4.md §0, P5 and P6): the recommended defaults
 * ship until the owner decides otherwise.
 */
export const ticketOptions = {
  /**
   * P5: the centre-ü symbol (`ticketQrSymbol`, as the web's TicketQr), which TicketQr draws. Only this default is
   * built: the plain 25-module symbol would need lib/ticket-qr's `ticketQrMatrix` through src/shared.
   */
  qrMark: true,
  /** P6: raise the screen's brightness on a ticket. Off: it needs expo-brightness, a new native module. */
  ticketBrightness: false,
} as const;
