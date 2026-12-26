// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReleaseTicketHolds from "@/components/admin/ReleaseTicketHolds";
import { adminGetTicketHolds, adminReleaseTicketHolds } from "@/lib/api/admin";
import { ApiError } from "@/lib/api/client";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { formatDayTime } from "@/lib/format";

/**
 * Ticket holds… in a published event's admin Details (docs/architecture.md,
 * "General admission holds"): what's held, stopping new holds for a while with
 * or without releasing the ones there are, and starting them again.
 */

vi.mock("@/lib/api/admin", () => ({ adminReleaseTicketHolds: vi.fn(), adminGetTicketHolds: vi.fn() }));
const send = vi.mocked(adminReleaseTicketHolds);
const read = vi.mocked(adminGetTicketHolds);

const getToken = vi.fn(async () => "token");
const UNTIL = "2099-01-02T03:00:00.000Z";

beforeEach(() => {
  send.mockReset();
  read.mockReset().mockResolvedValue({ orders: 3, people: 7, stoppedUntil: null });
});
afterEach(cleanup);

function open() {
  render(<ReleaseTicketHolds eventId="evt-1" title="Neon Static" getToken={getToken} />);
  fireEvent.click(screen.getByRole("button", { name: "Ticket holds: Neon Static…" }));
}
const why = (text = "On sale checked") => fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), { target: { value: text } });

describe("ReleaseTicketHolds", () => {
  it("says what's held and what each choice does to people paying now; Cancel changes nothing", async () => {
    open();
    expect(await screen.findByText("7 tickets held in 3 checkouts right now.")).toBeInTheDocument();
    expect(read).toHaveBeenCalledWith("evt-1", getToken);
    expect(screen.getByRole("radio", { name: /Stop holding, and release what’s held now/ })).toBeChecked();
    expect(screen.getByText(/People paying right now lose their held tickets too/)).toBeInTheDocument();
    expect(screen.getByText(/People paying right now keep their tickets/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing is cancelled/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Hold tickets again now" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Ticket holds for Neon Static" })).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("asks for a reason first", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Stop holding and release" }));
    expect(send).not.toHaveBeenCalled();
    const reason = screen.getByRole("textbox", { name: "Reason" });
    expect(reason).toHaveFocus();
    expect(reason).toHaveAccessibleDescription("Say why, for the event’s log.");
  });

  it("releases and stops for an hour unless told otherwise, says so, then closes", async () => {
    send.mockResolvedValue({ orders: 3, people: 7, stoppedUntil: UNTIL });
    open();
    why("  On sale checked ");
    fireEvent.click(screen.getByRole("button", { name: "Stop holding and release" }));
    expect(
      await screen.findByText(
        `New checkouts won’t hold tickets until ${formatDayTime(UNTIL)}. Released 7 tickets held in 3 checkouts. Those checkouts can still pay if the tickets are there.`,
      ),
    ).toBeInTheDocument();
    expect(send).toHaveBeenCalledWith("evt-1", { reason: "On sale checked", release: true, stopMinutes: 60 }, getToken);
    expect(screen.queryByRole("group", { name: "Ticket holds for Neon Static" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ticket holds: Neon Static…" })).toHaveFocus();
  });

  it("can only stop new ones, for longer", async () => {
    send.mockResolvedValue({ orders: 0, people: 0, stoppedUntil: UNTIL });
    open();
    why();
    fireEvent.click(screen.getByRole("radio", { name: /Only stop holding/ }));
    fireEvent.change(screen.getByRole("combobox", { name: "For how long" }), { target: { value: "180" } });
    fireEvent.click(screen.getByRole("button", { name: "Stop holding" }));
    expect(await screen.findByText(`New checkouts won’t hold tickets until ${formatDayTime(UNTIL)}.`)).toBeInTheDocument();
    expect(send).toHaveBeenCalledWith("evt-1", { reason: "On sale checked", release: false, stopMinutes: 180 }, getToken);
  });

  it("while stopped, says until when and can start again", async () => {
    read.mockResolvedValue({ orders: 0, people: 0, stoppedUntil: UNTIL });
    send.mockResolvedValue({ orders: 0, people: 0, stoppedUntil: null });
    open();
    expect(await screen.findByText(new RegExp(`No tickets are held in checkouts right now\\. New checkouts aren’t holding tickets until ${formatDayTime(UNTIL)}`))).toBeInTheDocument();
    why("All fine");
    fireEvent.click(screen.getByRole("button", { name: "Hold tickets again now" }));
    expect(await screen.findByText("New checkouts hold tickets again.")).toBeInTheDocument();
    expect(send).toHaveBeenCalledWith("evt-1", { reason: "All fine", release: false, stopMinutes: 0 }, getToken);
  });

  it.each([
    ["an API refusal", () => new ApiError(404, "Event not found."), "Event not found."],
    ["an expired session", () => new SessionExpiredError(), "Your session has expired. Sign in again to continue."],
    ["anything else", () => new Error("network"), "Couldn’t change the ticket holds. Try again."],
  ] as const)("%s is said, and the form stays open with its reason", async (_, error, text) => {
    send.mockRejectedValue(error());
    open();
    why();
    fireEvent.click(screen.getByRole("button", { name: "Stop holding and release" }));
    expect((await screen.findByRole("alert")).textContent).toBe(text);
    expect(screen.getByRole("textbox", { name: "Reason" })).toHaveValue("On sale checked");
  });

  it("what's held can't be read: said, and a change can still be made", async () => {
    read.mockRejectedValue(new Error("network"));
    open();
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn’t check what’s held. You can still make a change.");
    await waitFor(() => expect(screen.getByRole("button", { name: "Stop holding and release" })).toBeEnabled());
  });
});
