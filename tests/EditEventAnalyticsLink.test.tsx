// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import EditEventPageContent, { editEventPageTitle } from "@/components/dashboard/EditEventPageContent";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

// The suburb table, stubbed: these tests aren't about the suburb (tests/VenueSuburbField.test.tsx is).
vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());

vi.mock("next/navigation", () => ({ useParams: () => ({ eventId: "evt-1" }) }));
vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ loading: false, organiser: { organiserId: "org-1", status: "approved" }, error: null, refetch: vi.fn() }),
}));
const getMyEvent = vi.fn();
vi.mock("@/lib/api/events", () => ({
  getMyEvent: (...args: unknown[]) => getMyEvent(...args),
}));
// The panel for the event's other dates is covered in SameEventPanel.test.tsx.
vi.mock("@/lib/api/event-groups", () => ({ getEventGroup: () => new Promise(() => {}), setEventGroup: vi.fn() }));
vi.mock("@/components/dashboard/EventEditor", () => ({ default: () => <p>Editor</p> }));

afterEach(() => {
  cleanup();
  getMyEvent.mockReset();
});

function renderPage(status: string, extra: Record<string, unknown> = {}) {
  getMyEvent.mockResolvedValue({ eventId: "evt-1", title: "Night Market", status, ...extra });
  render(
    <FakeAuthProvider value={fakeAuthValue()}>
      <EditEventPageContent />
    </FakeAuthProvider>,
  );
}

describe("EditEventPageContent", () => {
  // The event's other pages (Insights, Orders, Attendees, Check-in) and its QR code moved into the Manage event
  // page's tabs and More menu (FINAL frame 807:11475): tests/ManageEvent.test.tsx.
  it.each([
    ["draft", "Edit event"],
    ["rejected", "Edit event"],
    // The dashboard's "View submission" leads here: not a locked "Edit event".
    ["pending_review", "Your submission"],
    ["published", "Your event"],
  ])("a %s event's h1 is %s", async (status, title) => {
    renderPage(status);
    await screen.findByText("Editor");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(title);
  });

  it("has the event's other dates under the editor", async () => {
    renderPage("published");
    await screen.findByText("Editor");
    expect(screen.getByRole("region", { name: "Same event, other dates" })).toBeInTheDocument();
  });

  it("says Edit event while it loads", () => {
    expect(editEventPageTitle(null)).toBe("Edit event");
  });
});
