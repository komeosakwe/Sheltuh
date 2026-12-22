// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReleaseTicketHolds from "@/components/admin/ReleaseTicketHolds";
import { adminReleaseTicketHolds } from "@/lib/api/admin";
import { ApiError } from "@/lib/api/client";
import { SessionExpiredError } from "@/lib/auth/session-token";

/**
 * Release ticket holds… in a published event's admin Details
 * (docs/architecture.md, "General admission holds", "Anti-hoarding"): asks
 * first, saying nothing is cancelled or refunded, then says what it released.
 */

vi.mock("@/lib/api/admin", () => ({ adminReleaseTicketHolds: vi.fn() }));
const release = vi.mocked(adminReleaseTicketHolds);

const getToken = vi.fn(async () => "token");

beforeEach(() => {
  release.mockReset();
});
afterEach(cleanup);

function open() {
  render(<ReleaseTicketHolds eventId="evt-1" title="Neon Static" getToken={getToken} />);
  fireEvent.click(screen.getByRole("button", { name: "Release ticket holds: Neon Static…" }));
}

describe("ReleaseTicketHolds", () => {
  it("asks first, and Cancel releases nothing", () => {
    open();
    expect(screen.getByRole("button", { name: "Release ticket holds: Neon Static…" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("group", { name: /Release every ticket held in a checkout for Neon Static\?/ })).toBeInTheDocument();
    expect(screen.getByText(/Nothing is cancelled or refunded/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group")).toBeNull();
    expect(release).not.toHaveBeenCalled();
  });

  it("releases and says how many, then closes the question", async () => {
    release.mockResolvedValue({ orders: 3, people: 7 });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Yes, release them" }));
    expect(
      await screen.findByText(
        "Released 7 tickets held in 3 checkouts. They’re on sale again; those checkouts can still pay if the tickets are there.",
      ),
    ).toBeInTheDocument();
    expect(release).toHaveBeenCalledWith("evt-1", getToken);
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.getByRole("button", { name: "Release ticket holds: Neon Static…" })).toHaveFocus();
  });

  it("nothing held: says so", async () => {
    release.mockResolvedValue({ orders: 0, people: 0 });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Yes, release them" }));
    expect(await screen.findByText("Nothing was held: no tickets are in checkouts right now.")).toBeInTheDocument();
  });

  it.each([
    ["an API refusal", () => new ApiError(404, "Event not found."), "Event not found."],
    ["an expired session", () => new SessionExpiredError(), "Your session has expired. Sign in again to continue."],
    ["anything else", () => new Error("network"), "Couldn’t release the holds. Try again."],
  ] as const)("%s is said, and the question stays open", async (_, error, text) => {
    release.mockRejectedValue(error());
    open();
    fireEvent.click(screen.getByRole("button", { name: "Yes, release them" }));
    expect((await screen.findByRole("alert")).textContent).toBe(text);
    expect(screen.getByRole("button", { name: "Yes, release them" })).toBeInTheDocument();
  });
});
