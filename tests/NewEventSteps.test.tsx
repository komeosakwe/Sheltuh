// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventEditor, { pickerDate, pickerTime } from "@/components/dashboard/EventEditor";
import type { EventRecord } from "@/lib/api/types";
import { describeBookingFeeShort } from "@/lib/fees";
import { showStep } from "./test-utils/editorSteps";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { CONFIRMED_PIN_LOCATION, stubMatchMedia, unstubMatchMedia } from "./test-utils/pinMapStub";

/**
 * The New event steps as Latte's FINAL frames draw them (807:11955 Step 1, 807:12112 Step 2, 807:12226 Step 3,
 * 807:12351 the phone): the dates and times written "Fri 6 Mar 2027" and "8:00 pm", the bar's buttons per step,
 * the booking fee's line from lib/fees.ts, the Payouts row and the followers line on Publish.
 */
vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const getPayoutAccount = vi.fn();
vi.mock("@/lib/api/organisers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/organisers")>()),
  getPayoutAccount: (...args: unknown[]) => getPayoutAccount(...args),
}));
vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    isPayoutsRequiredError: actual.isPayoutsRequiredError,
    isRefundPolicyTightenedError: actual.isRefundPolicyTightenedError,
    publishConflictCode: actual.publishConflictCode,
    updateEventDraft: vi.fn(),
    createEventDraft: vi.fn(),
    publishEvent: vi.fn(),
    uploadEventImage: vi.fn(),
    deleteEventImage: vi.fn(),
  };
});

beforeEach(() => stubMatchMedia());
afterEach(() => {
  cleanup();
  unstubMatchMedia();
});

const EVENT: EventRecord = {
  organiserId: "org-1",
  eventId: "evt-1",
  slug: "neon-static",
  title: "Neon Static",
  description: "Four bands.",
  category: "live-music",
  venueName: "The Tote",
  venueAddress: "71 Johnston St",
  suburb: "Collingwood",
  startsAt: "2027-03-06T09:00:00.000Z",
  endsAt: "2027-03-06T12:30:00.000Z",
  organiserName: "Static Collective",
  location: CONFIRMED_PIN_LOCATION,
  ticketTypes: [{ id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 }],
  ticketingMode: "sheltuh",
  status: "draft",
  moderationLog: [],
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-20T01:02:03.456Z",
};

function renderNew(props: { followerCount?: number | null; payoutsEnabled?: boolean } = {}) {
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
      <EventEditor getToken={vi.fn().mockResolvedValue("token")} onSaved={vi.fn()} organiserName="Static Collective" {...props} />
    </FakeAuthProvider>,
  );
}

const barButtons = () =>
  within(document.querySelector<HTMLElement>("[data-edit-bar]") as HTMLElement)
    .getAllByRole("button")
    .map((button) => button.textContent);

describe("the frames' date and time", () => {
  it("writes a date as the frames do, with its weekday", () => {
    expect(pickerDate("2026-12-04")).toBe("Fri 4 Dec 2026");
    expect(pickerDate("2027-03-06")).toBe("Sat 6 Mar 2027");
    expect(pickerDate("")).toBe("");
    expect(pickerDate("06/03/2027")).toBe("");
  });

  it("writes a time in 12 hours with a lower-case am or pm", () => {
    expect(pickerTime("20:00")).toBe("8:00 pm");
    expect(pickerTime("23:30")).toBe("11:30 pm");
    expect(pickerTime("00:15")).toBe("12:15 am");
    expect(pickerTime("12:00")).toBe("12:00 pm");
    expect(pickerTime("")).toBe("");
  });

  it("draws the chosen date and time over their inputs, which keep the value (and are what's read out)", () => {
    renderNew();
    const date = screen.getByLabelText("Starts · date");
    const time = screen.getByLabelText("Start time");
    fireEvent.change(date, { target: { value: "2027-03-06" } });
    fireEvent.change(time, { target: { value: "20:00" } });
    expect(date).toHaveValue("2027-03-06");
    expect(time).toHaveValue("20:00");
    const shown = (input: HTMLElement) => input.parentElement?.querySelector("span[aria-hidden='true']")?.textContent;
    expect(shown(date)).toBe("Sat 6 Mar 2027");
    expect(shown(time)).toBe("8:00 pm");
    // The input's own text is hidden only while it shows the drawn value (not when focused, to type in).
    expect(date.className).toContain("[&:not(:focus)]:text-transparent");
  });
});

describe("the bar on each step", () => {
  it("a new event: Save draft and Next: Tickets, then Back and Next: Publish, then Back and Submit for review", () => {
    renderNew();
    expect(barButtons()).toEqual(["Save draft", "Next: Tickets"]);
    showStep(2);
    expect(barButtons()).toEqual(["Back", "Next: Publish"]);
    showStep(3);
    expect(barButtons()).toEqual(["Back", "Submit for review"]);
  });

  it("with reserved seating, a new event's save (on to its seat map) stays on every step", () => {
    renderNew();
    showStep(2);
    fireEvent.change(screen.getByRole("combobox", { name: "Seating" }), { target: { value: "reserved" } });
    expect(barButtons()).toContain("Save draft and set up seats");
  });
});

describe("Tickets and Publish", () => {
  it("the booking fee's line comes from lib/fees.ts", () => {
    renderNew();
    showStep(2);
    expect(screen.getByText(`${describeBookingFeeShort()} per paid ticket. Free tickets are free.`)).toBeInTheDocument();
  });

  it("Payouts names the bank Stripe pays (frame 807:12226: \"CommBank •••• 2210\")", async () => {
    getPayoutAccount.mockClear();
    getPayoutAccount.mockResolvedValue({ account: { bankName: "CommBank", last4: "2210" } });
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={EVENT} onSaved={vi.fn()} payoutsEnabled />
      </FakeAuthProvider>,
    );
    // Not read until the Publish step is shown.
    expect(getPayoutAccount).not.toHaveBeenCalled();
    showStep(3);
    const row = document.querySelector<HTMLElement>("[data-check='payouts']");
    await waitFor(() => expect(row).toHaveTextContent("CommBank •••• 2210"));
    expect(getPayoutAccount).toHaveBeenCalledTimes(1);
    expect(row).toHaveAttribute("data-state", "done");
  });

  it("Payouts reads the Stripe account as connected while Stripe can't name the bank", () => {
    getPayoutAccount.mockResolvedValue({ account: null });
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={EVENT} onSaved={vi.fn()} payoutsEnabled />
      </FakeAuthProvider>,
    );
    showStep(3);
    const row = document.querySelector<HTMLElement>("[data-check='payouts']");
    expect(row).toHaveAttribute("data-state", "done");
    expect(row).toHaveTextContent("Stripe account · Connected");
  });

  it("says how many followers hear about it when that's known, and just 'your followers' when not", () => {
    renderNew({ followerCount: 214 });
    showStep(3);
    expect(screen.getByText(/we email your 214 followers when it goes live\./)).toBeInTheDocument();
    cleanup();
    renderNew({ followerCount: null });
    showStep(3);
    expect(screen.getByText(/we email your followers when it goes live\./)).toBeInTheDocument();
  });
});
