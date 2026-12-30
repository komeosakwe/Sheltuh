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
import { AccountMismatchError, SessionExpiredError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/**
 * /account/delete (components/account/AccountDeletion.tsx; docs/design/account-deletion.md §5.2): every state, A
 * to H, and what each DELETE /api/me answer leads to. The API is mocked at lib/api/me.ts; the rest is real
 * (InlineReauth signs in through the fake auth's signIn).
 */

type GetToken = () => Promise<string>;
// Each gets the page's token getter (and GET its abort signal), as the real ones do, so tests can call it.
const getAccountDeletion = vi.fn<(getToken: GetToken, signal?: AbortSignal) => Promise<AccountDeletionState>>();
const deleteAccount = vi.fn<(getToken: GetToken) => Promise<void>>();
const requestAccountDeletion = vi.fn<(getToken: GetToken) => Promise<AccountDeletionRequestState>>();
const cancelAccountDeletion = vi.fn<(getToken: GetToken) => Promise<AccountDeletionRequestState>>();
vi.mock("@/lib/api/me", () => ({
  getAccountDeletion: (getToken: GetToken, signal?: AbortSignal) => getAccountDeletion(getToken, signal),
  deleteAccount: (getToken: GetToken) => deleteAccount(getToken),
  requestAccountDeletion: (getToken: GetToken) => requestAccountDeletion(getToken),
  cancelAccountDeletion: (getToken: GetToken) => cancelAccountDeletion(getToken),
}));
// Supabase Auth's answer about a refused token's account (lib/auth/account-status.ts).
const accountStatusForToken = vi.fn<(token: string) => Promise<"gone" | "exists" | "unknown">>();
vi.mock("@/lib/auth/account-status", () => ({ accountStatusForToken: (token: string) => accountStatusForToken(token) }));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});
beforeEach(() => {
  for (const mock of [getAccountDeletion, deleteAccount, requestAccountDeletion, cancelAccountDeletion]) mock.mockReset();
  accountStatusForToken.mockReset();
  accountStatusForToken.mockResolvedValue("exists");
});

/** A call that gets its token first (as lib/api/me.ts does), then answers `outcome`. */
function sendsToken<T>(outcome: () => Promise<T>) {
  return async (getToken: GetToken) => {
    await getToken();
    return outcome();
  };
}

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
const SUPPORT_MODE: AccountDeletionState = { ...DELETE_MODE, mode: "support" };
const SUPPORT_LINE = "We need to close this account for you. Email support@sheltuh.com.au from the address on your account.";

function renderPage(auth: AuthContextValue = fakeAuthValue(MIA), selfServe = true) {
  const result = render(
    <FakeAuthProvider value={auth}>
      <AccountDeletion selfServe={selfServe} />
    </FakeAuthProvider>,
  );
  return {
    ...result,
    rerenderWith: (next: AuthContextValue) =>
      result.rerender(
        <FakeAuthProvider value={next}>
          <AccountDeletion selfServe={selfServe} />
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
      "If you have the Sheltüh app: sign in there, open Me, then the menu (⋯), Account and Delete account.",
      "On the web: sign in, then go to Settings and choose Delete your account. It brings you back here.",
      "You’ll sign in again to confirm it’s you, then confirm the deletion.",
    ]);
    expect(within(how).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Faccount%2Fdelete");
    expect(listItems("What’s deleted straight away")).toEqual([...DELETED_WITH_ACCOUNT]);
    expect(listItems("What’s kept, and for how long")).toEqual([...KEPT_AFTER_DELETION]);
    const other = screen.getByRole("heading", { name: "Other situations" }).closest("section");
    if (!other) throw new Error("no Other section");
    expect(other).toHaveTextContent("Sign in and request deletion here, and we’ll reply within 30 days. Some records of sales must be kept by law.");
    expect(other).toHaveTextContent("organisers will no longer see your name or email on their orders.");
    expect(within(other).getAllByRole("link", { name: "support@sheltuh.com.au" })[0]).toHaveAttribute(
      "href",
      "mailto:support@sheltuh.com.au",
    );
    expect(screen.getByRole("link", { name: "privacy policy" })).toHaveAttribute("href", "/privacy#account-deletion");
    expect(getAccountDeletion).not.toHaveBeenCalled();
  });

  it.each([
    ["signed out", { status: "signed-out", email: undefined }],
    ["in the demo", { configured: false, status: "signed-out", email: undefined }],
  ] as const)("deletion switched off, %s: support does it, with no Sign in, steps or promise to do it here", (_name, auth) => {
    renderPage(fakeAuthValue(auth), false);
    const how = screen.getByRole("heading", { name: "How to delete it" }).closest("section");
    if (!how) throw new Error("no How section");
    expect(how).toHaveTextContent("Email support@sheltuh.com.au from the address on your account. We’ll confirm it’s you, then delete it.");
    expect(within(how).getByRole("link")).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
    expect(within(how).queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(listItems("What’s deleted")).toEqual([...DELETED_WITH_ACCOUNT]);
    expect(listItems("What’s kept, and for how long")).toEqual([...KEPT_AFTER_DELETION]);
    const main = document.body.textContent ?? "";
    expect(main).toContain("Run a host page? Email us too. Ticket buyers and payouts come first, so we’ll reply within 30 days about closing it.");
    expect(main).not.toMatch(/deleted straight away|request deletion|the Sheltüh app|Can’t sign in/);
    expect(getAccountDeletion).not.toHaveBeenCalled();
  });

  it("demo: the explainer without Sign in, with the demo note, and no API calls", () => {
    renderPage(fakeAuthValue({ configured: false, status: "signed-out", email: undefined }));
    expect(screen.getByRole("note")).toHaveTextContent("Accounts aren’t available in this demo.");
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Other situations" }).closest("section")).toHaveTextContent(
      "Run a host page? You can’t delete it yourself, because ticket buyers and payouts come first. Sign in on the live site to request deletion, and we’ll reply within 30 days. Some records of sales must be kept by law.",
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
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Delete your account" })).toHaveFocus());
  });

  it("the server can't delete accounts yet (503 account_deletion_unavailable): Contact support, with no button", async () => {
    getAccountDeletion.mockRejectedValue(new ApiError(503, "Not here yet.", undefined, { code: "account_deletion_unavailable" }));
    renderPage();
    const heading = await screen.findByRole("heading", { name: "Contact support" });
    expect(heading.closest("section")).toHaveTextContent(
      "You can’t delete your account here yet. Email support@sheltuh.com.au from mia@example.com to have it deleted.",
    );
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a failed Try again is said again: a new alert, not the same one", async () => {
    getAccountDeletion.mockRejectedValue(new ApiError(500, "boom"));
    renderPage();
    const first = await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(getAccountDeletion).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).not.toHaveAttribute("aria-disabled"));
    const second = screen.getByRole("alert");
    expect(second).toHaveTextContent("Couldn’t load your account.");
    expect(second).not.toBe(first);
  });

  it("a 401 on loading asks to sign in again (locked to this account), then loads again", async () => {
    getAccountDeletion.mockRejectedValueOnce(new ApiError(401, "Sign in required."));
    const auth = fakeAuthValue(MIA);
    renderPage(auth);
    expect(await screen.findByRole("heading", { name: "Sign in again" })).toBeInTheDocument();
    expect(screen.getByText("You’ve been signed out.")).toBeInTheDocument();
    expect(screen.getByText("Sign in again to delete your account.")).toBeInTheDocument();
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
    const action = await screen.findByRole("heading", { name: "Ready to delete", level: 2 });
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
    expect(screen.getByText(/^Only want to leave Who’s Going\?/)).toHaveTextContent(
      "Only want to leave Who’s Going? Delete your profile instead. Removes your Who’s Going profile and conversations. Your account, tickets and saves stay.",
    );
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

  it("409 host_account: loads again into host mode, focus on the notice that says why", async () => {
    const group = await openConfirm();
    getAccountDeletion.mockResolvedValue(HOST_MODE);
    deleteAccount.mockRejectedValueOnce(new ApiError(409, "Hosts…", undefined, { code: "host_account" }));
    fireEvent.click(within(group).getByRole("button", { name: "Yes, delete my account" }));
    await screen.findByRole("heading", { name: "Your host page: Northside Noise" });
    const notice = screen.getByText("This account has a host page, so you can’t delete it yourself. Request deletion below.");
    await waitFor(() => expect(notice.closest("[tabindex='-1']")).toHaveFocus());
    expect(screen.getByRole("button", { name: "Request deletion" })).toBeInTheDocument();
  });

  it("409 host_account for an account that isn't a host's: says support deletes it, with their address", async () => {
    const group = await openConfirm();
    deleteAccount.mockRejectedValueOnce(new ApiError(409, "Hosts…", undefined, { code: "host_account" }));
    fireEvent.click(within(group).getByRole("button", { name: "Yes, delete my account" }));
    const notice = await screen.findByText(/^Our support team needs to delete this account for you\. Email/);
    await waitFor(() => expect(notice.closest("[tabindex='-1']")).toHaveFocus());
    expect(within(notice).getByRole("link")).toHaveAttribute("href", expect.stringMatching(/^mailto:/));
  });

  it("409 needs_support: loads again into support mode, focus on its heading, the one neutral line and no button", async () => {
    const group = await openConfirm();
    getAccountDeletion.mockResolvedValue(SUPPORT_MODE);
    deleteAccount.mockRejectedValueOnce(new ApiError(409, SUPPORT_LINE, undefined, { code: "needs_support" }));
    fireEvent.click(within(group).getByRole("button", { name: "Yes, delete my account" }));
    const heading = await screen.findByRole("heading", { name: "Contact support" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading.closest("section")).toHaveTextContent(SUPPORT_LINE);
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();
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
    [
      new ApiError(500, "boom"),
      "Something went wrong, so we can’t tell whether your account was deleted. Reload this page to check, or email support@sheltuh.com.au.",
    ],
    [
      new ApiError(503, "Not here yet.", undefined, { code: "account_deletion_unavailable" }),
      "You can’t delete your account here yet, so nothing was deleted. To have it deleted, email support@sheltuh.com.au.",
    ],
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
  it("explains support replies about closing it, promising no deletion date, without the organiser-application line, with the host's kept line", async () => {
    getAccountDeletion.mockResolvedValue({ ...HOST_MODE, upcoming: { bought: 1, received: 0 } });
    renderPage();
    const heading = await screen.findByRole("heading", { name: "Your host page: Northside Noise" });
    expect(heading.closest("section")).toHaveTextContent(
      "We’ll reply to mia@example.com within 30 days of your request about closing Northside Noise and your account. Some records of sales must be kept by law.",
    );
    expect(document.body).not.toHaveTextContent(/delete your account within|we’ll finish by/i);
    expect(screen.getByText("Bought: 1 event")).toBeInTheDocument();
    const deleted = listItems("What goes when your account is closed");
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
    expect(screen.getByText(/^We’ll reply by/)).toHaveTextContent(
      "We’ll reply by 7 January 2027. Until then your account and host page work as normal.",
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

  it("already requested: shows when, and when we'll reply by", async () => {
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
    const notice = screen.getByText("Your account no longer has a host page, so you can delete it yourself.");
    await waitFor(() => expect(notice.closest("[tabindex='-1']")).toHaveFocus());
  });

  it.each([
    [new ApiError(429, "Too many."), "Too many tries. Try again tomorrow."],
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
describe("/account/delete in support mode", () => {
  it("says our support team closes it, in one neutral line with their address, and never why; no button", async () => {
    getAccountDeletion.mockResolvedValue(SUPPORT_MODE);
    const { container } = renderPage();
    const section = (await screen.findByRole("heading", { name: "Contact support" })).closest("section");
    if (!section) throw new Error("no section");
    expect(section.querySelector("p")?.textContent).toBe(SUPPORT_LINE);
    expect(within(section).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(deleteAccount).not.toHaveBeenCalled();
    // Nothing on the page hints at a reason.
    expect(container.textContent).not.toMatch(/suspen|blocked|declin|admin/i);
    expect(section.textContent).not.toMatch(/report|because|host/i);
  });
});

const SAM = { userId: "u2", email: "sam@example.com" };

describe("/account/delete stays the account it was opened for", () => {
  it("another account signing in (another tab) doesn't take the page over: it says so, and nothing is sent with its token", async () => {
    getAccountDeletion.mockResolvedValue(DELETE_MODE);
    const { rerenderWith } = renderPage(fakeAuthValue(MIA));
    await screen.findByRole("button", { name: "Delete account" });
    const pagesGetToken = getAccountDeletion.mock.calls[0][0];

    const sam = fakeAuthValue(SAM);
    rerenderWith(sam);
    const heading = screen.getByRole("heading", { name: "Signed in as a different account" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(status()).toHaveTextContent("You’re now signed in as sam@example.com.");
    expect(heading.closest("section")).toHaveTextContent(
      "You’re now signed in as sam@example.com, not mia@example.com. Nothing will be deleted for either account until you choose.",
    );
    // Never straight to Delete account for the newcomer, and the page's token getter is still Mia's only.
    expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
    await expect(pagesGetToken()).rejects.toThrow(AccountMismatchError);
    expect(sam.getAccessToken).not.toHaveBeenCalled();
    // The sign-in to get back is locked to Mia, and says it's the wrong account.
    expect(screen.getByRole("textbox", { name: "Email" })).toHaveValue("mia@example.com");
    expect(
      screen.getByText("You’re signed in as a different account. Sign in as mia@example.com to delete this account."),
    ).toBeInTheDocument();
    expect(getAccountDeletion).toHaveBeenCalledTimes(1);
  });

  it("the wrong Google account in “Sign in in a new tab” (from Confirm it's you) never reaches Delete account", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_PROVIDERS", "google");
    getAccountDeletion.mockResolvedValue({ ...DELETE_MODE, recentSignIn: false });
    const { rerenderWith } = renderPage(fakeAuthValue({ ...MIA, lastSignInAt: "2026-12-01T00:00:00Z" }));
    const confirm = await screen.findByRole("heading", { name: "Confirm it’s you" });
    fireEvent.click(within(confirm.closest("section") as HTMLElement).getByRole("link", { name: "Sign in in a new tab" }));
    // The other tab signed in as Sam (fresh, so the server would call that session recent).
    getAccountDeletion.mockResolvedValue(DELETE_MODE);
    rerenderWith(fakeAuthValue({ ...SAM, lastSignInAt: "2026-12-09T00:00:00Z" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Signed in as a different account" })).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
    expect(screen.queryByText(/Signed in as sam@example.com$/)).toBeNull();
    expect(getAccountDeletion).toHaveBeenCalledTimes(1);
  });

  it("Continue as this account starts the page again for the newcomer, focus on the title", async () => {
    getAccountDeletion.mockResolvedValue(DELETE_MODE);
    const { rerenderWith } = renderPage(fakeAuthValue(MIA));
    await screen.findByRole("button", { name: "Delete account" });
    rerenderWith(fakeAuthValue(SAM));
    fireEvent.click(screen.getByRole("button", { name: "Continue as this account" }));
    await waitFor(() => expect(getAccountDeletion).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/^Signed in as/)).toHaveTextContent("Signed in as sam@example.com");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Delete your account" })).toHaveFocus());
    // Its token getter is Sam's.
    await expect(getAccountDeletion.mock.calls[1][0]()).resolves.toBe("fake-access-token");
  });

  it("the person's own sign-out lets the account go: the public explainer", async () => {
    getAccountDeletion.mockResolvedValue(DELETE_MODE);
    const { rerenderWith } = renderPage(fakeAuthValue(MIA));
    await screen.findByRole("button", { name: "Delete account" });
    rerenderWith(fakeAuthValue({ status: "signed-out", email: undefined, userId: undefined, signedOutBy: "user" }));
    expect(screen.getByRole("heading", { level: 1, name: "Delete your Sheltüh account" })).toBeInTheDocument();
  });

  it("signed out here otherwise (the session ended): asks Supabase Auth about the last token, then sign in again as the same account", async () => {
    getAccountDeletion.mockImplementation(sendsToken(async () => DELETE_MODE));
    const { rerenderWith } = renderPage(fakeAuthValue(MIA));
    await screen.findByRole("button", { name: "Delete account" });
    rerenderWith(fakeAuthValue({ status: "signed-out", email: undefined, userId: undefined, signedOutBy: "session" }));
    expect(await screen.findByRole("heading", { name: "Sign in again" })).toBeInTheDocument();
    expect(accountStatusForToken).toHaveBeenCalledWith("fake-access-token");
    expect(screen.getByRole("textbox", { name: "Email" })).toHaveValue("mia@example.com");
  });

  it("…and if Supabase Auth says the account is gone, it was deleted: never “sign in again to delete”", async () => {
    getAccountDeletion.mockImplementation(sendsToken(async () => DELETE_MODE));
    accountStatusForToken.mockResolvedValue("gone");
    const { rerenderWith } = renderPage(fakeAuthValue(MIA));
    await screen.findByRole("button", { name: "Delete account" });
    const signedOut = fakeAuthValue({ status: "signed-out", email: undefined, userId: undefined, signedOutBy: "session" });
    rerenderWith(signedOut);
    expect(await screen.findByRole("heading", { level: 1, name: "Your account is deleted" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sign in again" })).toBeNull();
    expect(signedOut.signOutThisDevice).toHaveBeenCalledWith("u1");
  });

  it("deleted, with another account signed in here meanwhile: says which account went, not “signed you out”", async () => {
    getAccountDeletion.mockResolvedValue(DELETE_MODE);
    deleteAccount.mockResolvedValue(undefined);
    const { rerenderWith } = renderPage(fakeAuthValue(MIA));
    fireEvent.click(await screen.findByRole("button", { name: "Delete account" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete my account" }));
    await screen.findByRole("heading", { level: 1, name: "Your account is deleted" });
    rerenderWith(fakeAuthValue(SAM));
    expect(screen.getByRole("heading", { level: 1, name: "That account is deleted" })).toBeInTheDocument();
    expect(
      screen.getByText(/^We’ve deleted the Sheltüh account/),
    ).toHaveTextContent(
      "We’ve deleted the Sheltüh account mia@example.com. You’re still signed in here as sam@example.com, which hasn’t changed.",
    );
    expect(screen.queryByText("We’ve deleted your Sheltüh account and signed you out.")).toBeNull();
  });
});

describe("/account/delete: a 401 may mean the account is already gone", () => {
  it("DELETE 401, and Supabase Auth says the token's account is gone: deleted, signed out here", async () => {
    const auth = fakeAuthValue(MIA);
    getAccountDeletion.mockResolvedValue(DELETE_MODE);
    renderPage(auth);
    fireEvent.click(await screen.findByRole("button", { name: "Delete account" }));
    deleteAccount.mockImplementationOnce(sendsToken(() => Promise.reject(new ApiError(401, "Sign in required."))));
    accountStatusForToken.mockResolvedValue("gone");
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete my account" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Your account is deleted" })).toBeInTheDocument();
    expect(accountStatusForToken).toHaveBeenCalledWith("fake-access-token");
    expect(auth.signOutThisDevice).toHaveBeenCalledWith("u1");
  });

  it("DELETE 401, the account exists: sign in again", async () => {
    const group = await openConfirm();
    deleteAccount.mockImplementationOnce(sendsToken(() => Promise.reject(new ApiError(401, "Sign in required."))));
    fireEvent.click(within(group).getByRole("button", { name: "Yes, delete my account" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Sign in again" })).toHaveFocus());
    expect(accountStatusForToken).toHaveBeenCalledWith("fake-access-token");
  });

  it("DELETE 401, and Supabase Auth can't be reached: can't tell, with the support email; focus stays", async () => {
    const group = await openConfirm();
    deleteAccount.mockImplementationOnce(sendsToken(() => Promise.reject(new ApiError(401, "Sign in required."))));
    accountStatusForToken.mockResolvedValue("unknown");
    const yes = within(group).getByRole("button", { name: "Yes, delete my account" });
    yes.focus();
    fireEvent.click(yes);
    const alert = await within(group).findByRole("alert");
    expect(alert).toHaveTextContent(
      "Couldn’t reach Sheltüh, so we can’t tell whether your account was deleted. Check your connection, then reload this page, or email support@sheltuh.com.au.",
    );
    expect(within(alert).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
    expect(yes).toHaveFocus();
    expect(screen.queryByRole("heading", { name: "Sign in again" })).toBeNull();
  });

  it.each([
    ["a 500", new ApiError(500, "boom")],
    ["a gateway timeout", new ApiError(504, "timeout")],
    ["no answer", new ApiError(0, "The server took too long to respond.")],
    ["an answer that can't be read", new TypeError("bad json")],
  ])("DELETE answered with %s: deleted if Supabase Auth says the account is gone, else never \"Nothing was deleted\"", async (_what, err) => {
    const group = await openConfirm();
    deleteAccount.mockImplementation(sendsToken(() => Promise.reject(err)));
    const yes = within(group).getByRole("button", { name: "Yes, delete my account" });
    for (const status of ["exists", "unknown"] as const) {
      accountStatusForToken.mockResolvedValueOnce(status);
      fireEvent.click(yes);
      await waitFor(() => expect(within(group).getByRole("alert")).toHaveTextContent(/we can’t tell whether your account was deleted/));
      expect(document.body).not.toHaveTextContent(/nothing was deleted/i);
    }
    accountStatusForToken.mockResolvedValueOnce("gone");
    fireEvent.click(yes);
    expect(await screen.findByRole("heading", { level: 1, name: "Your account is deleted" })).toBeInTheDocument();
  });

  it("GET 401: gone is deleted; unknown is the load error; exists is sign in again", async () => {
    getAccountDeletion.mockImplementation(sendsToken(() => Promise.reject(new ApiError(401, "Sign in required."))));
    accountStatusForToken.mockResolvedValueOnce("gone");
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Your account is deleted" })).toBeInTheDocument();
    cleanup();

    accountStatusForToken.mockResolvedValueOnce("unknown");
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load your account.");
    cleanup();

    accountStatusForToken.mockResolvedValueOnce("exists");
    renderPage();
    expect(await screen.findByRole("heading", { name: "Sign in again" })).toBeInTheDocument();
  });

  it("no session to send (SessionExpiredError) on GET or DELETE: sign in again, nothing asked of Supabase Auth", async () => {
    getAccountDeletion.mockImplementation(sendsToken(async () => DELETE_MODE));
    const auth = fakeAuthValue({ ...MIA, getAccessTokenFor: vi.fn().mockRejectedValue(new SessionExpiredError()) });
    renderPage(auth);
    expect(await screen.findByRole("heading", { name: "Sign in again" })).toBeInTheDocument();
    cleanup();

    getAccountDeletion.mockResolvedValue(DELETE_MODE);
    renderPage(auth);
    fireEvent.click(await screen.findByRole("button", { name: "Delete account" }));
    deleteAccount.mockImplementationOnce(sendsToken(async () => undefined));
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete my account" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Sign in again" })).toHaveFocus());
    expect(accountStatusForToken).not.toHaveBeenCalled();
  });
});

describe("/account/delete: confirming it's you again", () => {
  it("after a 403, signing in again leads back to Delete account, without the 10-minute line", async () => {
    const group = await openConfirm();
    deleteAccount.mockRejectedValueOnce(new ApiError(403, "…", undefined, { code: "recent_sign_in_required" }));
    fireEvent.click(within(group).getByRole("button", { name: "Yes, delete my account" }));
    await screen.findByRole("heading", { name: "Confirm it’s you" });
    getAccountDeletion.mockResolvedValue(DELETE_MODE);
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter2" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete account" })).toHaveFocus());
    expect(screen.queryByText(/It’s been more than 10 minutes/)).toBeNull();
  });

  it("signed in again but still not recent: Confirm it's you stays, with a fresh form and focus on its heading", async () => {
    getAccountDeletion.mockResolvedValue({ ...DELETE_MODE, recentSignIn: false });
    renderPage();
    await screen.findByRole("heading", { name: "Confirm it’s you" });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter2" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(getAccountDeletion).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Confirm it’s you" })).toHaveFocus());
    expect(screen.getByLabelText("Password")).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
  });

  it("an account with Google only: told to use Google, the new-tab sign-in first, no Forgot your password", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_PROVIDERS", "google,apple");
    getAccountDeletion.mockResolvedValue({ ...DELETE_MODE, recentSignIn: false });
    renderPage(fakeAuthValue({ ...MIA, providers: ["google"] }));
    const section = (await screen.findByRole("heading", { name: "Confirm it’s you" })).closest("section") as HTMLElement;
    expect(section).toHaveTextContent("Sign in again with Google to delete your account. You’ll then have 10 minutes.");
    expect(within(section).queryByRole("link", { name: "Forgot your password?" })).toBeNull();
    const newTab = within(section).getByRole("link", { name: "Sign in in a new tab" });
    const email = within(section).getByRole("textbox", { name: "Email" });
    expect(newTab.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("an account with a password keeps the password first and Forgot your password", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_PROVIDERS", "google");
    getAccountDeletion.mockResolvedValue({ ...DELETE_MODE, recentSignIn: false });
    renderPage(fakeAuthValue({ ...MIA, providers: ["email", "google"] }));
    const section = (await screen.findByRole("heading", { name: "Confirm it’s you" })).closest("section") as HTMLElement;
    expect(section).toHaveTextContent("Sign in again to delete your account. You’ll then have 10 minutes.");
    expect(within(section).getByRole("link", { name: "Forgot your password?" })).toBeInTheDocument();
    const newTab = within(section).getByRole("link", { name: "Sign in in a new tab" });
    const email = within(section).getByRole("textbox", { name: "Email" });
    expect(email.compareDocumentPosition(newTab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("/account/delete: more guards", () => {
  it("host request 401: sign in again", async () => {
    getAccountDeletion.mockResolvedValue(HOST_MODE);
    renderPage();
    requestAccountDeletion.mockRejectedValueOnce(new ApiError(401, "Sign in required."));
    fireEvent.click(await screen.findByRole("button", { name: "Request deletion" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Sign in again" })).toHaveFocus());
  });

  it("host mode's action has its own Request deletion section", async () => {
    getAccountDeletion.mockResolvedValue(HOST_MODE);
    renderPage();
    const button = await screen.findByRole("button", { name: "Request deletion" });
    expect(button.closest("section")).toBe(screen.getByRole("region", { name: "Request deletion" }));
  });

  it("aborts the load when the page goes, and when it starts again for another account", async () => {
    getAccountDeletion.mockReturnValue(new Promise(() => {}));
    const { unmount } = renderPage();
    await waitFor(() => expect(getAccountDeletion).toHaveBeenCalledTimes(1));
    const first = getAccountDeletion.mock.calls[0][1];
    expect(first?.aborted).toBe(false);
    unmount();
    expect(first?.aborted).toBe(true);

    getAccountDeletion.mockReset();
    getAccountDeletion.mockReturnValue(new Promise(() => {}));
    const { rerenderWith } = renderPage(fakeAuthValue(MIA));
    await waitFor(() => expect(getAccountDeletion).toHaveBeenCalledTimes(1));
    const mias = getAccountDeletion.mock.calls[0][1];
    rerenderWith(fakeAuthValue(SAM));
    fireEvent.click(screen.getByRole("button", { name: "Continue as this account" }));
    await waitFor(() => expect(getAccountDeletion).toHaveBeenCalledTimes(2));
    expect(mias?.aborted).toBe(true);
    expect(getAccountDeletion.mock.calls[1][1]?.aborted).toBe(false);
  });
});

describe("/account/delete in delete mode with a request still open (support closed the host page)", () => {
  const OPEN: AccountDeletionState = { ...DELETE_MODE, requestedAt: "2026-12-01T00:00:00.000Z" };

  it("shows the request and its Cancel beside Delete account; no Request deletion", async () => {
    getAccountDeletion.mockResolvedValue(OPEN);
    renderPage();
    const section = (await screen.findByRole("heading", { name: "Your deletion request" })).closest("section") as HTMLElement;
    expect(section).toHaveTextContent("Deletion requested on 1 December 2026");
    expect(section).toHaveTextContent("We’ll reply by 31 December 2026. Until then your account works as normal.");
    expect(section).toHaveTextContent("Your host page is already closed, so you can also delete your account yourself");
    expect(within(section).getByRole("button", { name: "Cancel request" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete account" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request deletion" })).toBeNull();
    // It comes before the delete step.
    expect(section.compareDocumentPosition(screen.getByRole("button", { name: "Delete account" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("Cancel request: the section goes, said, and focus moves to the delete step", async () => {
    getAccountDeletion.mockResolvedValue(OPEN);
    renderPage();
    cancelAccountDeletion.mockResolvedValueOnce({ requestedAt: null });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel request" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Ready to delete" })).toHaveFocus());
    expect(screen.queryByRole("heading", { name: "Your deletion request" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Request deletion" })).toBeNull();
    expect(status()).toHaveTextContent("Request cancelled.");
    expect(cancelAccountDeletion).toHaveBeenCalledTimes(1);
  });

  it("a failed cancel is said under it; a 401 asks to sign in again", async () => {
    getAccountDeletion.mockResolvedValue(OPEN);
    renderPage();
    cancelAccountDeletion.mockRejectedValueOnce(new ApiError(503, "Busy.", undefined, { code: "try_again" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t cancel your request. Try again.");
    cancelAccountDeletion.mockRejectedValueOnce(new ApiError(401, "Sign in required."));
    fireEvent.click(screen.getByRole("button", { name: "Cancel request" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Sign in again" })).toHaveFocus());
  });

  it("none open (null, or a server from before the field): no request section", async () => {
    for (const state of [{ ...DELETE_MODE, requestedAt: null }, DELETE_MODE]) {
      getAccountDeletion.mockResolvedValue(state);
      renderPage();
      await screen.findByRole("button", { name: "Delete account" });
      expect(screen.queryByRole("heading", { name: "Your deletion request" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Cancel request" })).toBeNull();
      cleanup();
    }
  });

  it("host mode keeps the top-level requestedAt in step when a request is sent", async () => {
    getAccountDeletion.mockResolvedValue({ ...HOST_MODE, requestedAt: null });
    renderPage();
    requestAccountDeletion.mockResolvedValueOnce({ requestedAt: "2026-12-08T03:00:00.000Z" });
    fireEvent.click(await screen.findByRole("button", { name: "Request deletion" }));
    expect(await screen.findByText("Deletion requested on 8 December 2026")).toBeInTheDocument();
    expect(screen.getByText(/Until then your account and host page work as normal\./)).toBeInTheDocument();
  });
});
