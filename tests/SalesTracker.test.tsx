// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import SalesTracker from "@/components/admin/sales/SalesTracker";
import { ApiError } from "@/lib/api/client";
import type { SalesBoard, SalesLogEntry, SalesPerson } from "@/lib/sales";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

const api = vi.hoisted(() => ({
  getSales: vi.fn(), addSalesPeople: vi.fn(), updateSalesPerson: vi.fn(), deleteSalesPerson: vi.fn(),
  logSales: vi.fn(), deleteSalesLog: vi.fn(), setSalesTargets: vi.fn(),
}));
vi.mock("@/lib/api/sales", () => api);

const NOW = Date.now();
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const person = (id: string, extra: Partial<SalesPerson> = {}): SalesPerson => ({
  id, name: "Sam Lee", org: id, email: `${id.toLowerCase().replace(/\s/g, "")}@example.test`, link: "", track: "host", stage: "todo", nextStep: "", nextDate: null,
  emailSource: "Their website", notes: "", doNotContact: false, createdAt: ago(30), ...extra,
});
const entry = (personId: string, kind: SalesLogEntry["kind"], days: number): SalesLogEntry => ({ id: `${personId}-${kind}-${days}`, personId, kind, note: "", createdAt: ago(days) });

const BOARD: SalesBoard = {
  people: [
    person("Night Market"),
    person("Art Club", { stage: "talking" }),
    person("Old Hall", { stage: "contacted" }),
    person("Coffee Co", { track: "sponsor" }),
  ],
  log: [entry("Art Club", "email", 3), entry("Art Club", "reply", 1), entry("Old Hall", "email", 0)],
  targets: { host: 6, sponsor: 2, funding: 1 },
};

beforeAll(() => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

let open: ReturnType<typeof vi.fn>;
beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  api.getSales.mockResolvedValue(structuredClone(BOARD));
  open = vi.fn();
  vi.stubGlobal("open", open);
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function show() {
  render(
    <FakeAuthProvider value={fakeAuthValue({ isAdmin: true })}>
      <SalesTracker />
    </FakeAuthProvider>,
  );
  await screen.findByRole("region", { name: "Hosts" });
}
const column = (name: string) => screen.getByRole("region", { name });
const press = async (element: HTMLElement) => act(async () => void fireEvent.click(element));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("the board", () => {
  it("shows each column's target and one person to contact next, replies first", async () => {
    await show();
    expect(within(column("Hosts")).getByText("1 of 6 new today")).toBeInTheDocument();
    expect(within(column("Hosts")).getByRole("button", { name: "Reply: Art Club" })).toBeInTheDocument();
    expect(within(column("Hosts")).getByRole("button", { name: /^Night Market/ })).toBeInTheDocument();
    expect(within(column("Sponsors")).getByRole("button", { name: "Write email: Coffee Co" })).toBeInTheDocument();
    expect(within(column("Funding")).getByText("Nobody here yet.")).toBeInTheDocument();
  });

  it("lists everyone in a column by stage, and finds anyone by name", async () => {
    await show();
    await press(within(column("Hosts")).getByRole("button", { name: "See all 3 hosts" }));
    expect(within(column("Hosts")).getByRole("heading", { name: "Contacted (1)" })).toBeInTheDocument();
    type("Find a person or business", "coffee");
    expect(screen.getByRole("heading", { name: "1 found" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Coffee Co/ })).toHaveTextContent("Sponsors · To contact");
  });

  it("says when it can't load, and tries again", async () => {
    api.getSales.mockRejectedValueOnce(new Error("offline"));
    render(<FakeAuthProvider value={fakeAuthValue({ isAdmin: true })}><SalesTracker /></FakeAuthProvider>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load the tracker. Try again.");
    await press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Hosts" })).toBeInTheDocument();
  });
});

describe("writing to someone", () => {
  it("opens Gmail only once the gaps are filled, then records it when they say it's sent", async () => {
    api.logSales.mockResolvedValue({ entry: entry("Coffee Co", "email", 0), person: person("Coffee Co", { track: "sponsor", stage: "contacted" }) });
    await show();
    await press(within(column("Sponsors")).getByRole("button", { name: "Write email: Coffee Co" }));
    await press(screen.getByRole("button", { name: "Open in Gmail" }));
    expect(screen.getByRole("alert")).toHaveTextContent("[brackets]");
    expect(open).not.toHaveBeenCalled();

    type("Email", "Hi Sam,\n\nHello.\n\n[your name]");
    type("Your name, for the sign-off", "Alex");
    await press(screen.getByRole("button", { name: "Open in Gmail" }));
    expect(screen.getByRole("alert")).toHaveTextContent("how to stop these emails");
    type("Email", "Hi Sam,\n\nHello.\n\n[your name]\n\nReply “stop” and I won’t email again.");
    await press(screen.getByRole("button", { name: "Open in Gmail" }));
    const url = new URL(open.mock.calls[0][0]);
    expect(url.searchParams.get("to")).toBe("coffeeco@example.test");
    expect(url.searchParams.get("body")).toContain("Alex");
    expect(api.logSales).not.toHaveBeenCalled();

    await press(screen.getByRole("button", { name: "I’ve sent it" }));
    expect(api.logSales).toHaveBeenCalledWith("Coffee Co", "email", "", expect.any(Function));
    expect(await screen.findByText("Saved. Coffee Co moves to the follow-up list.")).toBeInTheDocument();
    expect(within(column("Sponsors")).getByText("1 of 2 new today")).toBeInTheDocument();
  });

  it("shows what Gmail had already logged once, not twice", async () => {
    api.logSales.mockResolvedValue({ entry: { ...entry("Art Club", "reply", 1), note: "Asked about payouts" }, person: person("Art Club", { stage: "talking" }) });
    await show();
    await press(within(column("Hosts")).getByRole("button", { name: "Reply: Art Club" }));
    await press(screen.getByRole("button", { name: "They replied" }));
    expect(screen.getAllByRole("button", { name: /^Remove: They replied/ })).toHaveLength(1);
    expect(screen.getAllByText("Asked about payouts").length).toBeGreaterThan(0);
  });

  it("copies an answer and opens the emails with them, rather than starting a new one", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    await show();
    await press(within(column("Hosts")).getByRole("button", { name: "Reply: Art Club" }));
    expect(screen.queryByLabelText("Subject")).toBeNull();
    type("Email", "Within a week. Reply stop and I won’t email again.");
    await press(screen.getByRole("button", { name: "Copy and open Gmail" }));
    expect(writeText).toHaveBeenCalledWith("Within a week. Reply stop and I won’t email again.");
    expect(open.mock.calls[0][0]).toContain("#search/");
    expect(screen.getByRole("button", { name: "I’ve sent it" })).toBeInTheDocument();
  });

  it("asks where the address came from when nobody has said, and saves it", async () => {
    api.getSales.mockResolvedValue({ ...BOARD, people: [person("Night Market", { emailSource: "" })], log: [] });
    api.updateSalesPerson.mockResolvedValue(person("Night Market"));
    await show();
    await press(screen.getByRole("button", { name: "Write email: Night Market" }));
    type("Email", "Hi. Reply stop and I won’t email again.");
    await press(screen.getByRole("button", { name: "Open in Gmail" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Say where you found their email first.");
    type("Where did you find their email?", "Contact page");
    await press(screen.getByRole("button", { name: "Open in Gmail" }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(api.updateSalesPerson).toHaveBeenCalledWith("Night Market", { emailSource: "Contact page" }, expect.any(Function));
    expect(screen.getByRole("button", { name: "I’ve sent it" })).toBeInTheDocument();
  });

  it("offers no way to write to someone who asked us to stop", async () => {
    api.getSales.mockResolvedValue({ ...BOARD, people: [person("Night Market", { doNotContact: true })], log: [] });
    await show();
    await press(screen.getByRole("button", { name: "See all 1 host" }));
    await press(screen.getByRole("button", { name: /^Night Market/ }));
    expect(screen.getByText("They asked us not to contact them.")).toBeInTheDocument();
    for (const name of ["Write email", "Open in Gmail", "Copy and open Gmail", "I called"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });
});

describe("adding, changing and deleting", () => {
  it("adds pasted people to the chosen column and says who was skipped", async () => {
    api.addSalesPeople.mockResolvedValue({ people: [person("Fund One", { track: "funding" })], skipped: 1, stopped: 2 });
    await show();
    await press(within(column("Funding")).getByRole("button", { name: "Add people to funding" }));
    expect(screen.getByRole("button", { name: "Funding" })).toHaveAttribute("aria-pressed", "true");
    type(/^One per line/, "Fund One, Sam, a@fund.test\nCoffee Co, , coffeeco@example.test");
    await press(screen.getByRole("button", { name: "Add 2 people" }));
    expect(api.addSalesPeople.mock.calls[0][0]).toEqual([
      { org: "Fund One", name: "Sam", email: "a@fund.test", link: "", track: "funding" },
      { org: "Coffee Co", name: "", email: "coffeeco@example.test", link: "", track: "funding" },
    ]);
    expect(await screen.findByText("1 added. 1 skipped: already in the tracker. 2 skipped: they asked us to stop.")).toBeInTheDocument();
    expect(within(column("Funding")).getByRole("button", { name: "Write email: Fund One" })).toBeInTheDocument();
  });

  it("keeps the form and shows the field's error when a change is refused", async () => {
    api.updateSalesPerson.mockRejectedValue(new ApiError(409, "Taken", { email: "Someone with this email is already in the tracker." }));
    await show();
    await press(within(column("Hosts")).getByRole("button", { name: "Reply: Art Club" }));
    await press(screen.getByRole("button", { name: "Edit details or set a reminder" }));
    const details = screen.getByRole("region", { name: "Details" });
    fireEvent.change(within(details).getByLabelText("Email"), { target: { value: "x@example.test" } });
    await press(screen.getByRole("button", { name: "Save details" }));
    expect(within(details).getByLabelText("Email")).toHaveAccessibleDescription("Someone with this email is already in the tracker.");
    expect(within(details).getByLabelText("Email")).toHaveValue("x@example.test");
  });

  it("deletes only on the second press", async () => {
    api.deleteSalesPerson.mockResolvedValue(undefined);
    await show();
    await press(within(column("Hosts")).getByRole("button", { name: "Reply: Art Club" }));
    await press(screen.getByRole("button", { name: "Delete" }));
    expect(api.deleteSalesPerson).not.toHaveBeenCalled();
    await press(screen.getByRole("button", { name: /^Press again/ }));
    expect(api.deleteSalesPerson).toHaveBeenCalledWith("Art Club", expect.any(Function));
    expect(await screen.findByText("Deleted.")).toBeInTheDocument();
    expect(within(column("Hosts")).queryByRole("button", { name: /Art Club/ })).toBeNull();
  });
});
