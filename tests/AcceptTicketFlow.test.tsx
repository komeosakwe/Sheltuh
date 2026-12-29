// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AcceptTicketFlow, { OFFER_UNAVAILABLE, acceptErrorMessage } from "@/components/tickets/AcceptTicketFlow";
import { ApiError } from "@/lib/api/client";
import type { TicketOffer, TicketOfferErrorCode } from "@/lib/api/types";
import { SessionExpiredError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { TICKET_CODE_PATTERN } from "@/lib/ticket-code";
import { FakeAuthProvider, fakeAuthValue } from "./test-utils/fakeAuth";
import { ticketLine } from "./test-utils/ticketLines";

const viewTicketOffer = vi.fn();
const acceptTicketOffer = vi.fn();
const declineTicketOffer = vi.fn();
vi.mock("@/lib/api/ticket-transfers", () => ({
  viewTicketOffer: (...args: unknown[]) => viewTicketOffer(...args),
  acceptTicketOffer: (...args: unknown[]) => acceptTicketOffer(...args),
  declineTicketOffer: (...args: unknown[]) => declineTicketOffer(...args),
}));
// The event's public details (its image): optional, none here.
vi.mock("@/lib/api/public-events", () => ({ getPublicEventBySlug: () => Promise.reject(new Error("not loaded in this test")) }));

const { api } = vi.hoisted(() => ({ api: { configured: true } }));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  get isApiConfigured() {
    return api.configured;
  },
}));

const push = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace, prefetch: vi.fn() }) }));

const TOKEN = "T".repeat(40) + "k_-";
const STORAGE_KEY = "sheltuh:ticket-offer";
const TRANSFER_ID = "0b5c2f8e-7d6a-4c1b-9e3f-2a1d4c5b6e7f";
const SIGNED_OUT: Partial<AuthContextValue> = { status: "signed-out", email: undefined, userId: undefined, accessToken: undefined };
const SIGNED_IN: Partial<AuthContextValue> = { status: "signed-in", email: "sam@email.com", userId: "u-sam" };

const OFFER: TicketOffer = {
  status: "open",
  fromName: "Alex Chen",
  toName: "Sam Lee",
  toMaskedEmail: "s***@email.com",
  expiresAt: "2027-11-10T00:00:00.000Z",
  eventTitle: "Here & Now",
  eventListed: true,
  eventSlug: "here-and-now",
  eventStartsAt: "2027-11-13T06:00:00.000Z",
  eventEndsAt: "2027-11-13T10:00:00.000Z",
  eventTimeZone: "Australia/Melbourne",
  eventState: "VIC",
  venueName: "Interconnect Studio",
  suburb: "Coburg North",
  ticketTypeName: "Second release",
};

function renderFlow(initial: Partial<AuthContextValue> = SIGNED_IN, { at = `/tickets/accept#token=${TOKEN}` } = {}) {
  window.history.replaceState(null, "", at);
  const signOut = vi.fn();
  const getAccessToken = vi.fn<AuthContextValue["getAccessToken"]>().mockResolvedValue("fake-access-token");
  function Harness() {
    const [overrides, setOverrides] = useState<Partial<AuthContextValue>>(initial);
    const value = fakeAuthValue({
      ...overrides,
      getAccessToken,
      // Like the real one: signed out here at once, resolving once the session is gone.
      signOut: async (scope) => {
        signOut(scope);
        setOverrides((prev) => ({ ...prev, ...SIGNED_OUT }));
      },
    });
    return (
      <FakeAuthProvider value={value}>
        <AcceptTicketFlow />
      </FakeAuthProvider>
    );
  }
  render(
    <StrictMode>
      <Harness />
    </StrictMode>,
  );
  return { signOut, getAccessToken };
}

beforeEach(() => {
  api.configured = true;
  viewTicketOffer.mockResolvedValue(OFFER);
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  viewTicketOffer.mockReset();
  acceptTicketOffer.mockReset();
  declineTicketOffer.mockReset();
  push.mockReset();
  replace.mockReset();
});

describe("AcceptTicketFlow", () => {
  it("reads the token from the fragment, takes it out of the address bar, keeps it in this tab and only reads the offer", async () => {
    renderFlow();
    expect(await screen.findByRole("heading", { level: 1, name: "Alex sent you a ticket" })).toBeInTheDocument();
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/tickets/accept");
    expect(sessionStorage.getItem(STORAGE_KEY)).toBe(TOKEN);
    expect(viewTicketOffer).toHaveBeenCalledWith(TOKEN, expect.any(Function));
    // Opening the link changes nothing.
    expect(acceptTicketOffer).not.toHaveBeenCalled();
    expect(declineTicketOffer).not.toHaveBeenCalled();
  });

  it("Latte's frame: From Alex Chen, the h1, the ticket with its QR locked, Accept and Decline, who's signed in, what accepting does", async () => {
    renderFlow();
    await screen.findByRole("heading", { level: 1, name: "Alex sent you a ticket" });
    expect(screen.getByText("From Alex Chen")).toBeInTheDocument();
    // Minimalism audit, accept #2: no line under the h1 repeating the ticket's "Accept to get your QR".
    expect(screen.queryByText("Accept it to get your own QR code for the door.")).toBeNull();
    const ticket = screen.getByRole("article");
    expect(ticket).toHaveAttribute("data-ticket", "locked");
    expect(within(ticket).getByRole("heading", { level: 2, name: "Here & Now" })).toBeInTheDocument();
    expect(within(ticket).getByText(ticketLine("Sam Lee · Second release"))).toBeInTheDocument();
    expect(within(ticket).getByText(/^Sat 13 Nov/)).toBeInTheDocument();
    expect(within(ticket).getByText("Accept to get your QR")).toBeInTheDocument();
    // No QR and no code of any kind: the placeholder encodes nothing.
    expect(within(ticket).queryByRole("img")).toBeNull();
    expect(ticket.querySelector("[data-qr-locked]")).not.toBeNull();
    expect(document.body.innerHTML).not.toMatch(new RegExp(TICKET_CODE_PATTERN.source.replace(/^\^|\$$/g, "")));
    expect(screen.getByRole("button", { name: "Accept ticket" })).toHaveClass("btn-signal");
    expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
    expect(screen.getByText(/Signed in as sam@email.com · Not you\?/)).toBeInTheDocument();
    // Accept #3: what declining does is the decline box's to say ("It goes back to Alex."), once.
    expect(screen.getByText("Once you accept, Alex’s copy stops working.")).toBeInTheDocument();
    expect(screen.queryByText(/If you decline/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(screen.getByText("It goes back to Alex.")).toBeInTheDocument();
  });

  it("the ticket carries the event's line and its last entry while the event is listed", async () => {
    const note = "Be here. Be now. Phones stay in the pouch.";
    viewTicketOffer.mockResolvedValue({ ...OFFER, ticketNote: note, eventLastEntryAt: "2027-11-13T09:00:00.000Z" });
    renderFlow();
    await screen.findByRole("heading", { level: 1, name: "Alex sent you a ticket" });
    const ticket = screen.getByRole("article");
    expect(within(ticket).getByText(note)).toHaveAttribute("data-ticket-note");
    expect(within(ticket).getByText(ticketLine("Sat 13 Nov · 5–9 pm · Last entry 8 pm"))).toBeInTheDocument();
  });

  it("an unlisted event's offer shows neither the line nor last entry", async () => {
    viewTicketOffer.mockResolvedValue({ ...OFFER, eventListed: false, eventSlug: undefined, ticketNote: "Be here.", eventLastEntryAt: "2027-11-13T09:00:00.000Z" });
    renderFlow();
    await screen.findByRole("heading", { level: 1, name: "Alex sent you a ticket" });
    const ticket = screen.getByRole("article");
    expect(ticket.querySelector("[data-ticket-note]")).toBeNull();
    expect(ticket).not.toHaveTextContent("Last entry");
  });

  it("no name to type (the frame has none): who it's shared with, under what each does", async () => {
    renderFlow();
    await screen.findByRole("button", { name: "Accept ticket" });
    expect(screen.queryByLabelText("Your name")).toBeNull();
    expect(
      screen.getByText("Your name and email are shared with the organiser of this event. Alex will see your name, and your email (partly hidden) if it isn’t the one they sent this to."),
    ).toBeInTheDocument();
  });

  it("accepts with the name Alex sent it to, forgets the token and goes to the received ticket", async () => {
    acceptTicketOffer.mockResolvedValue({ transferId: TRANSFER_ID });
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Accept ticket" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/tickets/received/${TRANSFER_ID}`));
    expect(acceptTicketOffer).toHaveBeenCalledWith(TOKEN, "Sam Lee", expect.any(Function));
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("a name the API refuses is said in the error line, and the page stays", async () => {
    acceptTicketOffer.mockRejectedValue(new ApiError(400, "Check the form.", { holderName: "Enter your name." }));
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Accept ticket" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter your name.");
  });

  it.each(["own_ticket", "transfers_closed", "ticket_unavailable", "received_cap", "rate_limited"] as const)(
    "a refused accept (%s) says why, and the page stays",
    async (code: TicketOfferErrorCode) => {
      acceptTicketOffer.mockRejectedValue(new ApiError(code === "rate_limited" ? 429 : 409, "server words", undefined, { code }));
      renderFlow();
      fireEvent.click(await screen.findByRole("button", { name: "Accept ticket" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(acceptErrorMessage(code, "Alex"));
      expect(screen.getByRole("heading", { level: 1, name: "Alex sent you a ticket" })).toBeInTheDocument();
    },
  );

  it("an account whose email isn't confirmed (403) is told to confirm it, with the way to verify (back here after)", async () => {
    acceptTicketOffer.mockRejectedValue(new ApiError(403, "Verify your email address first."));
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Accept ticket" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Confirm your email address to accept this ticket.");
    expect(within(alert).getByRole("link", { name: "Verify your email" })).toHaveAttribute(
      "href",
      "/verify?email=sam%40email.com&next=%2Ftickets%2Faccept",
    );
  });

  it("a session that ended (401) asks to sign in again, back here", async () => {
    acceptTicketOffer.mockRejectedValue(new ApiError(401, "Sign in required."));
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Accept ticket" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Your session has ended. Sign in again to accept.");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Ftickets%2Faccept");
  });

  it("no token to be had (the session's gone): the same sign-in prompt, not a generic error", async () => {
    acceptTicketOffer.mockRejectedValue(new SessionExpiredError());
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Accept ticket" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session has ended. Sign in again to accept.");
  });

  it("too many tries opening it (429): says so, and Try again reads it again", async () => {
    viewTicketOffer.mockReset();
    viewTicketOffer.mockRejectedValueOnce(new ApiError(429, "busy")).mockResolvedValue(OFFER);
    renderFlow();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many tries. Wait a little, then try again.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Alex sent you a ticket" })).toBeInTheDocument();
  });

  it("an offer gone while accepting gets the one answer for every unusable offer", async () => {
    acceptTicketOffer.mockRejectedValue(new ApiError(404, OFFER_UNAVAILABLE));
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Accept ticket" }));
    const heading = await screen.findByRole("heading", { level: 1, name: OFFER_UNAVAILABLE });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByText("Ask the person who sent it to send it again.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Find events" })).toHaveAttribute("href", "/events");
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("an offer that can't be opened (expired, used, cancelled, unknown: one 404) says so, and the token is forgotten", async () => {
    viewTicketOffer.mockRejectedValue(new ApiError(404, OFFER_UNAVAILABLE));
    renderFlow();
    expect(await screen.findByRole("heading", { level: 1, name: OFFER_UNAVAILABLE })).toBeInTheDocument();
    await waitFor(() => expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull());
  });

  it("already accepted by this account: straight to its ticket", async () => {
    viewTicketOffer.mockResolvedValue({ status: "accepted", transferId: TRANSFER_ID });
    renderFlow();
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/tickets/received/${TRANSFER_ID}`));
  });

  it("signed out: the owner's wording, Sign in to accept and Create account (back here), and Decline", async () => {
    renderFlow(SIGNED_OUT);
    await screen.findByRole("heading", { level: 1, name: "Alex sent you a ticket" });
    expect(viewTicketOffer).toHaveBeenCalledWith(TOKEN, undefined);
    expect(screen.getByRole("link", { name: "Sign in to accept" })).toHaveAttribute("href", "/login?next=%2Ftickets%2Faccept");
    expect(screen.getByText(/New to Sheltüh\? You can/)).toHaveTextContent("New to Sheltüh? You can create an account on the next step.");
    expect(screen.getByRole("link", { name: "create an account" })).toHaveAttribute("href", "/signup?next=%2Ftickets%2Faccept");
    expect(screen.getByRole("button", { name: "Decline — it goes back to Alex" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Your name")).toBeNull();
    expect(screen.queryByText(/Signed in as/)).toBeNull();
    // What accepting does is said once they're signed in, by the Accept button (Latte's signed-out frame has no note).
    expect(screen.queryByText(/copy stops working/)).toBeNull();
  });

  it("back from signing in (no fragment): the token this tab kept", async () => {
    sessionStorage.setItem(STORAGE_KEY, TOKEN);
    renderFlow(SIGNED_IN, { at: "/tickets/accept" });
    await screen.findByRole("heading", { level: 1, name: "Alex sent you a ticket" });
    expect(viewTicketOffer).toHaveBeenCalledWith(TOKEN, expect.any(Function));
  });

  it("no token anywhere: asks for the email's link", async () => {
    renderFlow(SIGNED_IN, { at: "/tickets/accept" });
    expect(await screen.findByRole("heading", { level: 1, name: "Open the link in your email" })).toBeInTheDocument();
    expect(viewTicketOffer).not.toHaveBeenCalled();
  });

  it("Switch account signs out here and goes to sign in, keeping the token", async () => {
    const { signOut } = renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Switch account" }));
    expect(signOut).toHaveBeenCalledWith("local");
    expect(push).toHaveBeenCalledWith("/login?next=%2Ftickets%2Faccept");
    expect(sessionStorage.getItem(STORAGE_KEY)).toBe(TOKEN);
  });

  it("Decline asks first; Keep it goes back; Decline ticket declines and says Alex was told", async () => {
    declineTicketOffer.mockResolvedValue({ status: "declined" });
    renderFlow(SIGNED_OUT);
    fireEvent.click(await screen.findByRole("button", { name: "Decline — it goes back to Alex" }));
    const question = await screen.findByRole("heading", { level: 2, name: "Decline this ticket?" });
    await waitFor(() => expect(question).toHaveFocus());
    expect(screen.getByText("It goes back to Alex.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Decline — it goes back to Alex" })).toHaveFocus());
    expect(declineTicketOffer).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Decline — it goes back to Alex" }));
    fireEvent.click(await screen.findByRole("button", { name: "Decline ticket" }));
    const done = await screen.findByRole("heading", { level: 1, name: "You declined the ticket" });
    expect(declineTicketOffer).toHaveBeenCalledWith(TOKEN);
    expect(screen.getByText("We’ve let Alex know.")).toBeInTheDocument();
    await waitFor(() => expect(done).toHaveFocus());
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("the email's Decline (&decline=1) opens on the question, and still declines only when pressed", async () => {
    renderFlow(SIGNED_OUT, { at: `/tickets/accept#token=${TOKEN}&decline=1` });
    expect(await screen.findByRole("heading", { level: 2, name: "Decline this ticket?" })).toBeInTheDocument();
    expect(declineTicketOffer).not.toHaveBeenCalled();
  });

  it("the demo: a notice, and nothing is read", async () => {
    api.configured = false;
    renderFlow();
    expect(await screen.findByRole("heading", { level: 1, name: "Ticket offers work on the live site" })).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("Ticket offers can’t be opened in this demo. Nothing was changed.");
    expect(viewTicketOffer).not.toHaveBeenCalled();
  });
});
