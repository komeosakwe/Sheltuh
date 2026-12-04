// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AcceptSignInIntro from "@/components/tickets/AcceptSignInIntro";

/**
 * Sign in's line on the way to accept a ticket (/login?next=/tickets/accept; Latte's 1201 "2 Sign in (from
 * Accept)"): who sent what, and which address it went to, read from the offer this tab holds with the same
 * signed-out read the Accept page makes.
 */

const api = vi.hoisted(() => ({ configured: true }));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  get isApiConfigured() {
    return api.configured;
  },
}));
const viewTicketOffer = vi.fn();
vi.mock("@/lib/api/ticket-transfers", () => ({ viewTicketOffer: (...args: unknown[]) => viewTicketOffer(...args) }));

const TOKEN = "T".repeat(40) + "k_-";
const GENERAL = "Sign in or create an account, then accept the ticket to get your own QR code.";

beforeEach(() => {
  api.configured = true;
  sessionStorage.clear();
  viewTicketOffer.mockReset();
});
afterEach(cleanup);

describe("AcceptSignInIntro", () => {
  it("names the sender, the event and the address it was sent to, from the offer this tab kept (read signed out)", async () => {
    sessionStorage.setItem("sheltuh:ticket-offer", TOKEN);
    viewTicketOffer.mockResolvedValue({ status: "open", fromName: "Alex Chen", eventTitle: "Here & Now", toMaskedEmail: "s***@email.com" });
    render(<AcceptSignInIntro />);
    expect(await screen.findByText("Alex sent you a ticket to Here & Now. Use s***@email.com — the address it was sent to.")).toHaveAttribute(
      "aria-live",
      "polite",
    );
    expect(viewTicketOffer).toHaveBeenCalledWith(TOKEN);
  });

  it("no offer kept, or one that can't be read: the general line, and nothing else is asked", async () => {
    render(<AcceptSignInIntro />);
    expect(screen.getByText(GENERAL)).toBeInTheDocument();
    expect(viewTicketOffer).not.toHaveBeenCalled();
    cleanup();

    sessionStorage.setItem("sheltuh:ticket-offer", TOKEN);
    viewTicketOffer.mockRejectedValue(new Error("gone"));
    render(<AcceptSignInIntro />);
    await vi.waitFor(() => expect(viewTicketOffer).toHaveBeenCalledTimes(1));
    expect(screen.getByText(GENERAL)).toBeInTheDocument();
  });

  it("the demo (no API): the general line, with nothing read", () => {
    api.configured = false;
    sessionStorage.setItem("sheltuh:ticket-offer", TOKEN);
    render(<AcceptSignInIntro />);
    expect(screen.getByText(GENERAL)).toBeInTheDocument();
    expect(viewTicketOffer).not.toHaveBeenCalled();
  });
});
