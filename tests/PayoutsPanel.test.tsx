// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PayoutsPanel from "@/components/dashboard/PayoutsPanel";
import { ApiError } from "@/lib/api/client";
import type { OrganiserPayoutEvent, OrganiserPayouts, OrganiserRecord } from "@/lib/api/types";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

const getMyPayouts = vi.fn();
const getPayoutAccount = vi.fn();
const downloadPayoutStatement = vi.fn();
vi.mock("@/lib/api/organisers", () => ({
  getMyPayouts: (...args: unknown[]) => getMyPayouts(...args),
  getPayoutAccount: (...args: unknown[]) => getPayoutAccount(...args),
  downloadPayoutStatement: (...args: unknown[]) => downloadPayoutStatement(...args),
  connectStripeOnboarding: vi.fn(),
  refreshStripeConnectStatus: vi.fn(),
}));

let organiser: Pick<OrganiserRecord, "organiserId" | "status" | "payoutsEnabled"> | null = null;
vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ loading: false, organiser, error: null, refetch: vi.fn() }),
}));

const saveBlob = vi.fn();
vi.mock("@/components/analytics/ExportCsvButton", () => ({ saveBlob: (...args: unknown[]) => saveBlob(...args) }));

beforeEach(() => {
  getMyPayouts.mockReset();
  getPayoutAccount.mockReset();
  getPayoutAccount.mockResolvedValue({ account: null });
  downloadPayoutStatement.mockReset();
  saveBlob.mockReset();
  organiser = { organiserId: "org-1", status: "approved", payoutsEnabled: true };
});
afterEach(cleanup);

function item(overrides: Partial<OrganiserPayoutEvent> = {}): OrganiserPayoutEvent {
  return {
    eventId: "evt-1",
    title: "Neon Static",
    endsAt: "2026-11-01T13:00:00.000Z",
    paidOutCents: 0,
    pendingCents: 4550,
    sentCents: 0,
    dueAt: "2026-11-03T13:00:00.000Z",
    ...overrides,
  };
}

function payouts(overrides: Partial<OrganiserPayouts> = {}): OrganiserPayouts {
  return {
    delayedPayouts: true,
    payoutDelayHours: 48,
    totals: { paidOutCents: 1000, pendingCents: 4550, sentCents: 2000 },
    items: [item()],
    ...overrides,
  };
}

function renderPanel() {
  render(
    <FakeAuthProvider value={fakeAuthValue()}>
      <PayoutsPanel />
    </FakeAuthProvider>,
  );
}

const DELAY_COPY =
  "We send your share about 2 days after your event ends. Stripe then pays your bank, usually in 1–3 business days.";

describe("PayoutsPanel earnings", () => {
  it("links down to the statements once History is long", async () => {
    getMyPayouts.mockResolvedValue(
      payouts({ statementYears: [2026], items: [1, 2, 3, 4].map((n) => item({ eventId: `evt-${n}`, title: `Night ${n}` })) }),
    );
    renderPanel();
    expect(await screen.findByRole("link", { name: "Statements" })).toHaveAttribute("href", "#payout-statements");
  });

  it("names the bank Stripe pays (FINAL 807:11867's \"CommBank •••• 2210\"), this year's three rows, each event's gross and refunds", async () => {
    getPayoutAccount.mockResolvedValue({ account: { bankName: "CommBank", last4: "2210" } });
    getMyPayouts.mockResolvedValue(
      payouts({
        year: { year: 2026, paidOutCents: 1_840_200, absorbedFeesCents: 21_400, refundedCents: 12_900 },
        items: [
          item({ pendingCents: 0, sentCents: 212_900, dueAt: undefined, paidAt: "2026-11-13T02:00:00.000Z", beforeRefundsCents: 218_000, refundedCents: 5_100 }),
        ],
      }),
    );
    renderPanel();
    const next = screen.getByRole("region", { name: "Next payout" });
    expect(await within(next).findByRole("heading", { name: "CommBank •••• 2210" })).toBeInTheDocument();
    const totals = (await screen.findByText("Paid out this year", { selector: "dt" })).closest("dl") as HTMLElement;
    expect(within(totals).getAllByRole("term").map((t) => t.textContent)).toEqual(["Paid out this year", "Booking fees absorbed", "Refunds this year"]);
    expect(within(totals).getAllByRole("definition").map((d) => d.textContent)).toEqual(["A$18,402", "A$214", "A$129"]);
    const row = within(screen.getByRole("region", { name: "History" })).getByRole("heading", { name: "Neon Static" }).closest("li") as HTMLElement;
    expect(row).toHaveTextContent("Fri 13 Nov");
    expect(row).toHaveTextContent("Gross A$2,180 · Refunds A$51");
    // The truth about timing, never "every Friday"; refunds are those in full.
    expect(screen.getByText(/Buyers paid the booking fee unless you chose to absorb it\. Refunds are tickets refunded in full\. Partial refunds aren’t taken off these amounts\./)).toHaveTextContent(DELAY_COPY);
    expect(screen.queryByText(/every Friday/)).toBeNull();
  });

  it("names a bank Stripe has no name for by its digits, and the Stripe account when it can't say", async () => {
    getPayoutAccount.mockResolvedValue({ account: { bankName: null, last4: "0042" } });
    getMyPayouts.mockResolvedValue(payouts());
    renderPanel();
    expect(await screen.findByRole("heading", { name: "Bank account •••• 0042" })).toBeInTheDocument();
    cleanup();
    getPayoutAccount.mockRejectedValue(new ApiError(500, "Stripe down"));
    renderPanel();
    await waitFor(() => expect(getPayoutAccount).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("heading", { name: "Stripe account · Connected" })).toBeInTheDocument();
  });

  it("Download statements saves this year's CSV, and an earlier year's from its link", async () => {
    const csv = new Blob(["Event,Ended\n"], { type: "text/csv" });
    downloadPayoutStatement.mockResolvedValue(csv);
    getMyPayouts.mockResolvedValue(payouts({ statementYears: [2026, 2025] }));
    renderPanel();
    // A short History: the statements are right under it, so there's no jump link to them.
    await screen.findByRole("button", { name: "Download statements for 2026 (CSV)" });
    expect(screen.queryByRole("link", { name: "Statements" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Download statements for 2026 (CSV)" }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(csv, "sheltuh-payouts-2026.csv"));
    expect(downloadPayoutStatement).toHaveBeenCalledWith(2026, expect.any(Function));
    fireEvent.click(screen.getByRole("button", { name: "Download the 2025 statement (CSV)" }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(csv, "sheltuh-payouts-2025.csv"));

    downloadPayoutStatement.mockRejectedValue(new ApiError(429, "Too many downloads. Try again later."));
    fireEvent.click(screen.getByRole("button", { name: "Download statements for 2026 (CSV)" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many downloads. Try again later.");
  });

  it("has no statements without a year to show", async () => {
    getMyPayouts.mockResolvedValue(payouts({ statementYears: [] }));
    renderPanel();
    await screen.findByRole("heading", { name: "Neon Static" });
    expect(screen.queryByRole("button", { name: /Download statements/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Statements" })).toBeNull();
  });

  it("lays the money out as FINAL 807:11867: Next payout with the account row, the total, History rows with pills", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-02T00:00:00.000Z") });
    getMyPayouts.mockResolvedValue(
      payouts({
        totals: { paidOutCents: 1000, pendingCents: 5050, sentCents: 200000 },
        items: [
          item(),
          item({ eventId: "evt-2", title: "Late Bloom", pendingCents: 0, sentCents: 200000, dueAt: undefined }),
          item({ eventId: "evt-3", title: "Tape Swap", pendingCents: 500, dueAt: "2026-11-01T00:00:00.000Z", paidOutCents: 1000 }),
        ],
      }),
    );
    renderPanel();

    // The Stripe account row sits in the Next payout card, with Change.
    const next = screen.getByRole("region", { name: "Next payout" });
    expect(within(next).getByRole("heading", { name: /Stripe account/ })).toBeInTheDocument();
    expect(within(next).getByRole("button", { name: "Change payout details" })).toBeInTheDocument();
    expect(await screen.findByText((text) => text.startsWith(DELAY_COPY))).toBeInTheDocument();
    // What's pending (grouped thousands, cents only when there are some), when it's due, from which events.
    expect(within(next).getByText("A$50.50")).toBeInTheDocument();
    expect(within(next).getByText(/^Goes out .* · from Neon Static and Tape Swap$/)).toBeInTheDocument();

    const totals = screen.getByText("Paid out so far", { selector: "dt" }).closest("dl")!;
    expect(within(totals).getByText("A$2,010")).toBeInTheDocument();
    expect(getMyPayouts).toHaveBeenCalledWith(expect.any(Function), { limit: 20 });

    const history = screen.getByRole("region", { name: "History" });
    const first = within(history).getByRole("heading", { name: "Neon Static" }).closest("li")!;
    expect(first).toHaveAttribute("data-payout-row", "scheduled");
    expect(first).toHaveTextContent("Scheduled");
    expect(first).toHaveTextContent("A$45.50");
    const second = within(history).getByRole("heading", { name: "Late Bloom" }).closest("li")!;
    expect(second).toHaveTextContent("Paid");
    expect(second).toHaveTextContent("Ended");
    expect(second).toHaveTextContent("A$2,000");
    // Due but not sent yet: Processing; partly paid, so the parts are spelt out.
    const third = within(history).getByRole("heading", { name: "Tape Swap" }).closest("li")!;
    expect(third).toHaveTextContent("Processing");
    expect(third).toHaveTextContent("A$15");
    expect(third).toHaveTextContent("A$10 paid · A$5 processing");
    vi.useRealTimers();
  });

  it("before payouts are set up: the account card with Connect with Stripe, and no Next payout card with nothing pending", async () => {
    organiser = { organiserId: "org-1", status: "approved", payoutsEnabled: false };
    getMyPayouts.mockResolvedValue(payouts({ items: [], totals: { paidOutCents: 0, pendingCents: 0, sentCents: 0 } }));
    renderPanel();
    expect(screen.getByRole("heading", { name: "Stripe account" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect with Stripe" })).toBeInTheDocument();
    expect(await screen.findByText("No ticket sales yet.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Next payout" })).toBeNull();
  });

  it("says nothing about the delay when payouts aren't delayed", async () => {
    getMyPayouts.mockResolvedValue(payouts({ delayedPayouts: false }));
    renderPanel();
    await screen.findByRole("heading", { name: "Neon Static" });
    expect(screen.queryByText((text) => text.includes("about 2 days after your event ends"))).toBeNull();
  });

  it("shows a loading state, then an empty state with no totals", async () => {
    getMyPayouts.mockResolvedValue(payouts({ items: [], totals: { paidOutCents: 0, pendingCents: 0, sentCents: 0 } }));
    renderPanel();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    expect(await screen.findByText("No ticket sales yet.")).toBeInTheDocument();
    expect(screen.queryByText("Paid out so far", { selector: "dt" })).toBeNull();
    expect(screen.getByText("Nothing waiting to be paid")).toBeInTheDocument();
  });

  it("shows an error, and Try again loads it", async () => {
    getMyPayouts.mockRejectedValueOnce(new ApiError(404, "No organiser application found."));
    getMyPayouts.mockResolvedValueOnce(payouts());
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent("No organiser application found.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Neon Static" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a server error shows a generic message, not its text", async () => {
    getMyPayouts.mockRejectedValue(new ApiError(500, "relation \"x\" does not exist"));
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load your payouts.");
  });

  it("Load more adds the next page, skipping repeats, and goes when there's no more", async () => {
    getMyPayouts.mockResolvedValueOnce(payouts({ nextCursor: "c1" }));
    getMyPayouts.mockResolvedValueOnce(
      payouts({ items: [item(), item({ eventId: "evt-3", title: "Tape Swap" })] }),
    );
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("heading", { name: "Tape Swap" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "Neon Static" })).toHaveLength(1);
    expect(getMyPayouts).toHaveBeenLastCalledWith(expect.any(Function), { limit: 20, cursor: "c1" });
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("a failed Load more keeps the list and says so", async () => {
    getMyPayouts.mockResolvedValueOnce(payouts({ nextCursor: "c1" }));
    getMyPayouts.mockRejectedValueOnce(new Error("offline"));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load more."));
    expect(screen.getByRole("heading", { name: "Neon Static" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
  });

  it("asks for nothing until the application is approved", () => {
    organiser = { organiserId: "org-1", status: "pending" };
    renderPanel();
    expect(screen.getByText("Payouts open once your application is approved.")).toBeInTheDocument();
    expect(getMyPayouts).not.toHaveBeenCalled();
  });
});
