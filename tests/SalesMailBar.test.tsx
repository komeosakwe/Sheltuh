// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import SalesMailBar from "@/components/admin/sales/SalesMailBar";
import SalesMailConnected from "@/components/admin/sales/SalesMailConnected";
import { ApiError } from "@/lib/api/client";
import { emailCounts, type SalesBoard, type SalesLogEntry, type SalesMailStatus } from "@/lib/sales";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

const api = vi.hoisted(() => ({ startSalesMailbox: vi.fn(), connectSalesMailbox: vi.fn(), disconnectSalesMailbox: vi.fn(), answerSalesFound: vi.fn() }));
vi.mock("@/lib/api/sales", () => api);

const TODAY = "2027-01-06"; // a Wednesday
const entry = (kind: SalesLogEntry["kind"], day: string): SalesLogEntry => ({ id: `${kind}${day}`, personId: "p", kind, note: "", createdAt: `${day}T01:00:00Z`, by: null });
const LOG = [entry("email", "2027-01-03"), entry("email", "2027-01-04"), entry("email", TODAY), entry("reply", "2027-01-05"), entry("call", TODAY)];
const BOX = { id: "b1", email: "sales@sheltuh.test", problem: null, checkedAt: "2027-01-06T01:00:00Z", stale: false };
const FOUND = { id: "f1", email: "kim@brew.test", name: "Kim", org: "Brew Co", track: "sponsor" as const, summary: "Asked them to sponsor an event" };
const boardWith = (mail?: Partial<SalesMailStatus>): SalesBoard => ({
  people: [], log: LOG, targets: { host: 0, venue: 0, sponsor: 0, funding: 0 },
  ...(mail && { mail: { sorting: true, sortingDownSince: null, mailboxes: [], found: [], ...mail } }),
});

const onChanged = vi.fn();
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); };
});
beforeEach(() => {
  onChanged.mockReset();
  for (const mock of Object.values(api)) mock.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

const show = (mail?: Partial<SalesMailStatus>) =>
  render(
    <FakeAuthProvider value={fakeAuthValue({ isAdmin: true })}>
      <SalesMailBar board={boardWith(mail)} today={TODAY} onChanged={onChanged} />
    </FakeAuthProvider>,
  );
const press = async (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

describe("sales emails on the page", () => {
  it("counts from Monday, in Melbourne", () => {
    expect(emailCounts(LOG, TODAY)).toEqual({ today: 1, week: 2, replies: 1 });
    expect(emailCounts([entry("email", "2027-01-10")], "2027-01-10")).toEqual({ today: 1, week: 1, replies: 0 });
  });

  it("counts one email to several people once", () => {
    const [a, b] = ["p1", "p2"].map((personId) => ({ ...entry("email", TODAY), id: personId, personId, emailKey: "k1" }));
    expect(emailCounts([a, b, { ...entry("email", TODAY), emailKey: null }, entry("email", TODAY)], TODAY)).toEqual({ today: 3, week: 3, replies: 0 });
  });

  it("shows only the counts while the link is switched off", () => {
    show();
    expect(screen.getByText("2 sales emails this week")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("says when Google can't be opened", async () => {
    api.startSalesMailbox.mockRejectedValue(new ApiError(503, "The Gmail link isn’t set up yet."));
    show({});
    await press("Connect Gmail");
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Connect Gmail" }).at(-1)!));
    expect(screen.getByRole("alert").textContent).toContain("Couldn’t open Google");
  });

  it("disconnects on the second press, and says when a mailbox needs connecting again", async () => {
    api.disconnectSalesMailbox.mockResolvedValue({ revoked: false });
    show({ mailboxes: [{ ...BOX, problem: "reconnect" }] });
    expect(screen.getByText(/We can’t read sales@sheltuh.test/)).toBeTruthy();
    await press("Gmail settings");
    expect(screen.getByRole("button", { name: "Connect again" })).toBeTruthy();
    await press("Disconnect sales@sheltuh.test");
    expect(api.disconnectSalesMailbox).not.toHaveBeenCalled();
    await press("Press again to disconnect sales@sheltuh.test");
    expect(api.disconnectSalesMailbox).toHaveBeenCalledWith("b1", expect.any(Function));
    expect(onChanged).toHaveBeenCalledOnce();
    // Google couldn't be told: the admin has to.
    expect(screen.getByRole("alert").textContent).toContain("We’ve stopped reading sales@sheltuh.test, but Google still lists our access.");
    expect(screen.getByRole("link").getAttribute("href")).toBe("https://myaccount.google.com/connections");
  });

  it("says when a mailbox hasn't had a good check for a while, and not before", async () => {
    show({ mailboxes: [{ ...BOX, problem: "failed" }] });
    expect(screen.queryByText(/last finished checking/)).toBeNull();
    cleanup();
    show({ mailboxes: [{ ...BOX, problem: "failed", stale: true }, { ...BOX, id: "b2", email: "new@sheltuh.test", checkedAt: null, stale: true }] });
    expect(screen.getByText(/We last finished checking sales@sheltuh.test on Wed,? 6 Jan,? (at )?12:00\s?pm/)).toBeTruthy();
    expect(screen.getByText(/We haven’t been able to read new@sheltuh.test yet/)).toBeTruthy();
  });

  it("says when only Claude's part is missing", () => {
    show({ mailboxes: [BOX], sortingDownSince: "2027-01-06T01:00:00Z" });
    expect(screen.queryByText(/last finished checking/)).toBeNull();
    expect(screen.getByText(/Claude hasn’t been able to sum up emails since Wed,? 6 Jan/).textContent).toContain("in case anyone asked us to stop");
  });

  it("adds someone Claude found, or leaves them out", async () => {
    show({ mailboxes: [BOX], found: [FOUND, { ...FOUND, id: "f2", org: "Pipes" }] });
    await press("2 found in Gmail");
    await press("Add Brew Co to sponsors");
    expect(api.answerSalesFound).toHaveBeenLastCalledWith("f1", "sponsor", expect.any(Function));
    expect(screen.queryByText("Brew Co")).toBeNull();
    await press("Not sales: Pipes");
    expect(api.answerSalesFound).toHaveBeenLastCalledWith("f2", null, expect.any(Function));
    expect(screen.getByText("That’s all of them.")).toBeTruthy();
  });
});

describe("back from Google", () => {
  const land = async (query: string) => {
    window.history.replaceState(null, "", `/admin/sales/connected${query}`);
    await act(async () => void render(<FakeAuthProvider value={fakeAuthValue({ isAdmin: true })}><SalesMailConnected /></FakeAuthProvider>));
  };

  it("links the mailbox once and takes the code out of the address bar", async () => {
    api.connectSalesMailbox.mockResolvedValue({ email: "sales@sheltuh.test" });
    await land("?code=c&state=s");
    expect(api.connectSalesMailbox).toHaveBeenCalledExactlyOnceWith("c", "s", expect.any(Function));
    expect(window.location.search).toBe("");
    expect(screen.getByRole("status").textContent).toContain("sales@sheltuh.test is connected");
  });

  it("says so when it was cancelled", async () => {
    await land("?error=access_denied");
    expect(api.connectSalesMailbox).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Gmail wasn’t connected");
  });
});
