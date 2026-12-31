// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import type { SalesCard } from "@/lib/sales";
import { crmOf, goBack, logged, NOW, press, replied, settle, showSales, someone, stubBrowser, toast, tried, type } from "./test-utils/sales-page";

const api = vi.hoisted(() => ({
  getSalesCrm: vi.fn(), getSalesRecord: vi.fn(), addSalesPeople: vi.fn(), updateSalesPerson: vi.fn(), deleteSalesPerson: vi.fn(),
  logSales: vi.fn(), deleteSalesLog: vi.fn(), setSalesTargets: vi.fn(),
}));
vi.mock("@/lib/api/sales", async (original) => ({ ...api, isPersonChanged: (await original<typeof import("@/lib/api/sales")>()).isPersonChanged }));
vi.mock("next/navigation", async () => (await import("./test-utils/sales-navigation")).fakeNavigation);
vi.mock("next/link", async () => (await import("./test-utils/sales-navigation")).fakeLink);

const REPLY = someone("Art Club", { stage: "talking", activity: { ...tried("2027-01-10"), ...replied("2027-01-19", "Asked about fees") } });
const QUIET = someone("Old Hall", { track: "venue", stage: "contacted", ownerId: "other", activity: tried("2027-01-01", "2027-01-05", "2027-01-12") });
const NEW = someone("Coffee Co", { track: "sponsor", ownerId: "me" });
const PEOPLE = [REPLY, QUIET, NEW];

let people: SalesCard[];
const answer = (next: SalesCard[]) => {
  people = next;
  api.getSalesCrm.mockImplementation(async () => crmOf(people));
  api.getSalesRecord.mockImplementation(async (id: string) => ({ person: people.find((person) => person.id === id), log: [], moves: [], marks: [] }));
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  for (const mock of Object.values(api)) mock.mockReset();
  answer(PEOPLE);
  api.updateSalesPerson.mockImplementation(async (id: string, changes: Partial<SalesCard>) => {
    people = people.map((person) => (person.id === id ? { ...person, ...changes } : person));
    return people.find((person) => person.id === id);
  });
  localStorage.clear();
  stubBrowser();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const filter = (name: string) => screen.getByRole("combobox", { name });
const next = () => document.querySelector("[data-sales-next]");
/** What a mock answers with, once `land` is called, or fails with, once `fail` is. */
function pending<T>() {
  let land: (value: T) => void = () => {};
  let fail: (err: Error) => void = () => {};
  const answered = new Promise<T>((done, failed) => {
    land = done;
    fail = failed;
  });
  return { answered, land: (value: T) => act(async () => land(value)), fail: (err: Error) => act(async () => fail(err)) };
}
const comeBack = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));

describe("loading", () => {
  it("says when it can't load, and tries again", async () => {
    api.getSalesCrm.mockRejectedValueOnce(new Error("offline"));
    await showSales();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load sales. Try again.");
    expect(screen.getByRole("button", { name: "Add people" })).toBeDisabled();
    await press("Try again");
    expect(screen.getByRole("button", { name: "Reply: Art Club" })).toBeInTheDocument();
  });

  it("says why when the database isn't updated", async () => {
    api.getSalesCrm.mockRejectedValueOnce(new ApiError(503, "x", undefined, { error: "Sales can’t be used until the database is updated." }));
    await showSales();
    expect(screen.getByRole("alert")).toHaveTextContent("Sales can’t be used until the database is updated.");
  });

  it("loads again when the tab comes back, once a minute at most, and keeps what's there when it can't", async () => {
    await showSales();
    await comeBack();
    expect(api.getSalesCrm).toHaveBeenCalledTimes(1);
    vi.setSystemTime(NOW + 61_000);
    api.getSalesCrm.mockRejectedValueOnce(new Error("offline"));
    await comeBack();
    expect(screen.getByRole("alert")).toHaveTextContent(/Couldn’t refresh\. This is from 12:00\s?pm\./);
    expect(screen.getByRole("button", { name: "Reply: Art Club" })).toBeInTheDocument();
    await press("Try again");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("doesn't load under an open record, which may hold a half-written email", async () => {
    await showSales();
    await press("Reply: Art Club");
    vi.setSystemTime(NOW + 61_000);
    await comeBack();
    expect(api.getSalesCrm).toHaveBeenCalledTimes(1);
  });
});

describe("the views", () => {
  it("are links that share one load, each with its own address", async () => {
    await showSales();
    const views = screen.getByRole("navigation", { name: "Sales views" });
    expect(within(views).getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
    for (const [name, search] of [["Pipeline", "?view=pipeline"], ["List", "?view=list"], ["Numbers", "?view=numbers"], ["Today", ""]]) {
      await act(async () => void fireEvent.click(within(views).getByRole("link", { name })));
      expect(window.location.search).toBe(search);
      expect(within(views).getByRole("link", { name })).toHaveAttribute("aria-current", "page");
    }
    expect(api.getSalesCrm).toHaveBeenCalledTimes(1);
  });

  it("an address nobody has falls back to Today", async () => {
    await showSales("?view=nonsense");
    expect(screen.getByRole("heading", { name: /^To do/ })).toBeInTheDocument();
  });

  it("whose people to show carries between views and is remembered", async () => {
    await showSales();
    fireEvent.change(filter("Whose"), { target: { value: "other" } });
    expect(screen.queryByText("Art Club")).toBeNull();
    expect(localStorage.getItem("sheltuh-sales-whose")).toBe("other");
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Pipeline" })));
    expect(filter("Whose")).toHaveValue("other");
  });
});

describe("working through Today", () => {
  it("closes the record once the step is done, and the next person has focus", async () => {
    api.logSales.mockImplementation(async () => {
      const done = logged(REPLY, "call");
      answer([done.person, QUIET, NEW]);
      return done;
    });
    await showSales();
    await press("Reply: Art Club");
    await press("I called");
    await settle();
    expect(api.logSales).toHaveBeenCalledWith("Art Club", "call", "", expect.any(Function));
    expect(screen.queryByRole("dialog")).toBeNull();
    await toast("Saved. Next is Old Hall.");
    expect(next()).toHaveFocus();
    expect(next()).toHaveAccessibleName("Mark as closed: Old Hall");
  });

  it("keeps the record open for a note, which finishes nothing", async () => {
    api.logSales.mockResolvedValue(logged(REPLY, "note", "Runs Fridays"));
    await showSales();
    await press("Reply: Art Club");
    await press("Just a note");
    expect(screen.getByLabelText("Add a note (optional)")).toHaveAccessibleDescription("Write the note first.");
    type("Add a note (optional)", "Runs Fridays");
    await press("Just a note");
    expect(screen.getByRole("dialog", { name: "Art Club" })).toBeInTheDocument();
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    expect(screen.getByLabelText("Add a note (optional)")).toHaveValue("");
  });

  it("marks someone as closed in one press, as no reply", async () => {
    answer([QUIET]);
    await showSales();
    await press("Mark as closed: Old Hall");
    expect(api.updateSalesPerson).toHaveBeenCalledWith(
      "Old Hall",
      { stage: "closed", step: "", closeReason: "no_reply" },
      expect.any(Function),
      { stage: "contacted", step: "", closeReason: "" },
    );
    await toast("Saved. That’s everything for today.");
  });

  it("moves a host in one press when their account is ahead", async () => {
    answer([someone("Night Market", { stage: "talking", activity: tried("2027-01-19"), account: { name: "Night Market", approved: true, liveEvents: 1, ticketsSold: 0, nextEventOn: null, lastEventOn: null } })]);
    await showSales();
    expect(screen.getByText("Their event is live")).toBeInTheDocument();
    await press("Move to Listed: Night Market");
    expect(api.updateSalesPerson.mock.calls[0][1]).toEqual({ stage: "talking", step: "listed" });
  });

  it("says when a step isn't saved, under its button, and they stay next", async () => {
    answer([QUIET]);
    api.updateSalesPerson.mockRejectedValue(new Error("offline"));
    await showSales();
    await press("Mark as closed: Old Hall");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t save that. Try again.");
    expect(screen.getByRole("button", { name: "Mark as closed: Old Hall" })).toBeInTheDocument();
  });

  it("shows what someone else changed instead of saving over it", async () => {
    answer([QUIET]);
    api.updateSalesPerson.mockRejectedValue(new ApiError(409, "Someone else changed this person.", undefined, { code: "person_changed" }));
    api.getSalesRecord.mockResolvedValue({ person: { ...QUIET, activity: { ...QUIET.activity, ...replied("2027-01-20", "Yes please") } }, log: [], moves: [], marks: [] });
    await showSales();
    await press("Mark as closed: Old Hall");
    expect(screen.getByRole("alert")).toHaveTextContent("Someone else changed them just now. Check what’s here, then try again.");
    expect(screen.getByText("Yes please")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reply: Old Hall" })).toBeInTheDocument();
  });

  it("shortens a long name in the message", async () => {
    answer([REPLY, { ...QUIET, org: "The Melbourne Inner North Experimental Sound Collective" }]);
    api.logSales.mockResolvedValue(logged(REPLY, "call"));
    await showSales();
    await press("Open their record");
    await press("I called");
    await toast("Saved. Next is The Melbourne Inner North Experimental…");
  });

  it("says what someone else changed when that takes them out of the queue", async () => {
    answer([QUIET, REPLY]);
    api.updateSalesPerson.mockRejectedValue(new ApiError(409, "Someone else changed this person.", undefined, { code: "person_changed" }));
    api.getSalesRecord.mockResolvedValue({ person: { ...QUIET, stage: "closed", closeReason: "price" }, log: [], moves: [], marks: [] });
    await showSales();
    fireEvent.change(filter("Whose"), { target: { value: "other" } });
    await press("Mark as closed: Old Hall");
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Someone else changed Old Hall just now, so nothing was saved.");
    expect(screen.getByRole("heading", { name: "To do" })).toHaveFocus();
    fireEvent.change(filter("Whose"), { target: { value: "all" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("loads everyone again once a record something was logged in has closed", async () => {
    api.logSales.mockResolvedValue(logged(REPLY, "note", "Runs Fridays"));
    await showSales("?view=list");
    await press("Art Club");
    type("Add a note (optional)", "Runs Fridays");
    await press("Just a note");
    expect(api.getSalesCrm).toHaveBeenCalledTimes(1);
    await press("Close");
    expect(api.getSalesCrm).toHaveBeenCalledTimes(2);
    await press("Art Club");
    await press("Close");
    expect(api.getSalesCrm).toHaveBeenCalledTimes(2);
  });

  describe("when what was being saved lands after they've gone on", () => {
    const late = async (view = "") => {
      await showSales(view);
      const { answered, land } = pending<ReturnType<typeof logged>>();
      api.logSales.mockReturnValue(answered);
      await press(view ? "Art Club" : "Open their record");
      await press("I called");
      await press("Close");
      await settle();
      return () => land(logged(REPLY, "call"));
    };

    it("says so, and leaves someone else's record open with what's typed in it", async () => {
      const land = await late();
      await press(/^Old Hall/);
      await settle();
      type("Add a note (optional)", "Half a note");
      const note = screen.getByLabelText("Add a note (optional)");
      note.focus();
      await land();
      await toast("Saved. Next is Old Hall.");
      const record = screen.getByRole("dialog", { name: "Old Hall" });
      expect(within(record).queryByText("Saved.")).toBeNull();
      expect(note).toHaveFocus();
      // It still knows about the note.
      await press("Close");
      expect(screen.getByRole("dialog", { name: "Discard what you’ve typed?" })).toBeInTheDocument();
    });

    it("says so and leaves focus alone in another view", async () => {
      const land = await late();
      await act(async () => void fireEvent.click(screen.getByRole("link", { name: "List" })));
      screen.getByRole("searchbox").focus();
      await land();
      await toast("Saved.");
      expect(screen.getByRole("searchbox")).toHaveFocus();
    });
  });

  describe("when a save fails after its record has closed", () => {
    const DUE = someone("Art Club", { stage: "talking", nextDate: "2027-01-20", nextStep: "Call them", activity: { ...tried("2027-01-10"), ...replied("2027-01-19") } });
    const offline = new Error("offline");
    const again = "Try again from their record.";
    const discard = () => press("Discard");
    /** Opens Art Club, does `steps`, closes it, and only then fails. */
    const failLate = async (mock: ReturnType<typeof vi.fn>, steps: () => Promise<void>, { err = offline, who = REPLY, typed = false } = {}) => {
      answer([who, QUIET, NEW]);
      await showSales("?view=list");
      await press("Art Club");
      await settle();
      const { answered, fail } = pending<never>();
      mock.mockReturnValueOnce(answered);
      await steps();
      expect(mock).toHaveBeenCalledTimes(1);
      await press("Close");
      if (typed) await discard();
      await settle();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      await fail(err);
    };
    const move = async (to: string | RegExp) => {
      await press("Move");
      await press(to);
    };
    const reason = (name: string) => act(async () => void fireEvent.click(screen.getByRole("radio", { name })));

    it.each<[string, () => Promise<void>, string, { typed?: boolean; who?: SalesCard }?]>([
      ["They replied", () => press("They replied"), "“They replied” wasn’t saved."],
      ["I called", () => press("I called"), "“I called” wasn’t saved."],
      ["I messaged", () => press("I messaged"), "“I messaged” wasn’t saved."],
      ["We met", () => press("We met"), "“We met” wasn’t saved."],
      [
        "a note",
        async () => {
          type("Add a note (optional)", "Asked about dates");
          await press("Just a note");
        },
        "the note wasn’t saved.",
        { typed: true },
      ],
      [
        "an email they sent",
        async () => {
          vi.stubGlobal("open", vi.fn());
          await press("Reply");
          type("Email", "An answer. Reply stop and I won’t write.");
          await press("Copy and open Gmail");
          await press("I’ve sent it");
        },
        "“I’ve sent it” wasn’t saved.",
      ],
    ])("says a log wasn't saved: %s", async (_name, steps, what, options) => {
      await failLate(api.logSales, steps, options);
      expect(screen.getByRole("alert")).toHaveTextContent(`Art Club: ${what} ${again}`);
    });

    it.each<[string, () => Promise<void>, string, { typed?: boolean; who?: SalesCard }?]>([
      ["being asked to stop", () => press("They asked us to stop"), "“They asked us to stop” wasn’t saved and they can still be contacted."],
      [
        "a reminder",
        async () => {
          await press("Set a reminder");
          type("Remind us on", "2027-02-01");
          await press("Save reminder");
        },
        "the reminder wasn’t saved.",
        { typed: true },
      ],
      ["an account", () => press("Unlink"), "their account wasn’t unlinked.", { who: { ...REPLY, organiserId: "org-1", account: { name: "Art Club Events", approved: true, liveEvents: 0, ticketsSold: 0, nextEventOn: null, lastEventOn: null } } }],
      ["a reminder that's done", () => press("Done with the reminder"), "the reminder is still there.", { who: DUE }],
      [
        "details",
        async () => {
          await press("Edit details");
          await settle();
          type("Phone", "0400 000 000");
          await press("Save");
        },
        "what you changed in their details wasn’t saved.",
        { typed: true },
      ],
      [
        "a move",
        async () => {
          await move("Event agreed");
          await press("Cancel");
        },
        "they weren’t moved to Event agreed.",
      ],
      [
        "closing them",
        async () => {
          await move(/^Closed/);
          await reason("No reply");
          await press("Mark as closed");
          await press("Cancel");
        },
        "they weren’t closed.",
      ],
    ])("says a change wasn't saved: %s", async (_name, steps, what, options) => {
      await failLate(api.updateSalesPerson, steps, options);
      expect(screen.getByRole("alert")).toHaveTextContent(`Art Club: ${what} ${again}`);
    });

    it("says they've been marked when only the note with it wasn't saved", async () => {
      await failLate(
        api.logSales,
        async () => {
          type("Add a note (optional)", "Rang to say no");
          await press("They asked us to stop");
        },
        { typed: true },
      );
      expect(screen.getByRole("alert")).toHaveTextContent(`Art Club: the note wasn’t saved, but they won’t be contacted again. ${again}`);
    });

    it("says something logged wasn't removed, or they weren't deleted", async () => {
      const { entry } = logged(REPLY, "call");
      const removeTwice = async () => {
        await press(/^Remove/);
        await press(/^Press again/);
      };
      answer([REPLY]);
      api.getSalesRecord.mockResolvedValue({ person: REPLY, log: [entry], moves: [], marks: [] });
      await showSales("?view=list");
      await press("Art Club");
      const removal = pending<never>();
      api.deleteSalesLog.mockReturnValueOnce(removal.answered);
      await removeTwice();
      await press("Close");
      await press("Art Club");
      await press("Edit details");
      const deletion = pending<never>();
      api.deleteSalesPerson.mockReturnValueOnce(deletion.answered);
      await press("Delete");
      await press(/^Press again to delete them/);
      await press("Close");
      await removal.fail(offline);
      await deletion.fail(offline);
      // Both are kept.
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(`Art Club: what you removed from their history is still there. ${again}`);
      expect(alert).toHaveTextContent(`Art Club: they weren’t deleted. ${again}`);
    });

    it("says why, when it isn't only that it failed", async () => {
      await failLate(api.updateSalesPerson, () => press("They asked us to stop"), { err: new ApiError(409, "x", undefined, { code: "person_changed" }) });
      expect(screen.getByRole("alert")).toHaveTextContent("Someone else changed Art Club just now, so “They asked us to stop” wasn’t saved and they can still be contacted.");
      cleanup();
      api.logSales.mockReset();
      await failLate(api.logSales, () => press("I called"), { err: new ApiError(404, "Not found") });
      // Once, with their name.
      expect(screen.getByRole("alert")).toHaveTextContent("Art Club isn’t in sales any more, so “I called” wasn’t saved.");
    });

    it("stays on every view until it's dismissed", async () => {
      await failLate(api.logSales, () => press("I called"));
      for (const view of ["Pipeline", "Numbers", "Today"]) {
        await act(async () => void fireEvent.click(screen.getByRole("link", { name: view })));
        expect(screen.getByRole("alert")).toHaveTextContent("Art Club: “I called” wasn’t saved.");
      }
      await press(/^Old Hall/);
      await press("Close");
      expect(screen.getByRole("alert")).toHaveTextContent("Art Club: “I called” wasn’t saved.");
      await press("Dismiss");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("link", { name: "Today" })).toHaveFocus();
    });

    it("keeps it off someone else's record, and in their own while that's open", async () => {
      await showSales();
      const { answered, fail } = pending<never>();
      api.logSales.mockReturnValueOnce(answered);
      await press("Open their record");
      await press("I called");
      await press("Close");
      await press(/^Old Hall/);
      await fail(offline);
      expect(within(screen.getByRole("dialog", { name: "Old Hall" })).queryByRole("alert")).toBeNull();
      expect(screen.getByRole("alert")).toHaveTextContent("Art Club: “I called” wasn’t saved.");
      await press("Dismiss");
      api.logSales.mockRejectedValueOnce(offline);
      await press("I called");
      expect(within(screen.getByRole("dialog", { name: "Old Hall" })).getByRole("alert")).toHaveTextContent("Couldn’t save that. Try again.");
      expect(screen.getAllByRole("alert")).toHaveLength(1);
    });

    it("says a step taken on Today wasn't saved once they're in another view", async () => {
      const spent = someone("Old Hall", { track: "venue", stage: "contacted", activity: tried("2026-12-01", "2026-12-05", "2026-12-12") });
      answer([spent]);
      await showSales();
      const { answered, fail } = pending<never>();
      api.updateSalesPerson.mockReturnValueOnce(answered);
      await press(/^Mark as closed/);
      await act(async () => void fireEvent.click(screen.getByRole("link", { name: "List" })));
      await fail(offline);
      expect(screen.getByRole("alert")).toHaveTextContent(`Old Hall: they weren’t closed. ${again}`);
    });
  });

  it("keeps a record open over an email that's being typed, until it's sent", async () => {
    vi.stubGlobal("open", vi.fn());
    api.logSales.mockImplementation(async (_id: string, kind: "call" | "email") => logged(REPLY, kind));
    await showSales();
    await press("Reply: Art Club");
    type("Email", "Half an answer. Reply stop and I won’t write.");
    await press("I called");
    expect(screen.getByRole("dialog", { name: "Art Club" })).toBeInTheDocument();
    expect(screen.queryByText(/Next is/)).toBeNull();
    cleanup();
    answer(PEOPLE);
    await showSales();
    await press("Reply: Art Club");
    type("Email", "An answer. Reply stop and I won’t write.");
    await press("Copy and open Gmail");
    await press("I’ve sent it");
    expect(screen.queryByRole("dialog")).toBeNull();
    await toast("Saved. Next is Old Hall.");
  });

  describe("a load that lands with a record open", () => {
    const LONG = "Runs a monthly night. ".repeat(30);
    const cut = (notes: string) => ({ ...NEW, notes: notes.slice(0, 500), notesCut: true as const });
    /** Coffee Co's record is open and loaded, and everyone's being loaded again. */
    const opened = async () => {
      answer([REPLY, cut(LONG)]);
      let whole: SalesCard = { ...NEW, notes: LONG };
      api.getSalesRecord.mockImplementation(async (id: string) => ({ person: id === NEW.id ? whole : REPLY, log: [], moves: [], marks: [] }));
      api.logSales.mockResolvedValue(logged(REPLY, "note", "x"));
      await showSales("?view=list");
      await press("Art Club");
      type("Add a note (optional)", "x");
      await press("Just a note");
      const { answered, land } = pending<ReturnType<typeof crmOf>>();
      api.getSalesCrm.mockReturnValue(answered);
      await press("Close");
      await press("Coffee Co");
      await press("Edit details");
      type("Notes", `${LONG}And mine.`);
      return { land, change: (notes: string) => (whole = { ...NEW, notes }) };
    };

    it("keeps their whole notes, and what's typed in them", async () => {
      const { land } = await opened();
      // Their record was loaded meanwhile, so everyone's asked for again.
      api.getSalesCrm.mockImplementation(async () => crmOf([REPLY, cut(LONG)]));
      await land(crmOf([REPLY, cut(LONG)]));
      await settle();
      expect(screen.getByLabelText("Notes")).toBeEnabled();
      expect(screen.getByLabelText("Notes")).toHaveValue(`${LONG}And mine.`);
      expect(screen.queryByText(/Someone else changed/)).toBeNull();
      await press("Save");
      expect(api.updateSalesPerson).toHaveBeenCalledWith("Coffee Co", { notes: `${LONG}And mine.` }, expect.any(Function), { notes: LONG });
    });

    it("loads their record again when the start has changed", async () => {
      const { land, change } = await opened();
      const theirs = `Closed for winter. ${LONG}`;
      change(theirs);
      api.getSalesCrm.mockImplementation(async () => crmOf([REPLY, cut(theirs)]));
      await land(crmOf([REPLY, cut(theirs)]));
      await settle();
      expect(screen.getByLabelText("Notes")).toBeEnabled();
      expect(screen.getByLabelText("Notes")).toHaveValue(`${LONG}And mine.`);
      expect(screen.getByText(/Someone else changed this to/)).toHaveTextContent("Closed for winter.");
    });

    it("says so when it hasn't got them any more", async () => {
      const { land } = await opened();
      api.getSalesCrm.mockImplementation(async () => crmOf([REPLY]));
      await land(crmOf([REPLY]));
      await settle();
      expect(within(screen.getByRole("dialog", { name: "Coffee Co" })).getByRole("alert")).toHaveTextContent("This person isn’t in sales any more.");
    });
  });

  it("says when someone else has deleted them", async () => {
    await showSales();
    api.getSalesRecord.mockRejectedValue(new ApiError(404, "Not found"));
    await press("Reply: Art Club");
    const record = screen.getByRole("dialog", { name: "Art Club" });
    expect(within(record).getByRole("alert")).toHaveTextContent("This person isn’t in sales any more.");
    expect(within(record).queryByRole("button", { name: "Move" })).toBeNull();
    await press("Close");
    expect(screen.queryByText("Art Club")).toBeNull();
  });
});

describe("the browser's Back", () => {
  const dialog = () => screen.queryByRole("dialog");
  /** Where Back would go next, by going there. */
  const search = () => window.location.search;

  it("closes an open record, and then leaves the view", async () => {
    await showSales();
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "List" })));
    await press("Art Club");
    expect(dialog()).toBeInTheDocument();
    await goBack();
    expect(dialog()).toBeNull();
    expect(search()).toBe("?view=list");
    await goBack();
    expect(search()).toBe("");
  });

  it("goes straight to the last view after a record was closed with its ✕", async () => {
    await showSales();
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "List" })));
    for (const name of ["Art Club", "Old Hall"]) {
      await press(name);
      await press("Close");
      await settle();
    }
    expect(window.history.state?.salesOpen).toBeUndefined();
    await goBack();
    expect(search()).toBe("");
    expect(dialog()).toBeNull();
  });

  it("closes only the sheet that's over a record", async () => {
    await showSales("?view=list");
    await press("Art Club");
    await press("Move");
    expect(screen.getAllByRole("dialog")).toHaveLength(2);
    await goBack();
    expect(screen.getByRole("dialog", { name: "Art Club" })).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await goBack();
    expect(dialog()).toBeNull();
  });

  it("closes the targets, the filters, and moving someone, before it leaves the view", async () => {
    const list = () => act(async () => void fireEvent.click(screen.getByRole("link", { name: "List" })));
    const sheets = [
      { from: "Numbers", to: "Today", open: () => press("Change targets"), name: "Daily targets", at: "" },
      { from: "List", to: "Pipeline", open: () => press("Move Old Hall"), name: "Move Old Hall to", at: "?view=pipeline" },
    ];
    localStorage.setItem("sheltuh-sales-track", "venue");
    await showSales("?view=numbers");
    for (const { from, to, open, name, at } of sheets) {
      await act(async () => void fireEvent.click(screen.getByRole("link", { name: from })));
      await act(async () => void fireEvent.click(screen.getByRole("link", { name: to })));
      await open();
      expect(screen.getByRole("dialog", { name })).toBeInTheDocument();
      await goBack();
      expect(dialog()).toBeNull();
      expect(search()).toBe(at);
      await act(async () => window.history.forward());
      await settle();
      expect(screen.getByRole("dialog", { name })).toBeInTheDocument();
      await press("Close");
      await settle();
      expect(search()).toBe(at);
      expect(window.history.state?.salesOpen).toBeUndefined();
      await goBack();
      expect(search()).toBe(`?view=${from.toLowerCase()}`);
    }
    await list();
  });

  it("closes the filters on a phone, and keeps what was chosen", async () => {
    stubBrowser({ width: 390 });
    await showSales();
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "List" })));
    for (const [value, close] of [["venue", goBack], ["sponsor", () => press(screen.getAllByRole("button", { name: "Close" })[0])]] as const) {
      await press(/^Filter and sort/);
      type("Track", value);
      await close();
      await settle();
      expect(dialog()).toBeNull();
      expect(search()).toBe(`?view=list&track=${value}`);
      expect(screen.getByRole("heading", { name: "1 of 3 people" })).toBeInTheDocument();
    }
    await goBack();
    expect(search()).toBe("");
  });

  it("closes what was found in Gmail", async () => {
    const mail = { sorting: true, sortingDownSince: null, mailboxes: [], found: [{ id: "f1", email: "kim@brew.test", name: "Kim", org: "Brew Co", track: "sponsor" as const, summary: "" }] };
    api.getSalesCrm.mockImplementation(async () => crmOf(PEOPLE, { mail }));
    await showSales("?view=list");
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Today" })));
    for (const [button, name] of [["1 found in Gmail", "Found in Gmail"], ["Connect Gmail", "Gmail"]]) {
      await press(button);
      expect(screen.getByRole("dialog", { name })).toBeInTheDocument();
      await goBack();
      expect(dialog()).toBeNull();
      expect(search()).toBe("");
      // The browser gives focus back to the button; when that has gone, it goes here.
      expect(screen.getByRole("heading", { name: /^To do/ })).toHaveFocus();
    }
    await goBack();
    expect(search()).toBe("?view=list");
  });

  it("goes back off a record that can't be opened again, and says why", async () => {
    await showSales();
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "List" })));
    await press("Coffee Co");
    await goBack();
    // Deleted by someone else, and the page has heard.
    answer([REPLY, QUIET]);
    vi.setSystemTime(NOW + 120_000);
    await comeBack();
    expect(screen.queryByText("Coffee Co")).toBeNull();
    await act(async () => window.history.forward());
    await settle();
    expect(dialog()).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("This person isn’t in sales any more.");
    expect(window.history.state?.salesOpen).toBeUndefined();
    await goBack();
    expect(search()).toBe("");
  });

  it("Forward opens the record again", async () => {
    await showSales("?view=list");
    await press("Art Club");
    await goBack();
    await act(async () => window.history.forward());
    await settle();
    expect(screen.getByRole("dialog", { name: "Art Club" })).toBeInTheDocument();
  });

  it("keeps a search left before it was in the address, on the way back and on the way forward", async () => {
    await showSales();
    const list = () => act(async () => void fireEvent.click(screen.getByRole("link", { name: "List" })));
    await list();
    type("Find a person or business", "old");
    // To another view at once, and back.
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Numbers" })));
    await goBack();
    expect(screen.getByRole("searchbox")).toHaveValue("old");
    expect(search()).toBe("?view=list&q=old");
    // Back at once, and forward.
    type("Find a person or business", "coffee");
    await goBack();
    expect(search()).toBe("");
    await act(async () => window.history.forward());
    await settle();
    expect(screen.getByRole("searchbox")).toHaveValue("coffee");
    expect(search()).toBe("?view=list&q=coffee");
  });

  it("keeps a search typed just before Add people was opened", async () => {
    await showSales("?view=list");
    type("Find a person or business", "old");
    await press("Add people");
    // Long enough for a search that was still waiting to be written to the sheet's own entry.
    await act(async () => void (await new Promise((done) => setTimeout(done, 600))));
    await press("Close");
    await settle();
    expect(screen.getByRole("searchbox")).toHaveValue("old");
    expect(search()).toBe("?view=list&q=old");
  });
});

describe("what's half-typed", () => {
  const ask = () => screen.queryByRole("dialog", { name: "Discard what you’ve typed?" });

  it("is asked about before the pasted list is closed, by any way of closing it", async () => {
    await showSales();
    await press("Add people");
    await press("Paste a list");
    const list = () => screen.getByLabelText(/^One per line/);
    fireEvent.change(list(), { target: { value: "Fund One" } });
    for (const close of [() => press("Close"), goBack, async () => void fireEvent.keyDown(list(), { key: "Escape" })]) {
      await close();
      await settle();
      expect(ask()).toBeInTheDocument();
      await press("Keep typing");
      expect(ask()).toBeNull();
      expect(list()).toHaveValue("Fund One");
    }
    await press("Close");
    await press("Discard");
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    await press("Add people");
    await press("Close");
    expect(ask()).toBeNull();
  });

  it("is asked about for details, a note and a reminder, not once it's put back", async () => {
    await showSales("?view=list");
    await press("Art Club");
    type("Add a note (optional)", "Runs");
    await press("Close");
    expect(ask()).toBeInTheDocument();
    await press("Keep typing");
    type("Add a note (optional)", "");
    await press("Set a reminder");
    type("To do what (optional)", "Call");
    await press("Close");
    expect(ask()).toBeInTheDocument();
    await press("Keep typing");
    await press("Cancel");
    await press("Edit details");
    type("Business", "Art Clubs");
    await press("Close");
    expect(ask()).toBeInTheDocument();
    await press("Keep typing");
    type("Business", "Art Club");
    await press("Close");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps a record open that's done for today", async () => {
    api.logSales.mockResolvedValue(logged(REPLY, "call"));
    await showSales();
    await press("Open their record");
    await press("Edit details");
    type("Business", "Art Clubs");
    await press("I called");
    expect(screen.getByRole("dialog", { name: "Art Club" })).toBeInTheDocument();
    expect(screen.getByLabelText("Business")).toHaveValue("Art Clubs");
  });

  it("is asked about for another reason someone's being closed, not for the record under it", async () => {
    await showSales("?view=list");
    await press("Art Club");
    type("Add a note (optional)", "Runs");
    await press("Move");
    await press("Cancel");
    expect(ask()).toBeNull();
    const reason = () => screen.queryByLabelText("What happened?", { selector: "input" });
    const sheets = () => screen.getAllByRole("dialog");
    const start = async () => {
      await press("Move");
      await press(/^Closed/);
      fireEvent.click(screen.getByRole("radio", { name: "Other" }));
      fireEvent.change(reason()!, { target: { value: "Moved to Perth" } });
    };
    await start();
    for (const close of [() => press("Cancel"), () => press("Back"), goBack]) {
      await close();
      await settle();
      expect(ask()).toBeInTheDocument();
      await press("Keep typing");
      expect(reason()).toHaveValue("Moved to Perth");
    }
    await press("Back");
    await press("Discard");
    expect(screen.getByRole("dialog", { name: "Move Art Club to" })).toBeInTheDocument();
    await press("Cancel");
    await start();
    await press("Cancel");
    await press("Discard");
    await settle();
    // Only that sheet: the record and its note are still there.
    expect(sheets()).toHaveLength(1);
    expect(screen.getByLabelText("Add a note (optional)")).toHaveValue("Runs");
  });

  it("an email is kept for them until it's sent", async () => {
    await showSales();
    await press("Reply: Art Club");
    type("Email", "Half an answer");
    await press("Close");
    await press("Open their record");
    await press("Reply");
    expect(screen.getByLabelText("Email")).toHaveValue("Half an answer");
    await press("Close");
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "List" })));
    await press("Coffee Co");
    await press("Write email");
    expect(screen.getByLabelText("Email")).not.toHaveValue("Half an answer");
  });
});

describe("someone who asked us to stop", () => {
  const STOP = someone("Night Market", { doNotContact: true, stage: "talking", nextDate: "2027-01-10", phone: "0400 000 000", activity: { ...tried("2027-01-10"), ...replied("2027-01-19", "Please stop") } });
  const noWayToWrite = () => {
    expect(screen.getByText("They asked us not to contact them.")).toBeInTheDocument();
    for (const name of ["Write email", "Reply", "Open in Gmail", "Copy and open Gmail", "I’ve sent it", "I called", "I messaged", "We met", "Set a reminder", "Change reminder"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    for (const name of ["They replied", "Just a note"]) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: STOP.phone })).toBeNull();
    expect(screen.queryByRole("link", { name: STOP.email })).toBeNull();
  };
  beforeEach(() => answer([STOP]));

  it("is marked in one press, with whatever was typed kept as a note, and the next person comes up", async () => {
    answer([REPLY, QUIET]);
    api.logSales.mockImplementation(async (_id: string, kind: "note", note: string) => logged({ ...REPLY, doNotContact: true }, kind, note));
    await showSales();
    await press("Open their record");
    type("Add a note (optional)", "Rang to say so");
    await press("They asked us to stop");
    expect(api.updateSalesPerson).toHaveBeenCalledExactlyOnceWith("Art Club", { doNotContact: true }, expect.any(Function), { doNotContact: false });
    expect(api.logSales).toHaveBeenCalledExactlyOnceWith("Art Club", "note", "Rang to say so", expect.any(Function));
    expect(screen.queryByRole("dialog")).toBeNull();
    await toast("Art Club won’t be contacted again. Next is Old Hall.");
    expect(next()).toHaveFocus();
  });

  it("says so in the record when it stays open, and the button has gone", async () => {
    answer([REPLY]);
    await showSales("?view=list");
    await press("Art Club");
    await press("They asked us to stop");
    expect(screen.getByText("Art Club won’t be contacted again.")).toBeInTheDocument();
    expect(screen.getByText("They asked us not to contact them.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "They asked us to stop" })).toBeNull();
    expect(screen.getByRole("heading", { name: "What happened?" })).toHaveFocus();
  });

  it("is marked even when the note isn't saved, which is said and can be tried again", async () => {
    answer([REPLY, QUIET]);
    api.logSales.mockRejectedValueOnce(new Error("offline"));
    await showSales();
    await press("Open their record");
    type("Add a note (optional)", "Rang to say so");
    await press("They asked us to stop");
    expect(screen.getByText("Art Club won’t be contacted again.")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t save the note. Try again.");
    expect(screen.getByText("They asked us not to contact them.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "They asked us to stop" })).toBeNull();
    expect(screen.getByLabelText("Add a note (optional)")).toHaveValue("Rang to say so");
    api.logSales.mockResolvedValue(logged({ ...REPLY, doNotContact: true }, "note", "Rang to say so"));
    await press("Just a note");
    expect(api.logSales).toHaveBeenLastCalledWith("Art Club", "note", "Rang to say so", expect.any(Function));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Add a note (optional)")).toHaveValue("");
    expect(api.updateSalesPerson).toHaveBeenCalledTimes(1);
  });

  it("isn't marked when that isn't saved, and says so", async () => {
    answer([REPLY]);
    api.updateSalesPerson.mockRejectedValue(new Error("offline"));
    await showSales("?view=list");
    await press("Art Club");
    screen.getByRole("button", { name: "They asked us to stop" }).focus();
    await press("They asked us to stop");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t save that. Try again.");
    expect(screen.getByRole("button", { name: "They asked us to stop" })).toHaveFocus();
  });

  it("is never in Today", async () => {
    await showSales();
    expect(screen.queryByText("Night Market")).toBeNull();
    expect(next()).toBeNull();
  });

  it("can't be written to, called or messaged from the Pipeline", async () => {
    await showSales("?view=pipeline");
    const card = screen.getByRole("region", { name: /^Talking/ });
    expect(within(card).getByText("Do not contact")).toBeInTheDocument();
    await press("Night Market");
    noWayToWrite();
  });

  it("can't be written to, called or messaged from the List", async () => {
    await showSales("?view=list");
    expect(screen.getByRole("row", { name: /Night Market.*Do not contact/ })).toBeInTheDocument();
    await press("Night Market");
    noWayToWrite();
  });
});

describe("adding people", () => {
  const open = async (query = "") => {
    await showSales(query);
    await press("Add people");
  };

  it("adds a pasted list to the chosen track and says who was skipped", async () => {
    api.addSalesPeople.mockResolvedValue({ people: [someone("Fund One", { track: "funding" })], skipped: 1, stopped: 2 });
    await open();
    const form = screen.getByRole("dialog", { name: "Add people" });
    await press(within(form).getByRole("button", { name: "Funding" }));
    await press("Paste a list");
    type("How did you find them?", "met");
    type(/^One per line/, "Fund One, Sam, a@fund.test\nCoffee Co, , coffeeco@example.test");
    await press("Add 2 people");
    expect(api.addSalesPeople.mock.calls[0][0]).toEqual([
      { org: "Fund One", name: "Sam", email: "a@fund.test", link: "", track: "funding", source: "met" },
      { org: "Coffee Co", name: "", email: "coffeeco@example.test", link: "", track: "funding", source: "met" },
    ]);
    await toast("1 added. 1 skipped: already in sales. 2 skipped: they asked us to stop.");
    expect(screen.getByRole("button", { name: /^Fund One/ })).toBeInTheDocument();
  });

  it("adds one person, asking where an address came from, on the track that's open", async () => {
    api.addSalesPeople.mockResolvedValue({ people: [someone("Fernway Hall", { track: "venue" })], skipped: 0, stopped: 0 });
    await open("?view=pipeline&track=venue");
    const form = within(screen.getByRole("dialog", { name: "Add people" }));
    expect(form.getByRole("button", { name: "Venues" })).toHaveAttribute("aria-pressed", "true");
    await press(form.getByRole("button", { name: "Add" }));
    expect(form.getByLabelText("Business")).toHaveAccessibleDescription("Enter a business, a name or an email.");
    expect(form.queryByLabelText("Where did you find their email?")).toBeNull();
    type("Business", "Fernway Hall");
    type("Email", "hi@fernway.test");
    type("Where did you find their email?", "Contact page");
    await press(form.getByRole("button", { name: "Add" }));
    expect(api.addSalesPeople.mock.calls[0][0]).toEqual([{ org: "Fernway Hall", name: "", email: "hi@fernway.test", emailSource: "Contact page", track: "venue", source: "" }]);
    await toast("Fernway Hall added to venues.");
  });

  it("says when they're already here, or asked us to stop, and keeps what was typed", async () => {
    api.addSalesPeople.mockResolvedValueOnce({ people: [], skipped: 1, stopped: 0 });
    await open();
    const form = within(screen.getByRole("dialog", { name: "Add people" }));
    type("Email", "sam@night.test");
    await press(form.getByRole("button", { name: "Add" }));
    expect(form.getByRole("alert")).toHaveTextContent("They’re already in sales.");
    const stopped = "They asked us not to contact them, so they can’t be added.";
    api.addSalesPeople.mockRejectedValueOnce(new ApiError(409, stopped, { email: stopped }));
    await press(form.getByRole("button", { name: "Add" }));
    expect(form.getByLabelText("Email")).toHaveAccessibleDescription(stopped);
    expect(form.getByLabelText("Email")).toHaveValue("sam@night.test");
  });
});

it("marks the target that's wrong, and doesn't take empty for 0", async () => {
  await showSales();
  await press("Change targets");
  type("Venues", "");
  type("Funding", "100");
  await press("Save targets");
  expect(api.setSalesTargets).not.toHaveBeenCalled();
  for (const name of ["Venues", "Funding"]) expect(screen.getByLabelText(name)).toHaveAccessibleDescription("Enter a whole number from 0 to 99.");
  expect(screen.getByLabelText("Hosts")).toBeValid();
  expect(screen.getByLabelText("Venues")).toHaveFocus();
});

it("changes the day's targets, the four of them", async () => {
  api.setSalesTargets.mockImplementation(async (targets: unknown) => targets);
  await showSales();
  await press("Change targets");
  type("Venues", "5");
  await press("Save targets");
  expect(api.setSalesTargets).toHaveBeenCalledWith({ host: 4, venue: 5, sponsor: 2, funding: 0 }, expect.any(Function));
  await waitFor(() => expect(screen.getByText("0 of 5")).toBeInTheDocument());
});
