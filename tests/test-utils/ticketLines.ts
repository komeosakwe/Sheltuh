/**
 * A ticket's date line ("Sat 14 Nov · 5–9 pm · Last entry 8 pm") or holder line ("Alex Chen · Second release") as one
 * matcher: FullTicket sets each part in a span of its own (so a line wraps only between parts), so they're several
 * runs inside one element. For `getByText(ticketLine(...))`, as priceLine (tests/test-utils/ticketCards.ts).
 */
export function ticketLine(text: string) {
  return (_content: string, element: Element | null) =>
    Boolean(element?.matches("[data-ticket-when], [data-ticket-who]")) && element?.textContent === text;
}

/** The parts of a ticket line, as FullTicket keeps each one whole (the dots between them are aria-hidden). */
export function ticketLineParts(line: Element): (string | null)[] {
  return Array.from(line.querySelectorAll("[data-ticket-part]")).map((part) => part.firstChild?.textContent ?? null);
}
