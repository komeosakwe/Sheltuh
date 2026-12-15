// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import FullTicket, { type FullTicketProps } from "@/components/tickets/FullTicket";
import { ticketLine, ticketLineParts } from "./test-utils/ticketLines";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const ADDRESS = "Interconnect Studio, 16 Catherine St, Coburg North VIC";

const base: FullTicketProps = {
  eventTitle: "Here & Now",
  address: ADDRESS,
  date: "Sat 14 Nov",
  time: "5–9 pm",
  typeName: "Second release",
  code: "BPT7-7P6W",
  ticketNumber: 1,
  ticketCount: 1,
};

const ticket = () => screen.getByRole("article");
const paper = () => ticket().querySelector("[data-ticket-paper]") as HTMLElement;

describe("FullTicket (Latte's \"UI / Ticket · 1201\")", () => {
  it("is cream paper pinned to the Light tokens, with the orange dots over the photo, a perforation with its notches and a toothed foot, all decoration", () => {
    render(<FullTicket {...base} image={<span data-art="" />} />);
    const card = ticket();
    expect(card).toHaveAttribute("data-ticket", "active");
    expect(card).toHaveClass("@container", "print:break-inside-avoid");
    expect(paper()).toHaveAttribute("data-surface", "paper");
    expect(paper()).toHaveClass("rounded-t-card", "rounded-b-control", "text-ink");
    // The dots sit right above the photo, the first thing on the paper.
    const mark = card.querySelector("[data-ticket-mark]") as HTMLElement;
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(mark).toHaveClass("text-signal");
    expect(paper().firstElementChild).toBe(mark);
    const photo = card.querySelector("[data-ticket-photo]") as HTMLElement;
    expect(photo).toHaveClass("aspect-square", "rounded-card", "overflow-hidden");
    expect(photo.querySelector("[data-art]")).not.toBeNull();
    // The notches are cut-outs in the colour behind the ticket.
    const perforation = card.querySelector("[data-ticket-perforation]") as HTMLElement;
    expect(perforation).toHaveAttribute("aria-hidden", "true");
    expect(perforation.querySelectorAll("svg.fill-ticket-cut")).toHaveLength(2);
    expect(card.querySelector(".ticket-teeth")).toHaveAttribute("aria-hidden", "true");
  });

  it("shows the date and time and the full address in Mono, a named QR, and one line with the holder, the ticket and its backup code", () => {
    render(<FullTicket {...base} holderName="Alex Chen" image={<span data-art="" />} />);
    const card = ticket();
    expect(within(card).getByRole("heading", { level: 2, name: "Here & Now" })).toHaveClass("ticket-title", "text-signal", "text-center");
    expect(within(card).getByText(ticketLine("Sat 14 Nov · 5–9 pm"))).toBeInTheDocument();
    expect(within(card).getByText(ADDRESS).parentElement).toHaveClass("font-mono");
    const qr = within(card).getByRole("img", { name: "QR code for ticket BPT7-7P6W" });
    expect(within(card).getByText(ticketLine("Alex Chen · Second release"))).toBeInTheDocument();
    const code = within(card).getByText("BPT7-7P6W");
    expect(qr.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(code).toHaveClass("select-all");
    expect(within(card).getByText("Backup code")).toHaveClass("text-signal-text");
    expect(within(card).getByText("Find your place, find your people.")).toBeInTheDocument();
    // The 1201 QR: the plain symbol (no centre ü), no quiet zone of its own, 150px (6px modules).
    expect(card.querySelector('[data-qr="mark"]')).toBeNull();
    expect(qr.parentElement).toHaveClass("size-37.5");
    expect(qr).toHaveAttribute("viewBox", "4 4 25 25");
  });

  it("full screen: a large QR for scanning (225 / 250) and a short photo strip", () => {
    render(<FullTicket {...base} size="screen" image={<span data-art="" />} />);
    const card = ticket();
    expect(card).toHaveAttribute("data-ticket-size", "screen");
    expect(card.querySelector("[data-ticket-photo]")).toHaveClass("h-21");
    expect(within(card).getByRole("img").parentElement).toHaveClass("size-56.25", "min-[375px]:size-62.5");
  });

  it("falls back to the text code alone, as the Entry code, for a code that isn't a real one", () => {
    render(<FullTicket {...base} code="ABC123" />);
    expect(screen.getByText("ABC123")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("Entry code")).toBeInTheDocument();
    expect(screen.queryByText("Backup code")).toBeNull();
  });

  it("numbers the ticket in its order, names a group ticket's person, and shows the holder and seat when there are any", () => {
    render(
      <FullTicket
        {...base}
        typeName="Group of 4"
        group={{ position: 2, size: 4 }}
        ticketNumber={6}
        ticketCount={8}
        holderName="Alex Chen"
        seat={{ section: "Stalls", row: "F", seat: "12", kind: "standard" }}
      />,
    );
    const card = ticket();
    expect(within(card).getByText(ticketLine("Alex Chen · Group of 4 (2 of 4) · 6 of 8"))).toBeInTheDocument();
    // A seat line is shown short and said in full to screen readers (docs/design/seating.md §5.15).
    expect(within(card).getByText("Stalls · Row F · Seat 12")).toHaveAttribute("aria-hidden", "true");
    expect(within(card).getByText("Stalls, Row F, Seat 12")).toHaveClass("sr-only");
  });

  it("a ticket on its own in the order isn't numbered", () => {
    render(<FullTicket {...base} />);
    expect(within(ticket()).getByText("Second release")).toBeInTheDocument();
    expect(within(ticket()).queryByText(/\d of \d/)).toBeNull();
  });

  it("a ticket with no holder, seat, image or address leaves them out", () => {
    render(<FullTicket eventTitle="Here & Now" typeName="GA" code="BPT7-7P6W" />);
    const card = ticket();
    expect(card.querySelector("[data-ticket-photo]")).toBeNull();
    expect(within(card).getByText("GA")).toBeInTheDocument();
    expect(card.querySelector(".font-mono.text-sm")).toBeNull();
  });

  it("an unlisted event: says so with the support address, and shows no image, address, date or time; the QR and code stay", () => {
    render(<FullTicket {...base} eventUnlisted image={<span data-art="" />} />);
    const card = ticket();
    expect(card).toHaveTextContent("This event is no longer listed. Contact support@sheltuh.com.au if you have questions.");
    expect(within(card).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
    expect(card.querySelector("[data-art]")).toBeNull();
    expect(within(card).queryByText(ADDRESS)).toBeNull();
    expect(within(card).queryByText(ticketLine("Sat 14 Nov · 5–9 pm"))).toBeNull();
    expect(card).not.toHaveTextContent("Sat 14 Nov");
    expect(card).not.toHaveTextContent("5–9 pm");
    expect(within(card).getByRole("img", { name: "QR code for ticket BPT7-7P6W" })).toBeInTheDocument();
    expect(within(card).getByText("BPT7-7P6W")).toBeInTheDocument();
  });

  it("no heading where the page's h1 already names the event (headingLevel null)", () => {
    render(<FullTicket {...base} headingLevel={null} />);
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.getByText("Here & Now")).toBeInTheDocument();
  });

  it("checked in: an orange stamp says so in words with the door's time (black text), the QR dims behind it, the code stays readable", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-03-06T11:00:00.000Z")); // 10:00 pm Sat, Melbourne
    render(<FullTicket {...base} checkedInAt="2027-03-06T09:42:00.000Z" />);
    const card = ticket();
    const stamp = card.querySelector("[data-ticket-stamp]") as HTMLElement;
    expect(stamp).toHaveClass("bg-signal", "text-ink", "absolute");
    expect(stamp).toHaveTextContent("Checked in");
    expect(stamp).toHaveTextContent("8:42 pm · Enjoy the night");
    expect(within(card).getByRole("img").parentElement?.parentElement).toHaveClass("opacity-15");
    // The code keeps its contrast (dimmed, it would fail WCAG AA).
    expect(within(card).getByText("BPT7-7P6W").className).not.toMatch(/opacity/);
  });

  it("checked in on another day says the day; in the event's own zone when it has one", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-03-08T01:00:00.000Z"));
    const { rerender } = render(<FullTicket {...base} checkedInAt="2027-03-06T09:42:00.000Z" />);
    expect(ticket()).toHaveTextContent("Sat 6 Mar, 8:42 pm · Enjoy the night");
    vi.setSystemTime(new Date("2027-03-06T15:50:00.000Z"));
    rerender(<FullTicket {...base} checkedInAt="2027-03-06T15:30:00.000Z" timeZone="Australia/Perth" />);
    expect(ticket()).toHaveTextContent("11:30 pm · Enjoy the night");
  });

  it("a ticket that isn't checked in has no stamp and nothing dimmed", () => {
    render(<FullTicket {...base} checkedInAt={null} />);
    const card = ticket();
    expect(card.querySelector("[data-ticket-stamp]")).toBeNull();
    expect(card.querySelector(".opacity-15 [role=img]")).toBeNull();
  });

  it("a checked-in ticket without a QR keeps its code readable, with the stamp in the flow", () => {
    render(<FullTicket {...base} code="ABC123" checkedInAt="2027-03-06T09:42:00.000Z" />);
    expect(screen.getByText("ABC123").className).not.toMatch(/opacity/);
    expect(ticket().querySelector("[data-ticket-stamp]")).not.toHaveClass("absolute");
  });
});

// brand-supplement.md §1.2: Bootzy only while the title has 7 words or fewer, no digits, and stays at or above the floor in
// that width's narrowest ticket; otherwise Instrument Sans Bold at the same size. Below 1024px (data-face) the floor is
// 28px in a 240px box (the full-screen ticket at 320px); from 1024px (data-face-desktop) it's 40px in a 328px box (the
// ticket column). A character is 0.66em; the size is 52px × the length's scale (1, 0.78, 0.61, 0.5) at most.
describe("FullTicket: the title's face", () => {
  const title = () => screen.getByRole("heading", { level: 2 });

  it.each([
    ["Here & Now", "display", "display"],
    ["Neon Static", "display", "display"],
    // 21 characters: 52 × 0.78 = 40.56px, over both floors.
    ["The Last Tram Cabaret", "display", "display"],
    // Digits.
    ["NYE 2027 Rooftop Countdown", "sans", "sans"],
    // Five words, but over 48 characters: 26px, under both floors.
    ["Wonderland Masquerade Celebration Nightclub Spectacular", "sans", "sans"],
    // 32 characters: 52 × 0.61 = 31.72px, over the phone's 28 but under the desktop's 40.
    ["Midsummer Masquerade Under Stars", "display", "sans"],
    // A 12-character word: 240 / (12 × 0.66) is 30.3px and 328 / (12 × 0.66) 41.4px, over both floors.
    ["Masquerading", "display", "display"],
    // A 13-character word: 240 / (13 × 0.66) is 27.97px and 328 / (13 × 0.66) 38.2px, under both floors.
    ["Unforgettable", "sans", "sans"],
    ["Extraordinary!", "sans", "sans"],
  ] as const)("sets %j in the %s face below 1024px and the %s face from 1024px", (eventTitle, face, faceDesktop) => {
    render(<FullTicket {...base} eventTitle={eventTitle} />);
    expect(title()).toHaveClass("ticket-title", "text-signal");
    expect(title()).toHaveAttribute("data-face", face);
    expect(title()).toHaveAttribute("data-face-desktop", faceDesktop);
  });

  it("sizes the title for its longest word, whatever the face", () => {
    render(<FullTicket {...base} eventTitle="NYE 2027 Rooftop Countdown" />);
    expect(title().style.getPropertyValue("--title-word")).toBe("9");
    expect(title().style.getPropertyValue("--title-scale")).toBe("0.78");
  });
});

describe("FullTicket: the event's line and last entry", () => {
  const NOTE = "Be here. Be now. Phones stay in the pouch.";

  it("ends the date line with the last entry", () => {
    render(<FullTicket {...base} lastEntry="8 pm" />);
    expect(within(ticket()).getByText(ticketLine("Sat 14 Nov · 5–9 pm · Last entry 8 pm"))).toBeInTheDocument();
  });

  it("wraps the date and holder lines only between their parts: each part whole, its dot kept on its line, the dots hidden from screen readers", () => {
    render(<FullTicket {...base} lastEntry="10:30 pm" holderName="Alex Chen" ticketNumber={1} ticketCount={2} />);
    const card = ticket();
    for (const [text, parts] of [
      ["Sat 14 Nov · 5–9 pm · Last entry 10:30 pm", ["Sat 14 Nov", "5–9 pm", "Last entry 10:30 pm"]],
      ["Alex Chen · Second release · 1 of 2", ["Alex Chen", "Second release", "1 of 2"]],
    ] as const) {
      const line = within(card).getByText(ticketLine(text));
      expect(ticketLineParts(line)).toEqual(parts);
      const spans = Array.from(line.querySelectorAll<HTMLElement>("[data-ticket-part]"));
      // An inline block each: whole on a line when it fits (and wrapping inside itself only when longer than the line).
      for (const span of spans) expect(span).toHaveClass("inline-block", "max-w-full");
      // The dot ends every part but the last, unbreakable from it, and isn't read out.
      for (const span of spans.slice(0, -1)) {
        const dot = span.lastElementChild;
        expect(dot).toHaveAttribute("aria-hidden", "true");
        expect(dot).toHaveClass("whitespace-nowrap");
        expect(dot?.textContent).toBe(" ·");
      }
      expect(spans.at(-1)?.children).toHaveLength(0);
      // Between the parts, a plain space: the only place the line breaks.
      expect(Array.from(line.childNodes).map((node) => (node.nodeType === Node.TEXT_NODE ? node.textContent : "part"))).toEqual([
        "part",
        " ",
        "part",
        " ",
        "part",
      ]);
    }
  });

  it("puts the note under the title, above the tagline: Body S in ink, left-aligned, wrapping", () => {
    render(<FullTicket {...base} ticketNote={NOTE} holderName="Alex Chen" />);
    const card = ticket();
    const title = within(card).getByRole("heading", { level: 2, name: "Here & Now" });
    const note = within(card).getByText(NOTE);
    const tagline = within(card).getByText("Find your place, find your people.");
    expect(note).toHaveAttribute("data-ticket-note");
    expect(note).toHaveClass("body-s", "text-left", "text-ink", "break-words");
    expect(note.className).not.toMatch(/text-signal|font-mono/);
    expect(note.parentElement).toBe(title.parentElement);
    expect(title.nextElementSibling).toBe(note);
    expect(note.nextElementSibling).toBe(tagline);
    expect(within(card).getByText(ticketLine("Alex Chen · Second release"))).toBeInTheDocument();
  });

  it("shows the note and last entry on the full-screen ticket and on locked, waiting and sent tickets too", () => {
    const { rerender } = render(<FullTicket {...base} size="screen" ticketNote={NOTE} lastEntry="8 pm" />);
    expect(within(ticket()).getByText(NOTE)).toBeInTheDocument();
    expect(within(ticket()).getByText(ticketLine("Sat 14 Nov · 5–9 pm · Last entry 8 pm"))).toBeInTheDocument();
    rerender(<FullTicket eventTitle="Here & Now" typeName="GA" state="waiting" toName="Sam Lee" ticketNote={NOTE} lastEntry="8 pm" date="Sat 14 Nov" />);
    expect(within(ticket()).getByText(NOTE)).toBeInTheDocument();
    expect(within(ticket()).getByText(ticketLine("Sat 14 Nov · Last entry 8 pm"))).toBeInTheDocument();
  });

  it("an unlisted event shows neither the note nor the last entry", () => {
    render(<FullTicket {...base} eventUnlisted ticketNote={NOTE} lastEntry="8 pm" />);
    const card = ticket();
    expect(card.querySelector("[data-ticket-note]")).toBeNull();
    expect(card).not.toHaveTextContent(NOTE);
    expect(card).not.toHaveTextContent("Last entry");
  });

  it("no note, no line: the tagline follows the title", () => {
    render(<FullTicket {...base} ticketNote="" />);
    const title = within(ticket()).getByRole("heading", { level: 2 });
    expect(ticket().querySelector("[data-ticket-note]")).toBeNull();
    expect(title.nextElementSibling).toHaveTextContent("Find your place, find your people.");
    expect(within(ticket()).getByText(ticketLine("Sat 14 Nov · 5–9 pm"))).toBeInTheDocument();
  });
});

describe("FullTicket: locked, waiting and sent", () => {
  // The event's side of `base`, with no code or numbering.
  const event = { eventTitle: base.eventTitle, address: base.address, date: base.date, time: base.time, typeName: base.typeName };
  const CODE_LIKE = /[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}/;

  it("locked: the same ticket with a faint placeholder and a lock where the QR goes, 'Accept to get your QR', and no code of any kind", () => {
    const { container } = render(<FullTicket {...event} state="locked" holderName="Sam Lee" />);
    const card = ticket();
    expect(card).toHaveAttribute("data-ticket", "locked");
    expect(within(card).getByText(ticketLine("Sam Lee · Second release"))).toBeInTheDocument();
    expect(within(card).getByText("Accept to get your QR")).toBeInTheDocument();
    // The placeholder is decoration: hidden from screen readers, faint, and no QR image.
    const placeholder = card.querySelector("[data-qr-locked]");
    expect(placeholder).toHaveAttribute("aria-hidden", "true");
    expect(placeholder).toHaveClass("opacity-15");
    expect(card.querySelector("[data-qr-lock]")).toHaveClass("bg-paper", "border-ink");
    expect(within(card).queryByRole("img")).toBeNull();
    expect(card.querySelector('[data-qr="modules"]')).toBeNull();
    expect(container.innerHTML).not.toMatch(CODE_LIKE);
    expect(within(card).queryByText("Backup code")).toBeNull();
    expect(card.querySelector("[data-ticket-banner]")).toBeNull();
  });

  it("locked ignores a check-in time: no stamp (nothing is the viewer's yet)", () => {
    render(<FullTicket {...event} state="locked" checkedInAt="2026-11-14T08:42:00.000Z" />);
    expect(ticket().querySelector("[data-ticket-stamp]")).toBeNull();
  });

  it("waiting: the black banner above the dots (who it's waiting on, and the detail), the QR paused behind a lock, no code", () => {
    const { container } = render(<FullTicket {...event} state="waiting" toName="Sam Lee" detail="Back to you 14 Nov, 9:41 am if it isn’t accepted" image={<span data-art="" />} />);
    const card = ticket();
    expect(card).toHaveAttribute("data-ticket", "waiting");
    const banner = card.querySelector("[data-ticket-banner]") as HTMLElement;
    expect(banner).toHaveClass("bg-ink");
    expect(within(banner).getByText("Waiting for Sam to accept")).toHaveClass("text-signal");
    expect(within(banner).getByText("Back to you 14 Nov, 9:41 am if it isn’t accepted")).toHaveClass("font-mono", "text-paper");
    expect(banner.compareDocumentPosition(card.querySelector("[data-ticket-mark]") as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(card).getByText("QR paused")).toBeInTheDocument();
    expect(card.querySelector("[data-qr-lock]")).not.toBeNull();
    expect(within(card).queryByRole("img")).toBeNull();
    expect(container.innerHTML).not.toMatch(CODE_LIKE);
    expect(card.querySelector("[data-ticket-photo]")).not.toHaveClass("opacity-50");
  });

  it("sent: the banner says who has it now, the photo washes out, the placeholder has no lock, and it's 'Now Sam's ticket'", () => {
    render(<FullTicket {...event} state="sent" toName="Sam Lee" detail="Sam Lee accepted on 12 Nov. This ticket is now theirs." image={<span data-art="" />} />);
    const card = ticket();
    expect(card).toHaveAttribute("data-ticket", "sent");
    expect(within(card).getByText("Sent to Sam")).toBeInTheDocument();
    expect(within(card).getByText("Sam Lee accepted on 12 Nov. This ticket is now theirs.")).toBeInTheDocument();
    expect(card.querySelector("[data-ticket-photo]")).toHaveClass("opacity-50");
    expect(card.querySelector("[data-qr-locked]")).not.toBeNull();
    expect(card.querySelector("[data-qr-lock]")).toBeNull();
    expect(within(card).getByText("Now Sam’s ticket")).toBeInTheDocument();
    expect(within(card).queryByRole("img")).toBeNull();
  });

  it("a ticket someone was sent and accepted (no number): its QR and code, not numbered", () => {
    render(<FullTicket {...event} code="K9QD-4XRT" holderName="Sam Lee" />);
    expect(within(ticket()).getByRole("img", { name: /K9QD-4XRT/ })).toBeInTheDocument();
    expect(within(ticket()).getByText(ticketLine("Sam Lee · Second release"))).toBeInTheDocument();
  });
});
