import { fireEvent, render, screen } from "@testing-library/react-native";
import { ApiError } from "~/api/client";
import { doorProblemOf } from "~/door/check-in-errors";
import { DoorEventList } from "~/door/DoorEventList";
import { groupDoorEvents, type DoorEvent } from "~/door/picker";

const NOW = Date.parse("2026-11-28T09:00:00.000Z");

const events: DoorEvent[] = [
  {
    eventId: "a",
    title: "Basement jazz",
    startsAt: "2026-11-28T08:00:00.000Z",
    endsAt: "2026-11-28T12:00:00.000Z",
    timeZone: "Australia/Melbourne",
    state: "VIC",
    venueName: "The Jazzlab",
    suburb: "Brunswick",
    runBy: "organiser",
  },
  {
    eventId: "b",
    title: "Street party",
    startsAt: "2026-11-28T11:00:00.000Z",
    endsAt: "2026-11-28T14:00:00.000Z",
    timeZone: "Australia/Melbourne",
    state: "VIC",
    venueName: "Hosier Lane",
    suburb: "Melbourne",
    runBy: "sheltuh",
  },
];

describe("the door picker's list", () => {
  it("heads each group and names each event for VoiceOver, opening it on a tap", async () => {
    const onOpen = jest.fn();
    await render(<DoorEventList groups={groupDoorEvents(events, NOW)} onOpen={onOpen} />);
    expect(screen.getByRole("header", { name: "On now" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Today" })).toBeTruthy();
    const party = screen.getByRole("link", { name: "Street party. Sat 28 Nov, 10:00 pm – Sun 29 Nov, 1:00 am. Hosier Lane, Melbourne. Sheltüh-run" });
    await fireEvent.press(party);
    expect(onOpen).toHaveBeenCalledWith(events[1]);
    expect(screen.getByRole("link", { name: "Basement jazz. Sat 28 Nov, 7:00 pm – 11:00 pm. The Jazzlab, Brunswick" })).toBeTruthy();
  });
});

describe("why a door can't open", () => {
  it.each([
    [401, "Sheltüh didn’t accept this sign-in", "recheck"],
    [403, "For approved organisers", "back"],
    [404, "Event not found", "back"],
    [409, "Tickets are sold elsewhere", "back"],
    [429, "Too many requests", "retry"],
    [503, "Couldn’t load check-in", "retry"],
    [0, "Couldn’t load check-in", "retry"],
  ])("%i", (status, title, action) => {
    expect(doorProblemOf(new ApiError(status, "Something."))).toMatchObject({ title, action });
  });

  it("never shows a raw error's words", () => {
    expect(doorProblemOf(new TypeError("undefined is not a function")).body).toBe("Check your connection, then try again.");
    expect(doorProblemOf(new ApiError(502, "<html>Bad gateway</html>")).body).toBe("Check your connection, then try again.");
    expect(doorProblemOf(new ApiError(0, "Couldn’t reach Sheltüh.")).body).toBe("Couldn’t reach Sheltüh.");
  });

  it("explains an event whose tickets are sold elsewhere", () => {
    expect(doorProblemOf(new ApiError(409, "x")).body).toBe(
      "This event’s tickets are sold on another site, so there are no Sheltüh tickets to check at its door.",
    );
  });
});
