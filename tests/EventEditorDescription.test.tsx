// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventEditor from "@/components/dashboard/EventEditor";
import { ApiError } from "@/lib/api/client";
import type { EventRecord } from "@/lib/api/types";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { currentStep, showStep } from "./test-utils/editorSteps";
import { stubMatchMedia, unstubMatchMedia } from "./test-utils/pinMapStub";

// The suburb table and map, stubbed: these tests are about the description's API error.
vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const updateEventDraft = vi.fn();
vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    isPayoutsRequiredError: actual.isPayoutsRequiredError,
    isRefundPolicyTightenedError: actual.isRefundPolicyTightenedError,
    publishConflictCode: actual.publishConflictCode,
    updateEventDraft: (...args: unknown[]) => updateEventDraft(...args),
    createEventDraft: vi.fn(),
    publishEvent: vi.fn(),
    uploadEventImage: vi.fn(),
    deleteEventImage: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  unstubMatchMedia();
});
beforeEach(() => {
  stubMatchMedia();
  updateEventDraft.mockReset();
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
  ticketTypes: [{ id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 }],
  ticketingMode: "sheltuh",
  status: "draft",
  moderationLog: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

// The API's message (lib/server/message-input.ts, parseMessageText with the "Descriptions" label).
const MESSAGE = "Descriptions can't contain control, invisible or text-direction characters.";

describe("EventEditor — the description's API error", () => {
  it("shows fieldErrors.description under the description, which is invalid, described by it and focused on its step", async () => {
    updateEventDraft.mockRejectedValue(new ApiError(400, "Please fix the highlighted fields.", { description: MESSAGE }));
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={EVENT} onSaved={vi.fn()} />
      </FakeAuthProvider>,
    );
    const description = document.getElementById("description");
    if (!(description instanceof HTMLTextAreaElement)) throw new Error("no description field");
    fireEvent.change(description, { target: { value: "Tickets ‮eerf‬ at the door" } });
    showStep(3);
    fireEvent.click(screen.getByRole("button", { name: /^Save draft/ }));

    await waitFor(() => expect(screen.getByText(MESSAGE)).toBeInTheDocument());
    expect(updateEventDraft.mock.calls[0][1]).toMatchObject({ description: "Tickets ‮eerf‬ at the door" });
    expect(currentStep()).toBe(1);
    expect(description).toHaveAttribute("aria-invalid", "true");
    expect(description).toHaveAccessibleDescription(MESSAGE);
    await waitFor(() => expect(description).toHaveFocus());
    // What they typed is kept, so they can find and fix the character.
    expect(description).toHaveValue("Tickets ‮eerf‬ at the door");
  });
});
