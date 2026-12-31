// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SalesMailAlerts, SalesMailFoot, SalesMailSheets, type MailSheet } from "@/components/admin/sales/SalesMailBar";
import SalesMailConnected from "@/components/admin/sales/SalesMailConnected";
import { ApiError } from "@/lib/api/client";
import type { SalesMailStatus } from "@/lib/sales";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

const api = vi.hoisted(() => ({ startSalesMailbox: vi.fn(), connectSalesMailbox: vi.fn(), disconnectSalesMailbox: vi.fn(), answerSalesFound: vi.fn() }));
vi.mock("@/lib/api/sales", () => api);

const TODAY = "2027-01-06"; // a Wednesday
const BOX = { id: "b1", email: "sales@sheltuh.test", problem: null, checkedAt: "2027-01-06T01:00:00Z", stale: false, connectedBy: "admin-1" };
const FOUND = { id: "f1", email: "kim@brew.test", name: "Kim", org: "Brew Co", track: "sponsor" as const, summary: "Asked them to sponsor an event" };
/** Both ends of Today's Gmail, and the sheets they open. */
function Mail({ mail }: { mail: SalesMailStatus }) {
  const [open, setOpen] = useState<MailSheet | null>(null);
  return (
    <>
      <SalesMailAlerts mail={mail} onOpen={setOpen} />
      <SalesMailFoot mail={mail} today={TODAY} onOpen={setOpen} />
      <SalesMailSheets mail={mail} open={open} onClose={() => setOpen(null)} onChanged={onChanged} />
    </>
  );
}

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

const show = (mail: Partial<SalesMailStatus> = {}, auth = fakeAuthValue({ isAdmin: true })) =>
  render(
    <FakeAuthProvider value={auth}>
      <Mail mail={{ sorting: true, sortingDownSince: null, mailboxes: [], found: [], ...mail }} />
    </FakeAuthProvider>,
  );
const press = async (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

describe("sales emails on the page", () => {
  it("says when Google can't be opened", async () => {
    api.startSalesMailbox.mockRejectedValue(new ApiError(503, "The Gmail link isn’t set up yet."));
    show();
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

  it("the sales role disconnects only the mailbox it linked; an admin any (the API refuses the rest)", async () => {
    const theirs = { ...BOX, id: "b2", email: "dana@sheltuh.test", connectedBy: "sales-1" };
    show({ mailboxes: [BOX, theirs] }, fakeAuthValue({ userId: "sales-1", isSales: true }));
    await press("Gmail settings");
    expect(screen.queryByRole("button", { name: "Disconnect sales@sheltuh.test" })).toBeNull();
    expect(screen.getByText("sales@sheltuh.test")).toBeTruthy();
    await press("Disconnect dana@sheltuh.test");
    await press("Press again to disconnect dana@sheltuh.test");
    expect(api.disconnectSalesMailbox).toHaveBeenCalledWith("b2", expect.any(Function));
    cleanup();
    show({ mailboxes: [BOX, theirs] }, fakeAuthValue({ userId: "admin-2", isAdmin: true }));
    await press("Gmail settings");
    expect(screen.getByRole("button", { name: "Disconnect sales@sheltuh.test" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Disconnect dana@sheltuh.test" })).toBeTruthy();
  });

  it("says when a mailbox hasn't had a good check for a while, and not before", async () => {
    show({ mailboxes: [{ ...BOX, problem: "failed" }] });
    expect(screen.queryByText(/last finished checking/)).toBeNull();
    cleanup();
    show({ mailboxes: [{ ...BOX, problem: "failed", stale: true }, { ...BOX, id: "b2", email: "new@sheltuh.test", checkedAt: null, stale: true }] });
    expect(screen.getByText(/We last finished checking sales@sheltuh.test on Wed,? 6 Jan,? (at )?12:00\s?pm/)).toBeTruthy();
    expect(screen.getByText(/We haven’t been able to read new@sheltuh.test yet/)).toBeTruthy();
    // The notice says when it was, and settings are beside it: no second line at the foot.
    expect(screen.queryByText(/^Gmail last checked/)).toBeNull();
    expect(screen.getAllByRole("button", { name: "Gmail settings" })).toHaveLength(1);
  });

  it("says when only Claude's part is missing", () => {
    show({ mailboxes: [BOX], sortingDownSince: "2027-01-06T01:00:00Z" });
    expect(screen.queryByText(/last finished checking/)).toBeNull();
    expect(screen.getByText(/Claude hasn’t been able to sum up emails since Wed,? 6 Jan/).textContent).toContain("in case anyone asked us to stop");
    // Gmail itself is fine.
    expect(screen.getByText(/^Gmail last checked 12:00\s?pm$/)).toBeTruthy();
  });

  it("says which mailbox an offer was found in when the API says so (an admin's view)", async () => {
    show({ mailboxes: [BOX], found: [{ ...FOUND, foundIn: "dana@sheltuh.test" }, { ...FOUND, id: "f2", org: "Pipes", foundIn: null }, { ...FOUND, id: "f3", org: "Last" }] });
    await press("3 found in Gmail");
    const offer = (name: string) => screen.getByRole("heading", { name }).closest("li")!;
    expect(offer("Brew Co").textContent).toContain("Found in dana@sheltuh.test");
    for (const name of ["Pipes", "Last"]) expect(offer(name).textContent).not.toContain("Found in");
  });

  it("adds someone Claude found, or leaves them out", async () => {
    show({ mailboxes: [BOX], found: [{ ...FOUND, id: "f0", org: "Trams" }, FOUND, { ...FOUND, id: "f2", org: "Pipes" }, { ...FOUND, id: "f3", org: "Last" }] });
    await press("4 found in Gmail");
    // On to the next each time, the last when there's none after, and the sheet's own heading at the end.
    const focused = (name: string) => expect(screen.getByRole("heading", { name })).toHaveFocus();
    await press("Not sales: Last");
    focused("Pipes");
    await press("Not sales: Trams");
    focused("Brew Co");
    await press("Add to sponsors: Brew Co");
    focused("Pipes");
    expect(api.answerSalesFound).toHaveBeenLastCalledWith("f1", "sponsor", expect.any(Function));
    expect(screen.queryByText("Brew Co")).toBeNull();
    await press("Not sales: Pipes");
    expect(api.answerSalesFound).toHaveBeenLastCalledWith("f2", null, expect.any(Function));
    expect(screen.getByText("That’s all of them.")).toBeTruthy();
    focused("Found in Gmail");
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
