import { describe, expect, it } from "vitest";
import { publishChecklist } from "@/components/dashboard/editor/publish-checklist";
import { manageMoreItems } from "@/components/dashboard/editor/manage/manage-more-items";
import { PAYOUTS_NEEDED_ID } from "@/components/dashboard/editor/editor-ids";
import type { EventRecord } from "@/lib/api/types";

// The Publish panel's "Still to do" rows (publish-checklist.ts) and the Manage page's More menu (manage-more-items.ts).

const ready = {
  problems: {},
  venueLocation: { hasPin: true },
  dateProblem: null,
  start: { date: "2027-03-06" },
  end: { date: "2027-03-06" },
  ticketProblem: undefined,
  controlForKey: (key: string) => key,
  external: false,
  payoutsNeeded: false,
  payoutsError: null,
  showPicture: false,
  logoNeeded: false,
};

describe("publishChecklist", () => {
  it("has no row when nothing is missing", () => {
    expect(publishChecklist(ready)).toEqual([]);
  });

  it("has a row for each thing missing, with where to fix it", () => {
    const rows = publishChecklist({
      ...ready,
      problems: { title: "Enter a title.", venueAddress: "Enter the address.", start: "Enter the start." },
      start: { date: "" },
      venueLocation: { hasPin: false },
    });
    expect(rows.map((row) => row.key)).toEqual(["title", "venue", "pin", "when"]);
    expect(rows.find((row) => row.key === "venue")?.goTo?.id).toBe("venueAddress");
    expect(rows.find((row) => row.key === "when")?.goTo?.id).toBe("start-date");
  });

  it("goes to the time once the date is in, and to the end when the start is fine", () => {
    expect(publishChecklist({ ...ready, problems: { start: "x" } })[0].goTo?.id).toBe("start-time");
    expect(publishChecklist({ ...ready, problems: { end: "x" }, end: { date: "" } })[0].goTo?.id).toBe("end-date");
  });

  it("says why a typed date can't be published", () => {
    const [row] = publishChecklist({ ...ready, dateProblem: "This event has already ended" });
    expect(row).toMatchObject({ key: "when", word: "This event has already ended" });
  });

  it("points a ticket problem at its control, with its own words", () => {
    const [row] = publishChecklist({
      ...ready,
      problems: { "ticket-0-price": "Enter a price." },
      ticketProblem: "ticket-0-price",
      controlForKey: (key) => `control:${key}`,
    });
    expect(row).toMatchObject({ key: "tickets", word: "Enter a price.", goTo: { id: "control:ticket-0-price" } });
  });

  it("asks for the refund days only for tickets sold on Sheltüh", () => {
    const problems = { refundDays: "Enter the days." };
    expect(publishChecklist({ ...ready, problems }).map((row) => row.key)).toEqual(["refund"]);
    expect(publishChecklist({ ...ready, problems, external: true })).toEqual([]);
  });

  it("asks for payouts once: not while the server's refusal is on screen", () => {
    const [row] = publishChecklist({ ...ready, payoutsNeeded: true });
    expect(row).toMatchObject({ key: "payouts", wordId: PAYOUTS_NEEDED_ID, payoutsLink: true });
    expect(publishChecklist({ ...ready, payoutsNeeded: true, payoutsError: "Set up payouts first." })).toEqual([]);
  });

  it("asks for a profile picture while the field is shown without one", () => {
    expect(publishChecklist({ ...ready, showPicture: true, logoNeeded: true }).map((row) => row.key)).toEqual(["logo"]);
    expect(publishChecklist({ ...ready, showPicture: true, logoNeeded: false })).toEqual([]);
  });
});

describe("manageMoreItems", () => {
  const event = { eventId: "evt 1", slug: "neon-static" } as EventRecord;
  const base = {
    setPreviewOpen: () => {},
    publicPath: null,
    copyEventLink: () => {},
    current: event,
    eventPath: "evt%201",
    duplicateEvent: async () => {},
    buyersOpen: false,
    downloadAttendees: async () => {},
    external: false,
    published: false,
    setPanel: () => {},
    locked: false,
    saving: false,
    onSave: () => {},
  };
  const keys = (items: ReturnType<typeof manageMoreItems>) => items.map((item) => item.key);

  it("a draft: preview, links, duplicate, the seat map and Save changes; nothing to copy or download yet", () => {
    const items = manageMoreItems(base);
    expect(keys(items)).toEqual(["preview", "copy-link", "tracking-links", "duplicate", "attendees", "seat-map", "save"]);
    expect(items.find((item) => item.key === "copy-link")?.disabled).toBe(true);
    expect(items.find((item) => item.key === "attendees")?.disabled).toBe(true);
    expect(items.find((item) => item.key === "tracking-links")?.href).toBe("/dashboard/events/evt%201/analytics#links");
  });

  it("a live event: its link, its QR code and messaging; no Save changes once it's locked", () => {
    const copied: string[] = [];
    const items = manageMoreItems({
      ...base,
      publicPath: "/events/neon-static",
      copyEventLink: (path) => copied.push(path),
      buyersOpen: true,
      published: true,
      locked: true,
    });
    expect(keys(items)).toEqual(["preview", "copy-link", "tracking-links", "duplicate", "attendees", "qr-code", "seat-map", "message"]);
    items.find((item) => item.key === "copy-link")?.onSelect?.();
    expect(copied).toEqual(["/events/neon-static"]);
  });

  it("an event ticketed elsewhere has no seat map", () => {
    expect(keys(manageMoreItems({ ...base, external: true }))).not.toContain("seat-map");
  });

  it("Save changes says so while saving, and submits the form", () => {
    let saved = 0;
    const save = manageMoreItems({ ...base, saving: true, onSave: () => (saved += 1) }).find((item) => item.key === "save");
    expect(save?.label).toBe("Saving…");
    save?.onSelect?.();
    expect(saved).toBe(1);
  });
});
