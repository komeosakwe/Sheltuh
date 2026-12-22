// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SameEventPanel, { GROUPS_NOT_ON } from "@/components/dashboard/SameEventPanel";
import { ApiError } from "@/lib/api/client";
import type { EventGroupOption } from "@/lib/api/event-groups";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/** "Same event, other dates" under the event editor: which events are this one on another date. */

const getEventGroup = vi.fn();
const setEventGroup = vi.fn();
vi.mock("@/lib/api/event-groups", () => ({
  getEventGroup: (...args: unknown[]) => getEventGroup(...args),
  setEventGroup: (...args: unknown[]) => setEventGroup(...args),
}));

afterEach(cleanup);
beforeEach(() => {
  getEventGroup.mockReset();
  setEventGroup.mockReset();
});

function option(eventId: string, overrides: Partial<EventGroupOption> = {}): EventGroupOption {
  return {
    eventId,
    title: "JME",
    startsAt: "2099-01-16T09:00:00.000Z",
    timeZone: "Australia/Melbourne",
    venueName: "The Tote",
    suburb: "Collingwood",
    state: "VIC",
    status: "published",
    sameTitle: true,
    selected: false,
    otherGroup: [],
    ...overrides,
  };
}
const SYDNEY = option("sydney", { venueName: "Oxford Art Factory", suburb: "Darlinghurst", state: "NSW", timeZone: "Australia/Sydney" });
const PERTH = option("perth", { status: "draft", selected: true });
const OTHER = option("other", { title: "Night Market", sameTitle: false });
const answer = (options: EventGroupOption[]) => ({ eventId: "evt-1", options });

function renderPanel(props: Partial<Parameters<typeof SameEventPanel>[0]> = {}) {
  return render(
    <FakeAuthProvider value={fakeAuthValue()}>
      <SameEventPanel eventId="evt-1" {...props} />
    </FakeAuthProvider>,
  );
}
const save = () => act(async () => void fireEvent.click(screen.getByRole("button", { name: "Save dates" })));

describe("SameEventPanel", () => {
  it("lists same-title dates first, linked ones ticked, the rest behind Other events", async () => {
    getEventGroup.mockResolvedValue(answer([SYDNEY, PERTH, OTHER]));
    renderPanel();
    const sydney = await screen.findByRole("checkbox", { name: /Oxford Art Factory/ });
    expect(sydney).not.toBeChecked();
    expect(sydney).toHaveAccessibleName("JME Fri 16 Jan 2099, 8:00 pm · Oxford Art Factory, Darlinghurst, NSW");
    expect(screen.getByRole("checkbox", { name: /Draft$/ })).toBeChecked();
    const rest = screen.getByText("Other events (1)").closest("details") as HTMLElement;
    expect(rest).not.toHaveAttribute("open");
    expect(within(rest).getByText("Night Market")).toBeInTheDocument();
    expect(getEventGroup).toHaveBeenCalledWith("evt-1", expect.any(Function), { admin: false });
  });

  it("sends the whole set, not only what changed, and says it can take a few minutes", async () => {
    getEventGroup.mockResolvedValue(answer([SYDNEY, PERTH, OTHER]));
    setEventGroup.mockResolvedValue(answer([{ ...SYDNEY, selected: true }, PERTH, OTHER]));
    renderPanel();
    fireEvent.click(await screen.findByRole("checkbox", { name: /Oxford Art Factory/ }));
    await save();
    expect(setEventGroup).toHaveBeenCalledWith("evt-1", ["sydney", "perth"], expect.any(Function), { admin: false });
    expect(screen.getByRole("status")).toHaveTextContent("Saved. Linked to 2 other dates. It can take a few minutes to show.");
  });

  it("ticks and unticks a date already in a group with the rest of that group, and says so", async () => {
    const one = option("one", { venueName: "The Corner", otherGroup: ["two", "three"] });
    const two = option("two", { suburb: "Fitzroy", otherGroup: ["one", "three"] });
    const three = option("three", { title: "JME late show", sameTitle: false, suburb: "Richmond", otherGroup: ["one", "two"] });
    getEventGroup.mockResolvedValue(answer([one, two, three, SYDNEY]));
    setEventGroup.mockResolvedValue(answer([one, two, three, SYDNEY]));
    renderPanel();
    const box = await screen.findByRole("checkbox", { name: /The Corner/ });
    expect(box).toHaveAccessibleDescription(
      /^Already one card with Fri 16 Jan 2099, 8:00 pm, Fitzroy, VIC; .*Richmond, VIC\. They’re ticked together\.$/,
    );
    const rest = screen.getByText("Other events (1)").closest("details") as HTMLElement;
    expect(rest).not.toHaveAttribute("open");
    fireEvent.click(box);
    for (const name of [/The Corner/, /Fitzroy/, /late show/]) expect(screen.getByRole("checkbox", { name })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Oxford Art Factory/ })).not.toBeChecked();
    expect(rest).toHaveAttribute("open");
    expect(screen.getByRole("status")).toHaveTextContent("Ticked with its 2 linked dates.");

    // Unticking any one of them unticks them all, so none is taken alone.
    fireEvent.click(screen.getByRole("checkbox", { name: /Fitzroy/ }));
    for (const name of [/The Corner/, /Fitzroy/, /late show/]) expect(screen.getByRole("checkbox", { name })).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: /late show/ }));
    await save();
    expect(setEventGroup).toHaveBeenCalledWith("evt-1", ["one", "two", "three"], expect.any(Function), { admin: false });
  });

  it("sends a linked date the list was too long to show", async () => {
    getEventGroup.mockResolvedValue(answer([option("one", { otherGroup: ["unlisted"] })]));
    setEventGroup.mockResolvedValue(answer([]));
    renderPanel();
    const box = await screen.findByRole("checkbox");
    expect(box).toHaveAccessibleDescription("Already one card with 1 other date. They’re ticked together.");
    fireEvent.click(box);
    await save();
    expect(setEventGroup).toHaveBeenCalledWith("evt-1", ["one", "unlisted"], expect.any(Function), { admin: false });
  });

  it("unticking every date sends an empty set", async () => {
    getEventGroup.mockResolvedValue(answer([PERTH]));
    setEventGroup.mockResolvedValue(answer([{ ...PERTH, selected: false }]));
    renderPanel({ admin: true });
    fireEvent.click(await screen.findByRole("checkbox"));
    await save();
    expect(setEventGroup).toHaveBeenCalledWith("evt-1", [], expect.any(Function), { admin: true });
    expect(screen.getByRole("status")).toHaveTextContent("Saved. This event has its own card.");
  });

  it("says grouping isn't switched on yet on a 503, with nothing to press", async () => {
    getEventGroup.mockRejectedValue(new ApiError(503, "Grouping dates isn't available yet. Try again later."));
    renderPanel();
    expect(await screen.findByText(GROUPS_NOT_ON)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a load error with Try again", async () => {
    getEventGroup.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(answer([]));
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load your other events. Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No other upcoming events to link yet.")).toBeInTheDocument();
  });

  it("shows the API's reason when a save is refused, and keeps the ticks", async () => {
    getEventGroup.mockResolvedValue(answer([SYDNEY]));
    setEventGroup.mockRejectedValue(
      new ApiError(400, "Check the highlighted fields.", { eventIds: "Choose from the same organiser's events. One of these can't be used." }),
    );
    renderPanel();
    fireEvent.click(await screen.findByRole("checkbox"));
    await save();
    expect(screen.getByRole("alert")).toHaveTextContent("One of these can't be used.");
    expect(screen.getByRole("group", { name: "Other dates of this event" })).toHaveAccessibleDescription(/can't be used/);
    expect(screen.getByRole("checkbox")).toBeChecked();
  });

  it("an expired session: claims the page's sign-in form, shows it only when it has it, and keeps the ticks", async () => {
    getEventGroup.mockResolvedValue(answer([SYDNEY]));
    setEventGroup.mockRejectedValue(new SessionExpiredError());
    const onClaimReauth = vi.fn();
    const view = renderPanel({ reauthOwner: null, onClaimReauth });
    fireEvent.click(await screen.findByRole("checkbox"));
    await save();
    expect(onClaimReauth).toHaveBeenLastCalledWith("same-event");
    expect(screen.queryByLabelText("Password")).toBeNull();
    view.rerender(
      <FakeAuthProvider value={fakeAuthValue()}>
        <SameEventPanel eventId="evt-1" reauthOwner="same-event" onClaimReauth={onClaimReauth} />
      </FakeAuthProvider>,
    );
    await waitFor(() => expect(screen.getByLabelText("Password")).toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("Your session has expired. Sign in again below, then save again.");
    expect(screen.getByRole("checkbox")).toBeChecked();
  });
});
