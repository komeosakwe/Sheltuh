// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PromoCodesPanel from "@/components/dashboard/PromoCodesPanel";
import { dollarsToCents, promoEndsText, promoResultsText } from "@/components/dashboard/promo-codes/promo-code-draft";
import { ApiError } from "@/lib/api/client";
import type { EventRecord, PromoCode } from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/session-token";

const api = { listPromoCodes: vi.fn(), createPromoCode: vi.fn(), updatePromoCode: vi.fn(), deletePromoCode: vi.fn() };
vi.mock("@/lib/api/promo-codes", () => ({
  listPromoCodes: (...a: unknown[]) => api.listPromoCodes(...a),
  createPromoCode: (...a: unknown[]) => api.createPromoCode(...a),
  updatePromoCode: (...a: unknown[]) => api.updatePromoCode(...a),
  deletePromoCode: (...a: unknown[]) => api.deletePromoCode(...a),
}));

afterEach(() => {
  cleanup();
  for (const fn of Object.values(api)) fn.mockReset();
});

const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const getToken = vi.fn().mockResolvedValue("token");

const paid = (id: string, name: string, priceCents: number, extra: Partial<EventRecord["ticketTypes"][number]> = {}) => ({
  id,
  name,
  priceCents,
  feePolicy: "buyer-pays" as const,
  quantityAvailable: 100,
  ...extra,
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
  startsAt: inDays(30),
  endsAt: inDays(30.2),
  organiserName: "Static Collective",
  ticketTypes: [paid("ga", "General admission", 2400), paid("vip", "VIP", 6000), paid("free", "Community", 0)],
  status: "published",
  moderationLog: [],
  createdAt: inDays(-20),
  updatedAt: inDays(-1),
};

function code(over: Partial<PromoCode> = {}): PromoCode {
  return {
    promoCodeId: "11111111-1111-4111-8111-111111111111",
    code: "EARLY20",
    percentOff: 20,
    amountOffCents: null,
    ticketTypeIds: null,
    maxUses: null,
    endsOn: null,
    status: "active",
    uses: 0,
    orders: 0,
    grossCents: 0,
    createdAt: inDays(-2),
    ...over,
  };
}

async function open(codes: PromoCode[] = [], event: Partial<EventRecord> = {}) {
  api.listPromoCodes.mockResolvedValue({ items: codes });
  const view = render(<PromoCodesPanel event={{ ...EVENT, ...event }} open getToken={getToken} />);
  await waitFor(() => expect(screen.queryByText(/^Loading/)).toBeNull());
  return view;
}

const rowOf = (name: string) => {
  const row = screen.getByRole("heading", { name }).closest("li");
  if (!row) throw new Error(`no row for ${name}`);
  return within(row);
};
const button = (name: string) => screen.getByRole("button", { name });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const toggle = (name: string) => screen.getByRole("switch", { name: `Promo code ${name}` });
const more = (name: string) => button(`More for ${name}`);
/** Something from a code's More menu. */
const choose = (name: string, item: "Edit" | "Copy code" | "Delete") => {
  fireEvent.click(more(name));
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
};
const names = (list: HTMLElement) => within(list).getAllByRole("heading").map((h) => h.textContent);
const said = () => screen.getAllByRole("status").map((s) => s.textContent).join(" ");

describe("PromoCodesPanel: the list", () => {
  it("asks for nothing until it's opened, and again each time it is, keeping the list up", async () => {
    api.listPromoCodes.mockResolvedValue({ items: [code()] });
    const panel = (isOpen: boolean) => <PromoCodesPanel event={EVENT} open={isOpen} getToken={getToken} />;
    const { rerender } = render(panel(false));
    expect(api.listPromoCodes).not.toHaveBeenCalled();
    rerender(panel(true));
    await screen.findByRole("heading", { name: "EARLY20" });
    rerender(panel(false));
    api.listPromoCodes.mockResolvedValue({ items: [code({ orders: 3 })] });
    rerender(panel(true));
    expect(screen.getByRole("heading", { name: "EARLY20" })).toBeInTheDocument();
    await waitFor(() => expect(rowOf("EARLY20").getByText(/^3 /)).toHaveTextContent("3 free orders"));
  });

  it("shows no codes yet with the form ready, and what a discount costs", async () => {
    await open();
    expect(screen.getByText("No promo codes yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Discounts come out of your share. The booking fee is worked out on the discounted price."),
    ).toBeInTheDocument();
    expect(button("Create code")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("shows each code's discount, tickets, use, orders, gross and status", async () => {
    await open([
      code({ code: "FRIENDS", promoCodeId: "a", maxUses: 50, uses: 12, orders: 11, grossCents: 45870 }),
      code({ code: "MATES5", promoCodeId: "b", percentOff: null, amountOffCents: 500, ticketTypeIds: ["ga"], status: "off" }),
      code({ code: "LAUNCH", promoCodeId: "c", status: "ended", endsOn: "2026-11-14" }),
      code({ code: "FIRSTTEN", promoCodeId: "d", status: "used_up", maxUses: 10, uses: 10 }),
    ]);
    const friends = rowOf("FRIENDS");
    expect(friends.getByText("20% off")).toBeInTheDocument();
    expect(friends.getByText("All paid tickets")).toBeInTheDocument();
    expect(friends.getByText("12 of 50 used")).toBeInTheDocument();
    // What buyers paid, their booking fees included: not called the host's sales.
    expect(friends.getByText("11 orders · buyers paid A$458.70")).toBeInTheDocument();
    expect(toggle("FRIENDS")).toBeChecked();
    expect(rowOf("MATES5").getByText("A$5 off")).toBeInTheDocument();
    expect(rowOf("MATES5").getByText("General admission")).toBeInTheDocument();
    expect(rowOf("MATES5").getByText("No orders yet")).toBeInTheDocument();
    expect(rowOf("MATES5").queryByText(/used$/)).toBeNull();
    expect(toggle("MATES5")).not.toBeChecked();
    expect(rowOf("LAUNCH").getByText("Ended")).toBeInTheDocument();
    expect(rowOf("LAUNCH").getByText(/^Ended Sat 14 Nov/)).toBeInTheDocument();
    expect(rowOf("FIRSTTEN").getByText("Used up")).toBeInTheDocument();
    expect(rowOf("FIRSTTEN").getByText("10 of 10 used")).toBeInTheDocument();
    // Neither can be running, so there's nothing to switch.
    expect(rowOf("LAUNCH").queryByRole("switch")).toBeNull();
    expect(rowOf("FIRSTTEN").queryByRole("switch")).toBeNull();
  });

  it("puts running codes first, then the rest under Not running; no heading for one group", async () => {
    await open([
      code({ code: "OLD", promoCodeId: "a", status: "ended", endsOn: "2026-11-14" }),
      code({ code: "LIVE1", promoCodeId: "b" }),
      code({ code: "PAUSED", promoCodeId: "c", status: "off" }),
      code({ code: "LIVE2", promoCodeId: "d" }),
    ]);
    expect(names(screen.getByRole("list", { name: "Promo codes" }))).toEqual(["LIVE1", "LIVE2"]);
    expect(names(screen.getByRole("list", { name: "Not running" }))).toEqual(["OLD", "PAUSED"]);
    cleanup();
    await open([code()]);
    expect(screen.queryByRole("heading", { name: "Not running" })).toBeNull();
    cleanup();
    await open([code({ status: "off" })]);
    expect(screen.queryByRole("heading", { name: "Not running" })).toBeNull();
    expect(names(screen.getByRole("list", { name: "Promo codes" }))).toEqual(["EARLY20"]);
  });

  it.each([
    ["503", new ApiError(503, "x", undefined, { code: "promo_codes_unavailable" }), "Promo codes aren’t available right now. Try again later."],
    ["offline", new TypeError("Failed to fetch"), "Couldn’t load your promo codes."],
    ["signed out", new SessionExpiredError(), "Your session has ended. Sign in again."],
  ])("%s: says so, and Try again reads the codes again", async (_name, error, words) => {
    api.listPromoCodes.mockRejectedValueOnce(error);
    api.listPromoCodes.mockResolvedValueOnce({ items: [code()] });
    render(<PromoCodesPanel event={EVENT} open getToken={getToken} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect(screen.queryByRole("button", { name: "Create code" })).toBeNull();
    fireEvent.click(button("Try again"));
    expect(await screen.findByRole("heading", { name: "EARLY20" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("PromoCodesPanel: when there can be no new code", () => {
  it.each([
    ["reserved seating", { ticketTypes: [paid("s", "Stalls", 5000, { seated: true })] }, "Not available with reserved seating."],
    ["an event that has ended", { startsAt: inDays(-3), endsAt: inDays(-2) }, "This event has ended, so it can’t have new codes."],
    ["no paid tickets", { ticketTypes: [paid("free", "Free", 0)] }, "Promo codes are for paid tickets. Add one and save it first."],
  ] satisfies [string, Partial<EventRecord>, string][])("%s: says why, with no form", async (_name, event, words) => {
    await open([], event);
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create code|New code/ })).toBeNull();
  });

  it("20 codes is the most", async () => {
    await open(Array.from({ length: 20 }, (_, i) => code({ promoCodeId: `p${i}`, code: `CODE${i + 1}` })));
    expect(screen.getByText(/You’ve made 20 codes, the most for one event/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New code" })).toBeNull();
  });
});

describe("PromoCodesPanel: a new code", () => {
  it("creates a percentage for every paid ticket, puts it on the list and moves on", async () => {
    await open();
    api.createPromoCode.mockResolvedValue(code());
    type("Code", " early20 ");
    type("Percent off each ticket", "20");
    fireEvent.click(button("Create code"));
    expect(await screen.findByRole("heading", { name: "EARLY20" })).toBeInTheDocument();
    expect(api.createPromoCode).toHaveBeenCalledWith("evt-1", { code: "EARLY20", percentOff: 20 }, getToken);
    await waitFor(() => expect(button("New code")).toHaveFocus());
    expect(said()).toContain("EARLY20 created.");
  });

  it("creates a dollar amount for chosen tickets, with a limit and a last day", async () => {
    await open([code()]);
    fireEvent.click(button("New code"));
    await waitFor(() => expect(screen.getByLabelText("Code")).toHaveFocus());
    api.createPromoCode.mockResolvedValue(code({ promoCodeId: "b", code: "MATES5" }));
    type("Code", "MATES5");
    fireEvent.click(screen.getByRole("radio", { name: "Dollar amount" }));
    type("Dollars off each ticket", "7.50");
    fireEvent.click(screen.getByRole("radio", { name: "Choose tickets" }));
    // Only paid tickets are offered.
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    fireEvent.click(screen.getByRole("checkbox", { name: /General admission/ }));
    type("Order limit (optional)", "50");
    const lastDay = inDays(10).slice(0, 10);
    type("Last day (optional)", lastDay);
    fireEvent.click(button("Create code"));
    await screen.findByRole("heading", { name: "MATES5" });
    expect(api.createPromoCode.mock.calls[0][1]).toEqual({
      code: "MATES5",
      amountOffCents: 750,
      ticketTypeIds: ["ga"],
      maxUses: 50,
      endsOn: lastDay,
    });
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["MATES5", "EARLY20"]);
  });

  it("still focuses the form when New code is pressed before the list's effects have run", async () => {
    let answer: (list: { items: PromoCode[] }) => void = () => {};
    api.listPromoCodes.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { container } = render(<PromoCodesPanel event={EVENT} open getToken={getToken} />);
    // Resume as soon as New code is in the DOM: a microtask after React's commit,
    // before its passive effects (a later scheduler task) have run. Busy machines
    // (CI) hit this between the list showing and the click.
    const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    scope.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      const shown = new Promise<void>((resolve) => {
        const observer = new MutationObserver(() => {
          if (!screen.queryByRole("button", { name: "New code" })) return;
          observer.disconnect();
          resolve();
        });
        observer.observe(container, { childList: true, subtree: true });
      });
      answer({ items: [code()] });
      await shown;
    } finally {
      scope.IS_REACT_ACT_ENVIRONMENT = true;
    }
    fireEvent.click(button("New code"));
    await waitFor(() => expect(screen.getByLabelText("Code")).toHaveFocus());
  });

  it("shows every mistake at its field, focuses the first and sends nothing", async () => {
    await open();
    type("Code", "a!");
    type("Percent off each ticket", "120");
    fireEvent.click(screen.getByRole("radio", { name: "Choose tickets" }));
    type("Order limit (optional)", "0");
    type("Last day (optional)", "2020-01-01");
    fireEvent.click(button("Create code"));
    await waitFor(() => expect(screen.getByLabelText("Code")).toHaveFocus());
    expect(screen.getByLabelText("Code")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Code")).toHaveAccessibleDescription(/^Use 3 to 20 letters and numbers\./);
    expect(screen.getByLabelText("Percent off each ticket")).toHaveAccessibleDescription(/^Enter a whole number from 1 to 100\./);
    expect(screen.getByRole("group", { name: "Tickets" })).toHaveAccessibleDescription("Choose at least one ticket.");
    expect(screen.getByLabelText("Order limit (optional)")).toHaveAccessibleDescription(/^Enter a whole number from 1 to 100,000/);
    expect(screen.getByLabelText("Last day (optional)")).toHaveAccessibleDescription(/^Choose today or later\./);
    expect(api.createPromoCode).not.toHaveBeenCalled();
    type("Code", "EARLY20");
    expect(screen.getByLabelText("Code")).not.toHaveAttribute("aria-invalid");
  });

  it("shows the server's field errors the same way, keeping what was typed", async () => {
    await open();
    api.createPromoCode.mockRejectedValue(new ApiError(409, "x", { code: "This event already has that code." }));
    type("Code", "EARLY20");
    type("Percent off each ticket", "20");
    fireEvent.click(button("Create code"));
    expect(await screen.findByText("This event already has that code.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Code")).toHaveFocus());
    expect(screen.getByLabelText("Code")).toHaveValue("EARLY20");
  });

  it("a failure that isn't a field's is an alert, and it can be sent again", async () => {
    await open();
    api.createPromoCode.mockRejectedValue(new TypeError("Failed to fetch"));
    type("Code", "EARLY20");
    type("Percent off each ticket", "20");
    fireEvent.click(button("Create code"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t create the code. Try again.");
    expect(button("Create code")).toBeEnabled();
  });

  it("a double tap creates one", async () => {
    await open();
    let answer: (made: PromoCode) => void = () => {};
    api.createPromoCode.mockReturnValue(new Promise<PromoCode>((resolve) => (answer = resolve)));
    type("Code", "EARLY20");
    type("Percent off each ticket", "20");
    const create = button("Create code");
    fireEvent.click(create);
    fireEvent.click(create);
    await act(async () => answer(code()));
    expect(api.createPromoCode).toHaveBeenCalledTimes(1);
  });

  it("says what each kind of discount can do: only 100% makes a ticket free", async () => {
    await open([], { ticketTypes: [paid("g", "Group of 4", 8000, { admits: 4 })] });
    expect(screen.getByLabelText("Percent off each ticket")).toHaveAccessibleDescription(
      "A paid ticket never goes below A$1.00. Only 100% off makes it free, up to 4 per booking. A group ticket can’t be made free.",
    );
    fireEvent.click(screen.getByRole("radio", { name: "Dollar amount" }));
    expect(screen.getByLabelText("Dollars off each ticket")).toHaveAccessibleDescription(
      "A paid ticket never goes below A$1.00. Only a 100% code makes tickets free.",
    );
  });

  it("100% off: says to use a longer code and set a limit", async () => {
    await open();
    const hint = "Use a longer code and set a limit. Anyone who has this code gets in free.";
    type("Percent off each ticket", "10");
    expect(screen.queryByText(hint)).toBeNull();
    type("Percent off each ticket", "100");
    expect(said()).toContain(hint);
    fireEvent.click(screen.getByRole("radio", { name: "Dollar amount" }));
    type("Dollars off each ticket", "100");
    expect(screen.queryByText(hint)).toBeNull();
  });

  it("only mentions group tickets when there are some, and offers no choice of one paid ticket", async () => {
    await open([], { ticketTypes: [paid("ga", "General admission", 2400)] });
    expect(screen.queryByText(/A group ticket can’t be made free/)).toBeNull();
    expect(screen.queryByRole("group", { name: "Tickets" })).toBeNull();
    cleanup();
    await open([], { ticketTypes: [paid("g", "Group of 4", 8000, { admits: 4 })] });
    expect(screen.getByText(/A group ticket can’t be made free/)).toBeInTheDocument();
  });
});

describe("PromoCodesPanel: a code that's there", () => {
  it("turns off, saying open checkouts can still be paid, and on again", async () => {
    await open([code()]);
    api.updatePromoCode.mockResolvedValueOnce(code({ status: "off" }));
    fireEvent.click(toggle("EARLY20"));
    await waitFor(() => expect(toggle("EARLY20")).not.toBeChecked());
    expect(api.updatePromoCode).toHaveBeenLastCalledWith("evt-1", code().promoCodeId, { active: false }, getToken);
    expect(rowOf("EARLY20").getByText("Checkouts already open can still be paid.")).toBeInTheDocument();
    expect(said()).toContain("EARLY20 is turned off. Checkouts already open can still be paid.");
    api.updatePromoCode.mockResolvedValueOnce(code());
    fireEvent.click(toggle("EARLY20"));
    await waitFor(() => expect(toggle("EARLY20")).toBeChecked());
    expect(api.updatePromoCode).toHaveBeenLastCalledWith("evt-1", code().promoCodeId, { active: true }, getToken);
    expect(said()).toContain("EARLY20 is turned on.");
  });

  it("a code turned off keeps its place and the focus; it moves to Not running when the panel is next opened", async () => {
    const codes = [code({ code: "ONE", promoCodeId: "a" }), code({ code: "TWO", promoCodeId: "b" }), code({ code: "OLD", promoCodeId: "c", status: "off" })];
    api.listPromoCodes.mockResolvedValue({ items: codes });
    const panel = (isOpen: boolean) => <PromoCodesPanel event={EVENT} open={isOpen} getToken={getToken} />;
    const { rerender } = render(panel(true));
    await screen.findByRole("heading", { name: "ONE" });
    const off = code({ code: "ONE", promoCodeId: "a", status: "off" });
    api.updatePromoCode.mockResolvedValue(off);
    toggle("ONE").focus();
    fireEvent.click(toggle("ONE"));
    await waitFor(() => expect(toggle("ONE")).not.toBeChecked());
    expect(toggle("ONE")).toHaveFocus();
    expect(names(screen.getByRole("list", { name: "Promo codes" }))).toEqual(["ONE", "TWO"]);
    api.listPromoCodes.mockResolvedValue({ items: [off, codes[1], codes[2]] });
    rerender(panel(false));
    rerender(panel(true));
    expect(names(screen.getByRole("list", { name: "Promo codes" }))).toEqual(["TWO"]);
    expect(names(screen.getByRole("list", { name: "Not running" }))).toEqual(["ONE", "OLD"]);
  });

  it("couldn't turn it off: says so, and the switch stays on with the focus", async () => {
    await open([code()]);
    api.updatePromoCode.mockRejectedValue(new TypeError("Failed to fetch"));
    toggle("EARLY20").focus();
    fireEvent.click(toggle("EARLY20"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t change it. Try again.");
    expect(toggle("EARLY20")).toBeChecked();
    expect(toggle("EARLY20")).toHaveFocus();
  });

  it("turned on when its last day is over: says it's ended, and the focus goes to its menu", async () => {
    await open([code({ status: "off", endsOn: "2026-01-02" })]);
    api.updatePromoCode.mockResolvedValue(code({ status: "ended", endsOn: "2026-01-02" }));
    toggle("EARLY20").focus();
    fireEvent.click(toggle("EARLY20"));
    await waitFor(() => expect(screen.queryByRole("switch")).toBeNull());
    // The focus moves in an effect after the row re-renders without its switch.
    await waitFor(() => expect(more("EARLY20")).toHaveFocus());
    expect(said()).toContain("EARLY20 is on, but its last day is over.");
  });

  it("copies the code, and says when it can't", async () => {
    await open([code()]);
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("denied"));
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    try {
      choose("EARLY20", "Copy code");
      expect(await rowOf("EARLY20").findByText("Copied")).toBeInTheDocument();
      expect(writeText).toHaveBeenCalledWith("EARLY20");
      expect(said()).toContain("EARLY20 copied.");
      expect(more("EARLY20")).toHaveFocus();
      choose("EARLY20", "Copy code");
      expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t copy. Select the code above and copy it yourself.");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("Edit sends only what changed; an emptied limit clears it", async () => {
    await open([code({ maxUses: 50, endsOn: "2026-01-02", status: "ended" })]);
    choose("EARLY20", "Edit");
    await waitFor(() => expect(screen.getByLabelText("Order limit (optional)")).toHaveFocus());
    type("Order limit (optional)", "");
    api.updatePromoCode.mockResolvedValue(code({ endsOn: "2026-01-02", status: "ended" }));
    fireEvent.click(button("Save"));
    // Saved: the form closes and the focus goes back to what opened it.
    await waitFor(() => expect(more("EARLY20")).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(api.updatePromoCode.mock.calls[0][2]).toEqual({ maxUses: null });
    expect(said()).toContain("EARLY20 saved. Checkouts already open can still be paid.");
  });

  it("Edit with nothing changed sends nothing; a bad limit is said at its field", async () => {
    await open([code({ maxUses: 50 })]);
    choose("EARLY20", "Edit");
    type("Order limit (optional)", "1.5");
    fireEvent.click(button("Save"));
    expect(screen.getByLabelText("Order limit (optional)")).toHaveAccessibleDescription(/^Enter a whole number/);
    type("Order limit (optional)", "50");
    fireEvent.click(button("Save"));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(api.updatePromoCode).not.toHaveBeenCalled();
  });

  it("deletes an unused code after a second press, and Cancel keeps it", async () => {
    await open([code()]);
    choose("EARLY20", "Delete");
    await waitFor(() => expect(button("Cancel")).toHaveFocus());
    fireEvent.click(button("Cancel"));
    await waitFor(() => expect(more("EARLY20")).toHaveFocus());
    expect(api.deletePromoCode).not.toHaveBeenCalled();
    api.deletePromoCode.mockResolvedValue(undefined);
    choose("EARLY20", "Delete");
    fireEvent.click(button("Yes, delete"));
    expect(await screen.findByText("No promo codes yet.")).toBeInTheDocument();
    expect(said()).toContain("EARLY20 deleted.");
    // The last code went, so the form is back, and has the focus.
    await waitFor(() => expect(screen.getByLabelText("Code")).toHaveFocus());
  });

  it("still focuses Cancel when Delete is pressed before the row's effects have run", { timeout: 10_000 }, async () => {
    await open([code()]);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    try {
      choose("EARLY20", "Copy code");
      expect(await rowOf("EARLY20").findByText("Copied")).toBeInTheDocument();
      fireEvent.click(more("EARLY20"));
      // Resume as soon as "Copied" has gone (its timer re-renders the row): a microtask
      // after React's commit, before its passive effects (a later scheduler task) have
      // run. A press landing in that gap (a busy machine, a slow phone) is this one.
      const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      scope.IS_REACT_ACT_ENVIRONMENT = false;
      try {
        await new Promise<void>((resolve) => {
          const observer = new MutationObserver(() => {
            if (rowOf("EARLY20").queryByText("Copied")) return;
            observer.disconnect();
            resolve();
          });
          observer.observe(document.body, { childList: true, subtree: true });
        });
      } finally {
        scope.IS_REACT_ACT_ENVIRONMENT = true;
      }
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
      await waitFor(() => expect(button("Cancel")).toHaveFocus());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a used code can't be deleted: said at once, or when the server says so", async () => {
    const words = "This code has been used at checkout, so it can’t be deleted.";
    await open([code({ orders: 2, uses: 2 })]);
    choose("EARLY20", "Delete");
    expect(screen.getByRole("alert")).toHaveTextContent(`${words} Turn it off instead.`);
    expect(screen.queryByRole("button", { name: "Yes, delete" })).toBeNull();
    cleanup();
    // Not running already: there's nothing to turn off.
    await open([code({ orders: 2, uses: 2, status: "ended" })]);
    choose("EARLY20", "Delete");
    expect(screen.getByRole("alert").textContent).toBe(words);
    cleanup();
    await open([code()]);
    api.deletePromoCode.mockRejectedValue(new ApiError(409, "x", undefined, { code: "promo_code_used" }));
    choose("EARLY20", "Delete");
    fireEvent.click(button("Yes, delete"));
    expect(await screen.findByRole("alert")).toHaveTextContent(`${words} Turn it off instead.`);
    await waitFor(() => expect(more("EARLY20")).toHaveFocus());
    expect(screen.getByRole("heading", { name: "EARLY20" })).toBeInTheDocument();
  });
});

describe("promoResultsText", () => {
  it.each([
    [0, 0, "No orders yet"],
    [1, 2085, "1 order · buyers paid A$20.85"],
    [1204, 1234500, "1,204 orders · buyers paid A$12,345.00"],
    [2, 0, "2 free orders"],
  ])("%s orders, %s cents", (orders, grossCents, words) => expect(promoResultsText({ orders, grossCents })).toBe(words));
});

describe("promoEndsText", () => {
  it.each([
    ["2027-01-03", "Ends Sun 3 Jan"],
    ["2026-12-24", "Ends Thu 24 Dec"],
    ["2026-12-22", "Ended Tue 22 Dec"],
    ["2027-12-24", "Ends Fri 24 Dec 2027"],
    ["2025-12-24", "Ended Wed 24 Dec 2025"],
  ])("%s, on 24 Dec 2026", (endsOn, words) => expect(promoEndsText(endsOn, "2026-12-24")).toBe(words));
});

describe("dollarsToCents", () => {
  it.each([
    ["5", 500],
    ["7.5", 750],
    ["7.50", 750],
    ["$5", 500],
    ["A$19.99", 1999],
    ["", null],
    ["5.555", null],
    ["-5", null],
    ["five", null],
  ])("%s", (text, cents) => expect(dollarsToCents(text)).toBe(cents));
});
