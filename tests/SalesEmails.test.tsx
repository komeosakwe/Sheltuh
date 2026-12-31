// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import type { SalesAddressChange } from "@/lib/api/sales";
import type { SalesAddress, SalesCard, SalesRecord } from "@/lib/sales";
import { crmOf, NOW, press, settle, showSales, someone, stubBrowser, type } from "./test-utils/sales-page";

/** Someone's addresses, each named (docs/architecture.md, "Sales tracker", "More than one address"), in their record and in the email writer. */

const api = vi.hoisted(() => ({
  getSalesCrm: vi.fn(), getSalesRecord: vi.fn(), updateSalesPerson: vi.fn(), deleteSalesPerson: vi.fn(), logSales: vi.fn(), deleteSalesLog: vi.fn(),
  changeSalesAddress: vi.fn(),
}));
vi.mock("@/lib/api/sales", async (original) => ({ ...api, isPersonChanged: (await original<typeof import("@/lib/api/sales")>()).isPersonChanged }));
vi.mock("@/lib/api/admin", () => ({ adminListOrganisers: vi.fn() }));
vi.mock("next/navigation", async () => (await import("./test-utils/sales-navigation")).fakeNavigation);

const JO: SalesAddress = { id: "e1", email: "jo@nightmarket.test", label: "Manager", emailSource: "Met at the fair" };
const ACCOUNTS: SalesAddress = { id: "e2", email: "accounts@nightmarket.test", label: "Accounts", emailSource: "" };
const SAM = someone("Night Market", { email: "sam@nightmarket.test", emailLabel: "CEO", emails: [JO, ACCOUNTS] });

let person: SalesCard;
let open: ReturnType<typeof vi.fn>;
let made = 2;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  for (const mock of Object.values(api)) mock.mockReset();
  api.getSalesRecord.mockImplementation(async () => ({ person, log: [], moves: [], marks: [] } satisfies SalesRecord));
  api.updateSalesPerson.mockImplementation(async (_id: string, changes: Partial<SalesCard>) => (person = { ...person, ...changes }));
  api.changeSalesAddress.mockImplementation(async (_id: string, change: SalesAddressChange) => {
    if ("add" in change) person = { ...person, emails: [...person.emails, { id: `e${++made}`, ...change.add }] };
    else if ("remove" in change) person = { ...person, emails: person.emails.filter(({ id }) => id !== change.id) };
    else if ("main" in change) {
      const other = person.emails.find(({ id }) => id === change.id)!;
      const was = { id: other.id, email: person.email, label: person.emailLabel, emailSource: person.emailSource };
      person = { ...person, email: other.email, emailLabel: other.label, emailSource: other.emailSource, emails: person.emails.map((one) => (one.id === other.id ? was : one)) };
    } else person = { ...person, emails: person.emails.map((one) => (one.id === change.id ? { ...one, ...change.set } : one)) };
    return person;
  });
  localStorage.clear();
  stubBrowser();
  open = vi.fn();
  vi.stubGlobal("open", open);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function record(who: SalesCard) {
  person = who;
  api.getSalesCrm.mockImplementation(async () => crmOf([person]));
  await showSales("?view=list");
  await press(who.org);
}
const emails = () => within(screen.getByRole("list", { name: "Emails" }));
const rows = () => emails().getAllByRole("listitem").map((row) => row.textContent);

describe("their emails", () => {
  it("lists each with who it reaches and where it was found, the main one first", async () => {
    await record(SAM);
    expect(rows()).toEqual([
      expect.stringMatching(/^CEOMainsam@nightmarket\.testFound: Their website/),
      expect.stringMatching(/^Managerjo@nightmarket\.testFound: Met at the fair/),
      expect.stringMatching(/^Accountsaccounts@nightmarket\.testEdit/),
    ]);
  });

  it("adds another with a suggested name, by keyboard, and puts focus on it once it's there", async () => {
    await record(SAM);
    await press("Add another email");
    const form = within(screen.getByRole("form", { name: "Another email" }));
    expect(form.getByLabelText("Email")).toHaveFocus();
    type(/^Email$/, "bookings@nightmarket.test");
    await press(form.getByRole("button", { name: "Booker" }));
    expect(form.getByRole("button", { name: "Booker" })).toHaveAttribute("aria-pressed", "true");
    expect(form.getByLabelText("Who it reaches")).toHaveValue("Booker");
    type("Where we found it", "Their Instagram");
    await press(form.getByRole("button", { name: "Save" }));
    await settle();
    expect(api.changeSalesAddress).toHaveBeenCalledWith(
      "Night Market",
      { add: { email: "bookings@nightmarket.test", label: "Booker", emailSource: "Their Instagram" } },
      expect.any(Function),
    );
    expect(rows()).toHaveLength(4);
    expect(screen.getByRole("button", { name: "Edit Booker, bookings@nightmarket.test" })).toHaveFocus();
  });

  it("shows why an address can't be added beside it, and Cancel goes back to the button", async () => {
    await record(SAM);
    api.changeSalesAddress.mockRejectedValueOnce(new ApiError(409, "Someone with this email is already in sales.", { email: "Someone with this email is already in sales." }));
    await press("Add another email");
    await press(within(screen.getByRole("form", { name: "Another email" })).getByRole("button", { name: "Save" }));
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription("Enter a valid email address.");
    type(/^Email$/, "hi@quietbar.test");
    await press("Save");
    await settle();
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription("Someone with this email is already in sales.");
    expect(screen.getByLabelText("Email")).toHaveFocus();
    await press("Cancel");
    await settle();
    expect(screen.getByRole("button", { name: "Add another email" })).toHaveFocus();
  });

  it("edits one, and the main one through their details", async () => {
    await record(SAM);
    await press("Edit Manager, jo@nightmarket.test");
    type("Who it reaches", "Partnerships");
    await press("Save");
    await settle();
    expect(api.changeSalesAddress).toHaveBeenCalledWith("Night Market", { id: "e1", set: { email: "jo@nightmarket.test", label: "Partnerships", emailSource: "Met at the fair" } }, expect.any(Function));
    expect(screen.getByRole("button", { name: "Edit Partnerships, jo@nightmarket.test" })).toHaveFocus();

    await press("Edit CEO, sam@nightmarket.test");
    type("Who it reaches", "Founder");
    await press("Save");
    await settle();
    expect(api.updateSalesPerson).toHaveBeenCalledWith(
      "Night Market",
      { email: "sam@nightmarket.test", emailLabel: "Founder", emailSource: "Their website" },
      expect.any(Function),
      { email: "sam@nightmarket.test", emailLabel: "CEO", emailSource: "Their website" },
    );
    expect(rows()[0]).toMatch(/^FounderMain/);
  });

  it("makes another the main one, and removes one only when pressed twice", async () => {
    await record(SAM);
    await press("Make jo@nightmarket.test the main email");
    await settle();
    expect(rows()[0]).toMatch(/^ManagerMainjo@nightmarket\.test/);
    expect(rows()[1]).toMatch(/^CEOsam@nightmarket\.test/);
    expect(screen.getByRole("button", { name: "Edit Manager, jo@nightmarket.test" })).toHaveFocus();

    await press("Remove accounts@nightmarket.test");
    expect(api.changeSalesAddress).toHaveBeenCalledTimes(1);
    await press("Press again to remove accounts@nightmarket.test");
    await settle();
    expect(api.changeSalesAddress).toHaveBeenLastCalledWith("Night Market", { id: "e2", remove: true }, expect.any(Function));
    expect(rows()).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Add another email" })).toHaveFocus();
  });

  it("doesn't offer making main for someone marked do not contact", async () => {
    await record({ ...SAM, doNotContact: true });
    expect(screen.queryByRole("button", { name: /the main email$/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove jo@nightmarket.test" })).toBeInTheDocument();
  });
});

describe("writing to one of them", () => {
  it("chooses who it goes to, the main one first, and asks where an address was found when nobody has said", async () => {
    await record(SAM);
    await press("Write email");
    const to = within(screen.getByRole("group", { name: "Send to" }));
    expect(to.getAllByRole("radio").map((radio) => radio.closest("label")?.textContent)).toEqual([
      "Sam Lee · CEO sam@nightmarket.test",
      "Manager jo@nightmarket.test",
      "Accounts accounts@nightmarket.test",
    ]);
    expect(to.getByRole("radio", { name: /^Sam Lee · CEO/ })).toBeChecked();
    expect(screen.queryByLabelText("Where did you find their email?")).toBeNull();

    fireEvent.click(to.getByRole("radio", { name: /^Accounts/ }));
    expect(screen.getByRole("region", { name: "Email to accounts@nightmarket.test" })).toBeInTheDocument();
    type(/^Email$/, "Hi. Reply stop and I won’t email again.");
    await press("Open in Gmail");
    expect(screen.getByLabelText("Where did you find their email?")).toHaveFocus();
    expect(open).not.toHaveBeenCalled();
    type("Where did you find their email?", "Their invoice");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Open in Gmail" })));
    expect(new URL(open.mock.calls[0][0]).searchParams.get("to")).toBe("accounts@nightmarket.test");
    expect(api.changeSalesAddress).toHaveBeenCalledWith("Night Market", { id: "e2", set: { emailSource: "Their invoice" } }, expect.any(Function));
    expect(api.updateSalesPerson).not.toHaveBeenCalled();
    // Gone once Gmail has it: that's who it went to.
    expect(within(screen.getByRole("group", { name: "Send to" })).getByRole("radio", { name: /^Accounts/ })).toBeDisabled();
  });

  it("is to their one address, as before, when they have only one", async () => {
    await record(someone("Quiet Bar"));
    await press("Write email");
    expect(screen.queryByRole("group", { name: "Send to" })).toBeNull();
    expect(screen.getByText("quietbar@example.test")).toBeInTheDocument();
  });
});
