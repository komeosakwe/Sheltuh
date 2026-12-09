// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AccountDeletion from "@/components/account/AccountDeletion";
import {
  DELETED_WITH_ACCOUNT,
  HOST_KEPT_ITEM,
  KEPT_AFTER_DELETION,
  keptAfterDeletion,
  ORGANISER_APPLICATION_ITEM,
} from "@/lib/account-deletion";
import { ApiError } from "@/lib/api/client";
import type { AccountDeletionRequestState, AccountDeletionState } from "@/lib/api/types";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/**
 * /account/delete (components/account/AccountDeletion.tsx; docs/design/account-deletion.md §5.2): every state, A
 * to H, and what each DELETE /api/me answer leads to. The API is mocked at lib/api/me.ts; the rest is real
 * (InlineReauth signs in through the fake auth's signIn).
 */

const getAccountDeletion = vi.fn<() => Promise<AccountDeletionState>>();
const deleteAccount = vi.fn<() => Promise<void>>();
const requestAccountDeletion = vi.fn<() => Promise<AccountDeletionRequestState>>();
const cancelAccountDeletion = vi.fn<() => Promise<AccountDeletionRequestState>>();
vi.mock("@/lib/api/me", () => ({
  getAccountDeletion: () => getAccountDeletion(),
  deleteAccount: () => deleteAccount(),
  requestAccountDeletion: () => requestAccountDeletion(),
  cancelAccountDeletion: () => cancelAccountDeletion(),
}));

afterEach(cleanup);
beforeEach(() => {
  for (const mock of [getAccountDeletion, deleteAccount, requestAccountDeletion, cancelAccountDeletion]) mock.mockReset();
});

const MIA = { userId: "u1", email: "mia@example.com" };

const DELETE_MODE: AccountDeletionState = {
  mode: "delete",
  recentSignIn: true,
  withdrawsBuyerDetails: true,
  upcoming: { bought: 0, received: 0 },
};
const HOST_MODE: AccountDeletionState = {
  mode: "host",
  recentSignIn: true,
  withdrawsBuyerDetails: true,
  upcoming: { bought: 0, received: 0 },
  host: { name: "Northside Noise", requestedAt: null },
};
const ADMIN_MODE: AccountDeletionState = { ...DELETE_MODE, mode: "admin" };

function renderPage(auth: AuthContextValue = fakeAuthValue(MIA)) {
  const result = render(
    <FakeAuthProvider value={auth}>
      <AccountDeletion />
    </FakeAuthProvider>,
  );
  return {
    ...result,
    rerenderWith: (next: AuthContextValue) =>
      result.rerender(
        <FakeAuthProvider value={next}>
          <AccountDeletion />
        </FakeAuthProvider>,
      ),
  };
}

const status = () => screen.getByRole("status");
const listItems = (heading: string) => {
  const section = screen.getByRole("heading", { name: heading }).closest("section");
  if (!section) throw new Error(`${heading} not in a section`);
  return within(section)
    .getAllByRole("listitem")
    .map((li) => li.textContent);
};

/** Delete mode, confirmed recently: up to the inline confirm (State D3). */
async function openConfirm() {
  getAccountDeletion.mockResolvedValue(DELETE_MODE);
  renderPage();
  fireEvent.click(await screen.findByRole("button", { name: "Delete account" }));
  return screen.getByRole("group", { name: "Delete your Sheltüh account?" });
}

describe("/account/delete signed out (State A) and in the demo", () => {
  it("signed out: the public explainer, with Sign in coming back here, the lists and the other situations", () => {
    renderPage(fakeAuthValue({ status: "signed-out", email: undefined }));
    expect(screen.getByRole("heading", { level: 1, name: "Delete your Sheltüh account" })).toBeInTheDocument();
    const how = screen.getByRole("heading", { name: "How to delete it" }).closest("section");
    if (!how) throw new Error("no How section");
    expect(within(how).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "In the Sheltüh app: sign in, open Me, then Delete account.",
      "On the web: sign in, then go to Settings and choose Delete your account. It brings you back here.",
      "You’ll sign in again to confirm it’s you, then confirm the deletion.",
    ]);
    expect(within(how).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Faccount%2Fdelete");
    expect(listItems("What’s deleted straight away")).toEqual([...DELETED_WITH_ACCOUNT]);
    expect(listItems("What’s kept, and for how long")).toEqual([...KEPT_AFTER_DELETION]);
    const other = screen.getByRole("heading", { name: "Other situations" }).closest("section");
    if (!other) throw new Error("no Other section");
    expect(other).toHaveTextContent("Sign in and request deletion here, and we’ll close it within 30 days.");
    expect(within(other).getAllByRole("link", { name: "support@sheltuh.com.au" })[0]).toHaveAttribute(
      "href",
      "mailto:support@sheltuh.com.au",
    );
    expect(screen.getByRole("link", { name: "privacy policy" })).toHaveAttribute("href", "/privacy#account-deletion");
    expect(getAccountDeletion).not.toHaveBeenCalled();
  });

  it("demo: the explainer without Sign in, with the demo note, and no API calls", () => {
    renderPage(fakeAuthValue({ configured: false, status: "signed-out", email: undefined }));
    expect(screen.getByRole("note")).toHaveTextContent("Accounts aren’t available in this demo.");
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Other situations" }).closest("section")).toHaveTextContent(
      "Run a host page? You can’t delete it yourself, because ticket buyers and payouts come first. Request deletion here",
    );
    expect(getAccountDeletion).not.toHaveBeenCalled();
  });
});

describe("/account/delete signed in: loading (B), error (C), signed out by the server (G)", () => {
  it("shows the loader while the session or the state loads", async () => {
    const { rerenderWith } = renderPage(fakeAuthValue({ status: "loading", email: undefined }));
    expect(screen.getByRole("heading", { level: 1, name: "Delete your account" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Loading your account" })).toBeInTheDocument();
    getAccountDeletion.mockReturnValue(new Promise(() => {}));
    rerenderWith(fakeAuthValue(MIA));
    expect(screen.getByRole("progressbar", { name: "Loading your account" })).toBeInTheDocument();
    await waitFor(() => expect(getAccountDeletion).toHaveBeenCalledTimes(1));
  });

  it("a failure says so, with Try again (busy while it tries); once loaded, focus goes to the first section", async () => {
    getAccountDeletion.mockRejectedValueOnce(new ApiError(500, "boom"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t load your account. Check your connection, then try again.",
    );
    let resolve: (state: AccountDeletionState) => void = () => {};
    getAccountDeletion.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const retry = screen.getByRole("button", { name: "Try again" });
    retry.focus();
    fireEvent.click(retry);
    expect(await screen.findByRole("button", { name: "Trying again…" })).toHaveAttribute("aria-disabled", "true");
    await act(async () => resolve(DELETE_MODE));
    await waitFor(() => expect(screen.getByRole("heading", { name: "What’s deleted straight away" })).toHaveFocus());
  });

  it("a 401 on loading asks to sign in again (locked to this account), then loads again", async () => {
    getAccountDeletion.mockRejectedValueOnce(new ApiError(401, "Sign in required."));
    const auth = fakeAuthValue(MIA);
    renderPage(auth);
    expect(await screen.findByRole("heading", { name: "Sign in again" })).toBeInTheDocument();
    expect(screen.getByText("You’ve been signed out. Sign in again to delete your account.")).toBeInTheDocument();
    const email = screen.getByLabelText("Email");
    expect(email).toHaveValue("mia@example.com");
    expect(email).toHaveProperty("readOnly", true);

    getAccountDeletion.mockResolvedValueOnce(DELETE_MODE);
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter2" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete account" })).toHaveFocus());
    expect(auth.signIn).toHaveBeenCalledWith("mia@example.com", "hunter2", undefined);
    expect(status()).toHaveTextContent("Confirmed. You can delete your account now.");
  });
});

describe("/account/delete in delete mode (State D)", () => {
  it("leads with the signed-in account and upcoming tickets, then the lists, the profile alternative and the action", async () => {
    getAccountDeletion.mockResolvedValue({ ...DELETE_MODE, upcoming: { bought: 2, received: 1 } });
    renderPage();
    const action = await screen.findByRole("heading", { name: "Delete your account", level: 2 });
    expect(screen.getByText(/^Signed in as/)).toHaveTextContent("Signed in as mia@example.com");
    expect(screen.getByText("You have tickets for upcoming events")).toBeInTheDocument();
    expect(screen.getByText("Bought: 2 events")).toBeInTheDocument();
    expect(screen.getByText("Sent to you: 1 event")).toBeInTheDocument();
    expect(
      screen.getByText(/They stay valid\. Their QR codes were emailed to/).textContent,
    ).toBe(
      "They stay valid. Their QR codes were emailed to mia@example.com. Once your account is deleted you can’t see them in My tickets, so keep those emails.",
    );
    expect(listItems("What’s deleted straight away")).toEqual([...DELETED_WITH_ACCOUNT]);
    expect(listItems("What’s kept, and for how long")).toEqual([...KEPT_AFTER_DELETION]);
    expect(screen.getByRole("link", { name: "Delete your profile instead" })).toHaveAttribute("href", "/account#privacy-title");
    expect(action.closest("section")).toHaveTextContent("This can’t be undone. You’ll be signed out on every device.");
    // In reading order: tickets, then the lists, then the action.
    const order = [
      screen.getByText("You have tickets for upcoming events"),
      screen.getByRole("heading", { name: "What’s deleted straight away" }),
      screen.getByRole("heading", { name: "What’s kept, and for how long" }),
      action,
    ];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("no upcoming tickets: no tickets block; an unconfirmed email says what that means", async () => {
    getAccountDeletion.mockResolvedValue({ ...DELETE_MODE, withdrawsBuyerDetails: false });
    renderPage();
    await screen.findByRole("button", { name: "Delete account" });
    expect(screen.queryByText("You have tickets for upcoming events")).toBeNull();
    expect(listItems("What’s kept, and for how long")).toEqual([...keptAfterDeletion(false)]);
  });

  it("not signed in recently (D1): Confirm it's you first, locked to this account; once confirmed, Delete account", async () => {
    getAccountDeletion.mockResolvedValueOnce({ ...DELETE_MODE, recentSignIn: false });
    const auth = fakeAuthValue(MIA);
    renderPage(auth);
    const section = (await screen.findByRole("heading", { name: "Confirm it’s you" })).closest("section");
    if (!section) throw new Error("no section");
    expect(section).toHaveTextContent("Sign in again to delete your account. You’ll then have 10 minutes.");
    expect(within(section).getByLabelText("Email")).toHaveValue("mia@example.com");
    expect(within(section).getByLabelText("Email")).toHaveProperty("readOnly", true);
    expect(within(section).getByRole("link", { name: "Forgot your password?" })).toHaveAttribute(
      "href",
      "/forgot-password?next=%2Faccount%2Fdelete",
    );
    // Hidden, not dead: no Delete button until confirmed.
    expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();

    getAccountDeletion.mockResolvedValueOnce(DELETE_MODE);
    fireEvent.change(within(section).getByLabelText("Password"), { target: { value: "hunter2" } });
    fireEvent.click(within(section).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete account" })).toHaveFocus());
    expect(status()).toHaveTextContent("Confirmed. You can delete your account now.");
    expect(screen.queryByRole("heading", { name: "Confirm it’s you" })).toBeNull();
  });

  it("the inline confirm: focus on Cancel; Cancel and Escape go back to Delete account", async () => {
    const group = await openConfirm();
    expect(group).toHaveAccessibleDescription("Signed in as mia@example.com. This can’t be undone.");
    const cancel = within(group).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    // Equal weight: the destructive one first, the pair side by side.
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["Yes, delete my account", "Cancel"]);

    fireEvent.click(cancel);
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete account" })).toHaveFocus());
    expect(screen.queryByRole("group")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
    fireEvent.keyDown(within(screen.getByRole("group")).getByRole("button", { name: "Cancel" }), { key: "Escape" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete account" })).toHaveFocus());
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("deletes: busy and announced, then signs this device out and says it's deleted, and stays so once signed out", async () => {
    const group = await openConfirm();
    let finish: () => void = () => {};
    deleteAccount.mockReturnValueOnce(new Promise<void>((r) => (finish = r)));
    fireEvent.click(within(group).getByRole("button", { name: "Yes, delete my account" }));
    expect(within(group).getByRole("button", { name: "Deleting…" })).toHaveAttribute("aria-disabled", "true");
    expect(within(group).getByRole("button", { name: "Cancel" })).toHaveAttribute("aria-disabled", "true");
    expect(status()).toHaveTextContent("Deleting your account…");
    // Escape while it's under way does nothing.
    fireEvent.keyDown(within(group).getByRole("button", { name: "Cancel" }), { key: "Escape" });
    expect(screen.getByRole("group")).toBeInTheDocument();

    await act(async () => finish());
    const title = await screen.findByRole("heading", { level: 1, name: "Your account is deleted" });
    await waitFor(() => expect(title).toHaveFocus());
    expect(screen.getByText("We’ve deleted your Sheltüh account and signed you out.")).toBeInTheDocument();
    expect(screen.getByText("Tickets you’ve bought still work. Use the QR codes in your emails.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Sheltüh" })).toHaveAttribute("href", "/");
    expect(deleteAccount).toHaveBeenCalledTimes(1);
  });

  it("signs out the deleted account on this device only, and the explainer doesn't replace the deleted page", async () => {
    getAccountDeletion.mockResolvedValue(DELETE_MODE);
    deleteAccount.mockResolvedValue(undefined);
    const auth = fakeAuthValue(MIA);
    const { rerenderWith } = renderPage(auth);
    fireEvent.click(await screen.findByRole("button", { name: "Delete account" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete my account" }));
    await screen.findByRole("heading", { level: 1, name: "Your account is deleted" });
    expect(auth.signOutThisDevice).toHaveBeenCalledWith("u1");
    expect(auth.signOut).not.toHaveBeenCalled();
    rerenderWith(fakeAuthValue({ status: "signed-out", email: undefined, signedOutBy: "user" }));
    expect(screen.getByRole("heading", { level: 1, name: "Your account is deleted" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Delete your Sheltüh account" })).toBeNull();
  });

  it("403 recent_sign_in_required: back to Confirm it's you, saying why, with focus on its heading", async () => {
    const group = await openConfirm();
    deleteAccount.mockRejectedValueOnce(
      new ApiError(403, "To delete your account, sign in again on this device first.", undefined, { code: "recent_sign_in_required" }),
    );
    fireEvent.click(within(group).getByRole("button", { name: "Yes, delete my account" }));
    const heading = await screen.findByRole("heading", { name: "Confirm it’s you" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading).toHaveAccessibleDescription(
      "It’s been more than 10 minutes since you confirmed. Sign in again to continue.",
    );
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
  });

  it("409 host_account: loads again into host mode, says why, focus on the host heading", async () => {
    const group = await openConfirm();
    getAccountDeletion.mockResolvedValue(HOST_MODE);
    deleteAccount.mockRejectedValueOnce(new ApiError(409, "Hosts…", undefined, { code: "host_account" }));
    fireEvent.click(within(group).getByRole("button", { name: "Yes, delete my account" }));
    const heading = await screen.findByRole("heading", { name: "Your host page: Northside Noise" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByText("This account has a host page, so you can’t delete it yourself. Request deletion below.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Request deletion" })).toBeInTheDocument();
  });

  it("409 admin_account: loads again into admin mode, focus on its heading, no button", async () => {
    const group = await openConfirm();
    getAccountDeletion.mockResolvedValue(ADMIN_MODE);
    deleteAccount.mockRejectedValueOnce(new ApiError(409, "Admins…", undefined, { code: "admin_account" }));
    fireEvent.click(within(group).getByRole("button", { name: "Yes, delete my account" }));
    const heading = await screen.findByRole("heading", { name: "Admin account" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("401: signed out by the server, so sign in again", async () => {
    const group = await openConfirm();
    deleteAccount.mockRejectedValueOnce(new ApiError(401, "Sign in required."));
    fireEvent.click(within(group).getByRole("button", { name: "Yes, delete my account" }));
    const heading = await screen.findByRole("heading", { name: "Sign in again" });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it.each([
    [new ApiError(429, "Too many attempts.", undefined, { error: "Too many attempts." }), "Too many tries. Wait an hour, then try again."],
    [
      new ApiError(503, "Busy.", undefined, { code: "try_again" }),
      "Your account was busy with something else, so nothing was deleted. Try again in a few seconds.",
    ],
    [new ApiError(500, "boom"), "Couldn’t delete your account. Nothing was deleted. Try again."],
    [new ApiError(400, "Type DELETE to confirm.", { confirm: "Type DELETE to confirm." }, { code: "confirm_required" }), "Couldn’t delete your account. Nothing was deleted. Try again."],
    [
      new ApiError(0, "Couldn't reach the server."),
      "Couldn’t reach Sheltüh, so we can’t tell whether your account was deleted. Check your connection, then try again.",
    ],
  ])("a %s is said under the buttons, focus staying on Yes, delete my account; it clears on Cancel", async (err, message) => {
    const group = await openConfirm();
    deleteAccount.mockRejectedValueOnce(err);
    const yes = within(group).getByRole("button", { name: "Yes, delete my account" });
    yes.focus();
    fireEvent.click(yes);
    expect(await within(group).findByRole("alert")).toHaveTextContent(message);
    expect(yes).toHaveFocus();
    expect(yes).not.toHaveAttribute("aria-disabled");
    expect(yes).toHaveAccessibleDescription(`Signed in as mia@example.com. This can’t be undone. ${message}`);
    expect(screen.getByRole("heading", { level: 1, name: "Delete your account" })).toBeInTheDocument();
    fireEvent.click(within(group).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("/account/delete in host mode (State F)", () => {
  it("explains support closes it, without the organiser-application line, with the host's kept line", async () => {
    getAccountDeletion.mockResolvedValue({ ...HOST_MODE, upcoming: { bought: 1, received: 0 } });
    renderPage();
    const heading = await screen.findByRole("heading", { name: "Your host page: Northside Noise" });
    expect(heading.closest("section")).toHaveTextContent(
      "We’ll close Northside Noise and delete your account within 30 days of your request, and email mia@example.com when it’s done.",
    );
    expect(screen.getByText("Bought: 1 event")).toBeInTheDocument();
    const deleted = listItems("What we’ll delete");
    expect(deleted).toEqual(DELETED_WITH_ACCOUNT.filter((item) => item !== ORGANISER_APPLICATION_ITEM));
    expect(deleted).not.toContain(ORGANISER_APPLICATION_ITEM);
    expect(listItems("What’s kept, and for how long")).toEqual([...KEPT_AFTER_DELETION, HOST_KEPT_ITEM]);
    expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
    expect(screen.getByText("You can cancel the request until we start.")).toBeInTheDocument();
  });

  it("Request deletion, then Cancel request: each said, with focus moved", async () => {
    getAccountDeletion.mockResolvedValue(HOST_MODE);
    renderPage();
    requestAccountDeletion.mockResolvedValueOnce({ requestedAt: "2026-12-08T03:00:00.000Z" });
    fireEvent.click(await screen.findByRole("button", { name: "Request deletion" }));
    const requested = await screen.findByText("Deletion requested on 8 December 2026");
    expect(screen.getByText(/^We’ll finish by/)).toHaveTextContent(
      "We’ll finish by 7 January 2027. Until then your account and host page work as normal.",
    );
    await waitFor(() => expect(requested.closest("[tabindex='-1']")).toHaveFocus());
    expect(status()).toHaveTextContent("Request sent.");

    let finish: (value: AccountDeletionRequestState) => void = () => {};
    cancelAccountDeletion.mockReturnValueOnce(new Promise((r) => (finish = r)));
    fireEvent.click(screen.getByRole("button", { name: "Cancel request" }));
    expect(screen.getByRole("button", { name: "Cancelling…" })).toHaveAttribute("aria-disabled", "true");
    await act(async () => finish({ requestedAt: null }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Request deletion" })).toHaveFocus());
    expect(status()).toHaveTextContent("Request cancelled.");
  });

  it("already requested: shows when, and when we'll finish by", async () => {
    getAccountDeletion.mockResolvedValue({ ...HOST_MODE, host: { name: "Northside Noise", requestedAt: "2026-12-01T00:00:00.000Z" } });
    renderPage();
    expect(await screen.findByText("Deletion requested on 1 December 2026")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel request" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request deletion" })).toBeNull();
  });

  it("409 delete_instead: loads again into delete mode, saying it can be deleted now", async () => {
    getAccountDeletion.mockResolvedValueOnce(HOST_MODE);
    renderPage();
    getAccountDeletion.mockResolvedValueOnce(DELETE_MODE);
    requestAccountDeletion.mockRejectedValueOnce(new ApiError(409, "…", undefined, { code: "delete_instead" }));
    fireEvent.click(await screen.findByRole("button", { name: "Request deletion" }));
    expect(await screen.findByText("Your account no longer has a host page, so you can delete it yourself.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete account" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { name: "What’s deleted straight away" })).toHaveFocus());
  });

  it.each([
    [new ApiError(429, "Too many."), "Too many tries. Try again later."],
    [new ApiError(503, "Busy.", undefined, { code: "try_again" }), "Couldn’t send your request. Try again."],
    [new ApiError(0, "Offline."), "Couldn’t send your request. Try again."],
  ])("a failed request (%s) is said under the button", async (err, message) => {
    getAccountDeletion.mockResolvedValue(HOST_MODE);
    renderPage();
    requestAccountDeletion.mockRejectedValueOnce(err);
    const button = await screen.findByRole("button", { name: "Request deletion" });
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(button).toHaveAccessibleDescription(message);
  });

  it("a failed cancel is said under the button", async () => {
    getAccountDeletion.mockResolvedValue({ ...HOST_MODE, host: { name: "Northside Noise", requestedAt: "2026-12-01T00:00:00.000Z" } });
    renderPage();
    cancelAccountDeletion.mockRejectedValueOnce(new ApiError(500, "boom"));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t cancel your request. Try again.");
  });
});

describe("/account/delete in admin mode (State H)", () => {
  it("says admins can't delete here, how to ask, and still lists what would happen; no button", async () => {
    getAccountDeletion.mockResolvedValue(ADMIN_MODE);
    renderPage();
    const section = (await screen.findByRole("heading", { name: "Admin account" })).closest("section");
    if (!section) throw new Error("no section");
    expect(section).toHaveTextContent(
      "Admin accounts can’t be deleted here. Email support@sheltuh.com.au and we’ll remove your admin access, then delete the account.",
    );
    expect(within(section).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
    expect(listItems("What’s deleted straight away")).toEqual([...DELETED_WITH_ACCOUNT]);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});

describe("/account/delete when the signed-in account changes", () => {
  it("starts afresh for the new account (another tab signed in as someone else)", async () => {
    getAccountDeletion.mockResolvedValue(DELETE_MODE);
    const { rerenderWith } = renderPage();
    await screen.findByText("mia@example.com");
    rerenderWith(fakeAuthValue({ userId: "u2", email: "sam@example.com" }));
    expect(await screen.findByText("sam@example.com")).toBeInTheDocument();
    expect(screen.queryByText("mia@example.com")).toBeNull();
    await waitFor(() => expect(getAccountDeletion).toHaveBeenCalledTimes(2));
  });
});
