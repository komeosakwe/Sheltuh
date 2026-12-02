// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeleteAccountPage from "@/app/account/delete/page";
import { ApiError } from "@/lib/api/client";
import { AccountMismatchError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const getMyAccountDeletion = vi.fn();
const requestMyAccountDeletion = vi.fn();
const cancelMyAccountDeletion = vi.fn();
vi.mock("@/lib/api/me", () => ({
  getMyAccountDeletion: (...args: unknown[]) => getMyAccountDeletion(...args),
  requestMyAccountDeletion: (...args: unknown[]) => requestMyAccountDeletion(...args),
  cancelMyAccountDeletion: (...args: unknown[]) => cancelMyAccountDeletion(...args),
}));

afterEach(cleanup);
beforeEach(() => {
  getMyAccountDeletion.mockReset();
  requestMyAccountDeletion.mockReset();
  cancelMyAccountDeletion.mockReset();
});

const REQUESTED_AT = "2026-12-02T01:00:00.000Z";

function renderPage(auth: AuthContextValue = fakeAuthValue({ userId: "u1", email: "mia@example.com" })) {
  return render(
    <FakeAuthProvider value={auth}>
      <DeleteAccountPage />
    </FakeAuthProvider>,
  );
}

const section = (name: string) => {
  const found = screen.getByRole("heading", { name }).closest("section");
  if (!found) throw new Error(`${name} not rendered`);
  return found;
};

describe("/account/delete — the page", () => {
  it("names Sheltüh and the Sheltüh Door app, gives the steps, and says what's deleted and what's kept, for how long", () => {
    renderPage(fakeAuthValue({ status: "signed-out", email: undefined, userId: undefined }));
    expect(screen.getByRole("heading", { level: 1, name: "Delete your Sheltüh account" })).toBeInTheDocument();
    expect(screen.getByText(/One account signs you in to Sheltüh and to the Sheltüh Door app\./)).toBeInTheDocument();

    const steps = section("Steps");
    expect(within(steps).getAllByRole("listitem")).toHaveLength(4);
    expect(steps).toHaveTextContent("sign out of the app on each phone");
    expect(steps).toHaveTextContent("Choose Delete my account, then Yes, delete my account.");
    expect(steps).toHaveTextContent("If we don’t hear otherwise within 7 days, we delete the account");
    expect(within(steps).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute(
      "href",
      "mailto:support@sheltuh.com.au",
    );

    const deleted = section("What’s deleted");
    expect(deleted).toHaveTextContent("Your sign-in: your email address, password");
    expect(deleted).toHaveTextContent("Your Who’s Going profile");
    expect(deleted).toHaveTextContent("Your sign-in to the Sheltüh Door app stops working on every phone.");
    expect(deleted).toHaveTextContent("until another account signs in on it or you delete the app");
    expect(deleted).toHaveTextContent("The usage analytics linked to your account’s random ID.");

    const kept = section("What’s kept, and for how long");
    expect(kept).toHaveTextContent("We keep them as financial records.");
    expect(kept).toHaveTextContent("for 12 months after the event ends");
    expect(kept).toHaveTextContent("until 25 months after the event ends, then it’s deleted");
    expect(kept).toHaveTextContent("It’s kept until the report is resolved, then for 2 years.");
    expect(kept).toHaveTextContent("Stripe handles card payments and keeps its own records of them");
    expect(kept).toHaveTextContent("Your organiser profile, your events, their orders and your payout records");
    expect(kept).toHaveTextContent("the names and email addresses on that transfer are kept with the order");
    expect(kept).toHaveTextContent("Offers that weren’t accepted are deleted 30 days after the event ends.");
    expect(kept).toHaveTextContent("a profile’s display name, bio, Instagram username and photo");
    expect(kept).toHaveTextContent("It’s held for 30 days, linked to no account");
    expect(kept).toHaveTextContent("can include your email address and IP address");
    expect(within(kept).getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
    expect(within(kept).getByRole("link", { name: "What organisers see" })).toHaveAttribute("href", "/privacy#organiser-orders");
  });

  it("signed out: the steps and a Sign in link back to this page, and no API call", () => {
    renderPage(fakeAuthValue({ status: "signed-out", email: undefined, userId: undefined }));
    const box = section("Ask us to delete it");
    expect(within(box).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Faccount%2Fdelete");
    expect(within(box).queryByRole("button", { name: "Delete my account" })).toBeNull();
    expect(getMyAccountDeletion).not.toHaveBeenCalled();
  });

  it("demo: says accounts aren't available, and calls nothing", () => {
    renderPage(fakeAuthValue({ configured: false, status: "signed-out" }));
    expect(screen.getByRole("note")).toHaveTextContent("Accounts aren’t available in this demo.");
    expect(screen.queryByRole("button", { name: "Delete my account" })).toBeNull();
    expect(getMyAccountDeletion).not.toHaveBeenCalled();
  });
});

describe("/account/delete — asking", () => {
  it("confirms first (focus on Cancel; Cancel returns it), then stores the request and shows Request received", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: false });
    requestMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    renderPage();
    const box = section("Ask us to delete it");
    const del = await within(box).findByRole("button", { name: "Delete my account" });
    expect(box).toHaveTextContent("Signed in as mia@example.com.");

    fireEvent.click(del);
    const confirm = within(box).getByRole("group", { name: /Ask us to delete this account\?/ });
    const cancel = within(confirm).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    expect(requestMyAccountDeletion).not.toHaveBeenCalled();
    fireEvent.click(cancel);
    await waitFor(() => expect(within(box).getByRole("button", { name: "Delete my account" })).toHaveFocus());

    fireEvent.click(within(box).getByRole("button", { name: "Delete my account" }));
    fireEvent.click(within(box).getByRole("button", { name: "Yes, delete my account" }));
    const received = await within(box).findByRole("heading", { name: "Request received" });
    await waitFor(() => expect(received).toHaveFocus());
    expect(requestMyAccountDeletion).toHaveBeenCalledTimes(1);
    expect(within(box).getByRole("status")).toHaveTextContent(
      "You asked on 2 December 2026 for the account mia@example.com to be deleted.",
    );
    expect(within(box).queryByRole("button", { name: "Delete my account" })).toBeNull();
  });

  it("on a revisit with an open request: Request received, the confirmation email and Cancel my request", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    renderPage();
    const box = section("Ask us to delete it");
    expect(await within(box).findByRole("heading", { name: "Request received" })).toBeInTheDocument();
    const status = within(box).getByRole("status");
    expect(status).toHaveTextContent("You don’t need to ask again.");
    expect(status).toHaveTextContent("we’ll email that address to check it was you");
    expect(status).toHaveTextContent("within 7 days");
    expect(status).toHaveTextContent("If you run events on Sheltüh, we’ll talk to you about them first.");
    expect(within(box).getAllByRole("button").map((b) => b.textContent)).toEqual(["Cancel my request"]);
    expect(requestMyAccountDeletion).not.toHaveBeenCalled();
  });

  it("Cancel my request withdraws it, says so (focused), and offers Delete my account again", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    cancelMyAccountDeletion.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ requested: false });
    renderPage();
    const box = section("Ask us to delete it");
    fireEvent.click(await within(box).findByRole("button", { name: "Cancel my request" }));
    expect(await within(box).findByRole("alert")).toHaveTextContent("Couldn’t cancel your request. Try again.");
    fireEvent.click(within(box).getByRole("button", { name: "Cancel my request" }));
    const done = await within(box).findByText("Your request is cancelled. Your account stays.");
    await waitFor(() => expect(done).toHaveFocus());
    expect(within(box).getByRole("button", { name: "Delete my account" })).toBeInTheDocument();
    expect(cancelMyAccountDeletion).toHaveBeenCalledTimes(2);
  });

  it("a failed request keeps the confirm with an alert, and can be sent again", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: false });
    requestMyAccountDeletion
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({ requested: true, requestedAt: REQUESTED_AT });
    renderPage();
    const box = section("Ask us to delete it");
    fireEvent.click(await within(box).findByRole("button", { name: "Delete my account" }));
    const yes = within(box).getByRole("button", { name: "Yes, delete my account" });
    fireEvent.click(yes);
    expect(await within(box).findByRole("alert")).toHaveTextContent("Couldn’t send your request. Try again.");
    fireEvent.click(within(box).getByRole("button", { name: "Yes, delete my account" }));
    expect(await within(box).findByRole("heading", { name: "Request received" })).toBeInTheDocument();
    expect(requestMyAccountDeletion).toHaveBeenCalledTimes(2);
  });

  it("a request answered with no open request (closed in between) keeps the confirm, says so, and keeps focus", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: false });
    requestMyAccountDeletion
      .mockResolvedValueOnce({ requested: false })
      .mockResolvedValueOnce({ requested: true, requestedAt: REQUESTED_AT });
    renderPage();
    const box = section("Ask us to delete it");
    fireEvent.click(await within(box).findByRole("button", { name: "Delete my account" }));
    const yes = within(box).getByRole("button", { name: "Yes, delete my account" });
    yes.focus();
    fireEvent.click(yes);
    expect(await within(box).findByRole("alert")).toHaveTextContent("Your request wasn’t recorded. Try again.");
    expect(within(box).queryByRole("heading", { name: "Request received" })).toBeNull();
    expect(within(box).getByRole("button", { name: "Yes, delete my account" })).toHaveFocus();
    fireEvent.click(within(box).getByRole("button", { name: "Yes, delete my account" }));
    expect(await within(box).findByRole("heading", { name: "Request received" })).toBeInTheDocument();
  });

  it("an expired session says so, with Sign in back to this page", async () => {
    getMyAccountDeletion.mockRejectedValue(new ApiError(401, "Sign in required."));
    renderPage();
    const alert = await within(section("Ask us to delete it")).findByRole("alert");
    expect(alert).toHaveTextContent("Your session has expired. Sign in again to continue.");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Faccount%2Fdelete");
  });

  it("a failed check offers Try again, which looks again", async () => {
    getMyAccountDeletion.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({ requested: false });
    renderPage();
    const box = section("Ask us to delete it");
    expect(await within(box).findByRole("alert")).toHaveTextContent("Couldn’t check your account. Try again.");
    fireEvent.click(within(box).getByRole("button", { name: "Try again" }));
    expect(await within(box).findByRole("button", { name: "Delete my account" })).toBeInTheDocument();
    expect(getMyAccountDeletion).toHaveBeenCalledTimes(2);
  });
});

describe("/account/delete — another account signs in (another tab)", () => {
  const A = () => fakeAuthValue({ userId: "uA", email: "ann@example.com" });
  const B = () => fakeAuthValue({ userId: "uB", email: "bo@example.com" });
  const page = (auth: AuthContextValue) => (
    <FakeAuthProvider value={auth}>
      <DeleteAccountPage />
    </FakeAuthProvider>
  );

  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  it("says the account changed (not that the session expired) when the token is another account's", async () => {
    getMyAccountDeletion.mockRejectedValue(new AccountMismatchError());
    renderPage();
    expect(await within(section("Ask us to delete it")).findByRole("alert")).toHaveTextContent(
      "You’re now signed in to a different account. Reload this page to continue.",
    );
  });

  it("A's confirm step and 'request cancelled' aren't shown to B", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    cancelMyAccountDeletion.mockResolvedValue({ requested: false });
    const { rerender } = render(page(A()));
    const box = () => section("Ask us to delete it");
    fireEvent.click(await within(box()).findByRole("button", { name: "Cancel my request" }));
    expect(await within(box()).findByText("Your request is cancelled. Your account stays.")).toBeInTheDocument();
    fireEvent.click(within(box()).getByRole("button", { name: "Delete my account" }));
    expect(within(box()).getByRole("group")).toBeInTheDocument();

    getMyAccountDeletion.mockResolvedValue({ requested: false });
    rerender(page(B()));
    await waitFor(() => expect(box()).toHaveTextContent("Signed in as bo@example.com."));
    expect(within(box()).queryByText("Your request is cancelled. Your account stays.")).toBeNull();
    expect(within(box()).queryByRole("group")).toBeNull();
    expect(within(box()).getByRole("button", { name: "Delete my account" })).not.toHaveFocus();
  });

  it("A, then B, then A again: A's old confirm step and 'request cancelled' don't come back", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    cancelMyAccountDeletion.mockResolvedValue({ requested: false });
    const { rerender } = render(page(A()));
    const box = () => section("Ask us to delete it");
    fireEvent.click(await within(box()).findByRole("button", { name: "Cancel my request" }));
    expect(await within(box()).findByText("Your request is cancelled. Your account stays.")).toBeInTheDocument();
    fireEvent.click(within(box()).getByRole("button", { name: "Delete my account" }));
    expect(within(box()).getByRole("group")).toBeInTheDocument();

    getMyAccountDeletion.mockResolvedValue({ requested: false });
    rerender(page(B()));
    await waitFor(() => expect(box()).toHaveTextContent("Signed in as bo@example.com."));
    rerender(page(A()));
    await waitFor(() => expect(box()).toHaveTextContent("Signed in as ann@example.com."));
    expect(await within(box()).findByRole("button", { name: "Delete my account" })).toBeInTheDocument();
    expect(within(box()).queryByText("Your request is cancelled. Your account stays.")).toBeNull();
    expect(within(box()).queryByRole("group")).toBeNull();
  });

  it("A's request answered after B signed in is dropped: B isn't stuck or shown A's request", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: false });
    const pending = deferred<{ requested: boolean; requestedAt?: string }>();
    requestMyAccountDeletion.mockReturnValue(pending.promise);
    const { rerender } = render(page(A()));
    const box = () => section("Ask us to delete it");
    fireEvent.click(await within(box()).findByRole("button", { name: "Delete my account" }));
    fireEvent.click(within(box()).getByRole("button", { name: "Yes, delete my account" }));

    rerender(page(B()));
    await waitFor(() => expect(box()).toHaveTextContent("Signed in as bo@example.com."));
    pending.resolve({ requested: true, requestedAt: REQUESTED_AT });
    await new Promise((r) => setTimeout(r, 0));
    expect(within(box()).queryByRole("heading", { name: "Request received" })).toBeNull();
    expect(within(box()).queryByText("Checking your account…")).toBeNull();
    expect(within(box()).getByRole("button", { name: "Delete my account" })).toBeInTheDocument();
  });

  it("A's cancel answered after B signed in is dropped: B still sees their own open request", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    const pending = deferred<{ requested: boolean }>();
    cancelMyAccountDeletion.mockReturnValue(pending.promise);
    const { rerender } = render(page(A()));
    const box = () => section("Ask us to delete it");
    fireEvent.click(await within(box()).findByRole("button", { name: "Cancel my request" }));

    rerender(page(B()));
    await waitFor(() => expect(within(box()).getByRole("status")).toHaveTextContent("bo@example.com"));
    pending.resolve({ requested: false });
    await new Promise((r) => setTimeout(r, 0));
    expect(within(box()).getByRole("heading", { name: "Request received" })).toBeInTheDocument();
    expect(within(box()).queryByText("Your request is cancelled. Your account stays.")).toBeNull();
    expect(within(box()).getByRole("button", { name: "Cancel my request" })).not.toHaveAttribute("aria-disabled");
  });

  it("A's cancel answered after A, then B, then A again: A looks again and sees it cancelled, without the notice or focus", async () => {
    // A's fresh look-up answers before A's earlier cancel lands, so it still shows the open request.
    getMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    const pending = deferred<{ requested: boolean }>();
    cancelMyAccountDeletion.mockReturnValue(pending.promise);
    const { rerender } = render(page(A()));
    const box = () => section("Ask us to delete it");
    fireEvent.click(await within(box()).findByRole("button", { name: "Cancel my request" }));

    rerender(page(B()));
    await waitFor(() => expect(within(box()).getByRole("status")).toHaveTextContent("bo@example.com"));
    rerender(page(A()));
    await waitFor(() => expect(within(box()).getByRole("status")).toHaveTextContent("ann@example.com"));
    expect(within(box()).getByRole("button", { name: "Cancel my request" })).not.toHaveAttribute("aria-disabled");

    getMyAccountDeletion.mockResolvedValue({ requested: false });
    const looks = getMyAccountDeletion.mock.calls.length;
    pending.resolve({ requested: false });
    const remove = await within(box()).findByRole("button", { name: "Delete my account" });
    expect(getMyAccountDeletion.mock.calls.length).toBe(looks + 1);
    expect(within(box()).queryByText("Your request is cancelled. Your account stays.")).toBeNull();
    expect(remove).not.toHaveFocus();
  });

  it("A's request answered after A, then B, then A again: A looks again and sees it received, without the focus move", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: false });
    const pending = deferred<{ requested: boolean; requestedAt?: string }>();
    requestMyAccountDeletion.mockReturnValue(pending.promise);
    const { rerender } = render(page(A()));
    const box = () => section("Ask us to delete it");
    fireEvent.click(await within(box()).findByRole("button", { name: "Delete my account" }));
    fireEvent.click(within(box()).getByRole("button", { name: "Yes, delete my account" }));

    rerender(page(B()));
    await waitFor(() => expect(box()).toHaveTextContent("Signed in as bo@example.com."));
    rerender(page(A()));
    await waitFor(() => expect(box()).toHaveTextContent("Signed in as ann@example.com."));
    expect(within(box()).queryByRole("group")).toBeNull();

    getMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    pending.resolve({ requested: true, requestedAt: REQUESTED_AT });
    const received = await within(box()).findByRole("heading", { name: "Request received" });
    expect(received).not.toHaveFocus();
  });

  it("A's old cancel answering after A asks again doesn't hide the new request", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    const oldCancel = deferred<{ requested: boolean }>();
    cancelMyAccountDeletion.mockReturnValue(oldCancel.promise);
    const { rerender } = render(page(A()));
    const box = () => section("Ask us to delete it");
    fireEvent.click(await within(box()).findByRole("button", { name: "Cancel my request" }));

    // The cancel lands on the server, but its answer is slow. A, then B, then A again asks again.
    getMyAccountDeletion.mockResolvedValue({ requested: false });
    rerender(page(B()));
    await waitFor(() => expect(box()).toHaveTextContent("Signed in as bo@example.com."));
    rerender(page(A()));
    fireEvent.click(await within(box()).findByRole("button", { name: "Delete my account" }));
    requestMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    fireEvent.click(within(box()).getByRole("button", { name: "Yes, delete my account" }));
    expect(await within(box()).findByRole("heading", { name: "Request received" })).toBeInTheDocument();

    // The old cancel's answer: the page looks again rather than showing it, and the new request stands.
    getMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    oldCancel.resolve({ requested: false });
    await waitFor(() => expect(within(box()).getByRole("heading", { name: "Request received" })).toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 0));
    expect(within(box()).getByRole("heading", { name: "Request received" })).toBeInTheDocument();
    expect(within(box()).queryByRole("button", { name: "Delete my account" })).toBeNull();
  });

  it("a look-up that read before A's old cancel landed and answers after it is ignored", async () => {
    getMyAccountDeletion.mockResolvedValue({ requested: true, requestedAt: REQUESTED_AT });
    const oldCancel = deferred<{ requested: boolean }>();
    cancelMyAccountDeletion.mockReturnValue(oldCancel.promise);
    const { rerender } = render(page(A()));
    const box = () => section("Ask us to delete it");
    fireEvent.click(await within(box()).findByRole("button", { name: "Cancel my request" }));

    rerender(page(B()));
    await waitFor(() => expect(box()).toHaveTextContent("bo@example.com"));
    // A's fresh look-up reads before the cancel lands, and answers late.
    const staleLook = deferred<{ requested: boolean; requestedAt?: string }>();
    getMyAccountDeletion.mockReturnValueOnce(staleLook.promise).mockResolvedValue({ requested: false });
    rerender(page(A()));
    expect(await within(box()).findByRole("progressbar", { name: "Checking your account" })).toBeInTheDocument();

    oldCancel.resolve({ requested: false });
    expect(await within(box()).findByRole("button", { name: "Delete my account" })).toBeInTheDocument();
    staleLook.resolve({ requested: true, requestedAt: REQUESTED_AT });
    await new Promise((r) => setTimeout(r, 0));
    expect(within(box()).queryByRole("heading", { name: "Request received" })).toBeNull();
    expect(within(box()).getByRole("button", { name: "Delete my account" })).toBeInTheDocument();
  });
});
