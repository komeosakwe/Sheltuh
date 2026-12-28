// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AccountContent from "@/components/account/AccountContent";
import { ApiError } from "@/lib/api/client";
import type { ProfileRecord } from "@/lib/api/types";
import { resetAccountStores } from "@/lib/auth/account-store";
import { SiteMain } from "@/components/SiteFrame";
import { SessionAlreadyEndedError, SignOutEverywhereError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { dismissSignOutNotice } from "@/lib/auth/sign-out-notice";
import { useProfile } from "@/lib/auth/useProfile";
import { useEffect, useState } from "react";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const getMyProfile = vi.fn();
const deleteMyProfile = vi.fn();
vi.mock("@/lib/api/profiles", () => ({
  getMyProfile: (...args: unknown[]) => getMyProfile(...args),
  deleteMyProfile: (...args: unknown[]) => deleteMyProfile(...args),
}));
const getMyOrganiser = vi.fn();
vi.mock("@/lib/api/organisers", () => ({
  getMyOrganiser: (...args: unknown[]) => getMyOrganiser(...args),
}));

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/account",
}));

afterEach(() => {
  cleanup();
  dismissSignOutNotice();
});
beforeEach(() => {
  push.mockReset();
  getMyProfile.mockReset();
  deleteMyProfile.mockReset();
  getMyOrganiser.mockReset();
  // Not an organiser unless a test says so.
  getMyOrganiser.mockRejectedValue(new ApiError(404, "No organiser application."));
});

const PROFILE: ProfileRecord = {
  displayName: "Mia T.",
  suspended: false,
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
};

/** Opens "Delete your profile" (a disclosure, closed at first). */
async function openDelete() {
  const disclosure = await screen.findByRole("button", { name: "Delete your profile" });
  expect(disclosure).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("button", { name: "Delete profile" })).toBeNull();
  fireEvent.click(disclosure);
  expect(disclosure).toHaveAttribute("aria-expanded", "true");
  return screen.getByRole("button", { name: "Delete profile" });
}

function renderAccount(auth: AuthContextValue = fakeAuthValue({ email: "mia@example.com" })) {
  return render(
    <FakeAuthProvider value={auth}>
      <AccountContent />
    </FakeAuthProvider>,
  );
}

describe("AccountContent", () => {
  it("demo: explains accounts aren't available, with the way to the sample profile and no API calls", () => {
    renderAccount(fakeAuthValue({ configured: false, status: "signed-out" }));
    expect(screen.getByRole("note")).toHaveTextContent("Accounts aren’t available in this demo.");
    expect(screen.getByRole("link", { name: "Your profile" })).toHaveAttribute("href", "/profile");
    expect(screen.queryByLabelText("Display name")).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete your profile" })).toBeNull();
    expect(getMyProfile).not.toHaveBeenCalled();
  });

  it("signed out: offers sign in, returning here", () => {
    renderAccount(fakeAuthValue({ status: "signed-out", email: undefined }));
    expect(screen.getByText("Sign in to manage your account")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Faccount");
    expect(getMyProfile).not.toHaveBeenCalled();
  });

  it("no profile yet: the same row (it's set up on /profile), and nothing to delete", async () => {
    getMyProfile.mockRejectedValue(new ApiError(404, "You haven't set up a profile yet."));
    renderAccount();
    expect(screen.getByText("mia@example.com")).toBeInTheDocument();
    await waitFor(() => expect(getMyProfile).toHaveBeenCalled());
    await screen.findByRole("link", { name: "Organise events" });
    expect(screen.getByRole("link", { name: "Your profile" })).toHaveAttribute("href", "/profile");
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete your profile" })).toBeNull();
    // Deleting the whole account is still offered, without a profile.
    expect(
      within(screen.getByRole("region", { name: "Delete account" })).getByRole("link", { name: "Delete your account" }),
    ).toHaveAttribute("href", "/account/delete");
  });

  it("shows a load error with Try again", async () => {
    getMyProfile.mockRejectedValueOnce(new ApiError(500, "boom")).mockResolvedValueOnce(PROFILE);
    renderAccount();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load your profile.");
    // In Privacy, where Delete your profile would be; the row to the profile doesn't need it.
    expect(screen.getByRole("region", { name: "Privacy" })).toContainElement(screen.getByRole("alert"));
    expect(screen.getByRole("link", { name: "Your profile" })).toHaveAttribute("href", "/profile");
    expect(screen.queryByRole("button", { name: "Delete your profile" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Delete your profile" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Delete your profile says it isn't deleting the account, and links to where that's done", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount();
    await openDelete();
    const privacy = screen.getByRole("region", { name: "Privacy" });
    expect(privacy).toHaveTextContent("Your tickets and account stay.");
    expect(privacy).toHaveTextContent("To delete your whole account instead, go to Delete your account.");
    expect(within(privacy).getByRole("link", { name: "Delete your account" })).toHaveAttribute("href", "/account/delete");
  });

  it("deletes the profile after an inline confirm, with focus handled throughout", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount();
    const del = await openDelete();
    expect(screen.getByText(/Removes your display name, bio, Instagram and photo/)).toBeVisible();

    fireEvent.click(del);
    expect(screen.getByRole("group", { name: "Delete your Who’s Going profile?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Delete profile" })).toHaveFocus();

    deleteMyProfile.mockRejectedValueOnce(new ApiError(500, "boom"));
    fireEvent.click(screen.getByRole("button", { name: "Delete profile" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't delete your profile. Try again.");
    expect(screen.getByRole("button", { name: "Yes, delete" })).toBeEnabled();

    deleteMyProfile.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    const done = await screen.findByText(
      "Profile deleted.",
    );
    await waitFor(() => expect(done.closest("[tabindex='-1']")).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Delete your profile" })).toBeNull();
    expect(deleteMyProfile).toHaveBeenCalledTimes(2);
  });

  it("signs out from here (the nav no longer has Sign out) and links an organiser to Your events", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    getMyOrganiser.mockResolvedValue({ organiserId: "o1", displayName: "Northside Noise", status: "approved" });
    const auth = fakeAuthValue({ email: "mia@example.com" });
    renderAccount(auth);
    const links = await screen.findByRole("navigation", { name: "Events" });
    expect(await within(links).findByRole("link", { name: "Your events" })).toHaveAttribute("href", "/dashboard");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    // No scope: the default, global sign-out (every device), which is also what marks it as the
    // person's own, so no tab keeps a form on screen for it.
    expect(auth.signOut).toHaveBeenCalledWith();
    // Home once every session has ended.
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
    expect(screen.queryByRole("alert")).toBeNull();
    await screen.findByRole("button", { name: "Delete your profile" });
  });

  it("when signing out everywhere fails, says so and stays signed in, and Sign out tries again", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    let fail: (err: Error) => void = () => {};
    const signOut = vi
      .fn<AuthContextValue["signOut"]>()
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)))
      .mockResolvedValueOnce(undefined);
    renderAccount(fakeAuthValue({ email: "mia@example.com", signOut }));
    await screen.findByRole("button", { name: "Delete your profile" });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    // Under way: it says so, and another press does nothing.
    const busy = screen.getByRole("button", { name: "Signing out…" });
    expect(busy).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(busy);
    expect(signOut).toHaveBeenCalledTimes(1);
    await act(async () => fail(new SignOutEverywhereError(new Error("Failed to fetch"))));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t sign out everywhere. You’re still signed in on this device. Try again in a moment.",
    );
    expect(push).not.toHaveBeenCalled();
    // Still the signed-in page, with Sign out to try again, and the way to sign this browser out at least.
    expect(screen.getByText("mia@example.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out of this device only" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
    expect(signOut).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("after a failure, Sign out of this device only signs this browser out (the person's own) and goes home", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    const auth = fakeAuthValue({
      email: "mia@example.com",
      signOut: vi.fn<AuthContextValue["signOut"]>().mockRejectedValue(new SignOutEverywhereError(new Error("Failed to fetch"))),
    });
    renderAccount(auth);
    await screen.findByRole("button", { name: "Delete your profile" });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out of this device only" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
    expect(auth.signOutThisDevice).toHaveBeenCalledTimes(1);
  });

  it("the failure is the account's that pressed Sign out: its device-only sign-out is for it, and it goes when another account signs in here", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    const signOut = vi.fn<AuthContextValue["signOut"]>().mockRejectedValue(new SignOutEverywhereError(new Error("Failed to fetch")));
    const a = fakeAuthValue({ userId: "user-a", email: "mia@example.com", signOut });
    const { rerender } = render(
      <FakeAuthProvider value={a}>
        <AccountContent />
      </FakeAuthProvider>,
    );
    await screen.findByRole("button", { name: "Delete your profile" });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out of this device only" }));
    await waitFor(() => expect(a.signOutThisDevice).toHaveBeenCalledExactlyOnceWith("user-a"));

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    // Another tab signs in as B: A's failure (and its Sign out of this device only) goes.
    rerender(
      <FakeAuthProvider value={{ ...a, userId: "user-b", email: "b@example.com" }}>
        <AccountContent />
      </FakeAuthProvider>,
    );
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.queryByRole("button", { name: "Sign out of this device only" })).toBeNull();
  });

  it("anything unexpected going wrong: a plain failure message, still signed in", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount(fakeAuthValue({ email: "mia@example.com", signOut: vi.fn<AuthContextValue["signOut"]>().mockRejectedValue(new Error("boom")) }));
    await screen.findByRole("button", { name: "Delete your profile" });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t sign out. Try again.");
    expect(push).not.toHaveBeenCalled();
  });

  it("this browser was already signed out (SessionAlreadyEndedError): signed out, and the page's notice, in the flow at the top of main, says the rest weren't", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    function Harness() {
      const [signedOut, setSignedOut] = useState(false);
      const value = fakeAuthValue({
        email: signedOut ? undefined : "mia@example.com",
        status: signedOut ? "signed-out" : "signed-in",
        signOut: async () => {
          setSignedOut(true);
          throw new SessionAlreadyEndedError();
        },
      });
      // As the root layout has it: the notice is SiteMain's, above the page.
      return (
        <FakeAuthProvider value={value}>
          <SiteMain>
            <h1>Settings</h1>
            <AccountContent />
          </SiteMain>
        </FakeAuthProvider>
      );
    }
    render(<Harness />);
    await screen.findByRole("button", { name: "Delete your profile" });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    const notice = await screen.findByRole("region", { name: "Sign out" });
    // In the page's flow: inside main, before the page's own heading (never fixed over it).
    const main = screen.getByRole("main");
    expect(main).toContainElement(notice);
    expect(notice.compareDocumentPosition(screen.getByRole("heading", { name: "Settings" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.className).not.toMatch(/\bfixed\b/);
    // The alert is the words alone (not the buttons' names), and they take focus.
    const message = within(notice).getByRole("alert");
    expect(message.tagName).toBe("P");
    expect(message).toHaveTextContent(
      /^You were already signed out on this device, so we couldn’t sign out your other devices\. Sign in again, then sign out to end them\.$/,
    );
    await waitFor(() => expect(message).toHaveFocus());
    expect(within(notice).getAllByRole("alert")).toHaveLength(1);
    // Sign in, back to this page.
    expect(within(notice).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Faccount");
    expect(screen.getByText("Sign in to manage your account")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();

    // Escape puts it away; the Sign out button that opened it is gone (signed out), so focus goes to the page's heading.
    fireEvent.keyDown(message, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Sign out" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Settings" })).toHaveFocus();
  });

  describe("the page's 'already signed out' notice and signing in again", () => {
    const control: { signInAgain?: () => void } = {};

    /** Settings under the root layout's main; Sign out rejects with SessionAlreadyEndedError, signed out here or not. */
    function Harness({ signedOutHere }: { signedOutHere: boolean }) {
      const [status, setStatus] = useState<"signed-in" | "signed-out">("signed-in");
      useEffect(() => {
        control.signInAgain = () => setStatus("signed-in");
      });
      const value = fakeAuthValue({
        email: status === "signed-in" ? "mia@example.com" : undefined,
        status,
        signOut: async () => {
          if (signedOutHere) setStatus("signed-out");
          throw new SessionAlreadyEndedError();
        },
      });
      return (
        <FakeAuthProvider value={value}>
          <SiteMain>
            <h1>Settings</h1>
            <AccountContent />
          </SiteMain>
        </FakeAuthProvider>
      );
    }

    it("goes once signed in again by any way in (not only its own Sign in link)", async () => {
      getMyProfile.mockResolvedValue(PROFILE);
      render(<Harness signedOutHere />);
      await screen.findByRole("button", { name: "Delete your profile" });
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      expect(await screen.findByRole("region", { name: "Sign out" })).toBeInTheDocument();
      expect(screen.getByText("Sign in to manage your account")).toBeInTheDocument();
      // Signed in again elsewhere (say, the header's Sign in, or another tab).
      act(() => control.signInAgain?.());
      await screen.findByRole("button", { name: "Delete your profile" });
      await waitFor(() => expect(screen.queryByRole("region", { name: "Sign out" })).toBeNull());
    });

    it("stays while the account signed in here was already another one when it showed (no new sign-in since)", async () => {
      getMyProfile.mockResolvedValue(PROFILE);
      render(<Harness signedOutHere={false} />);
      await screen.findByRole("button", { name: "Delete your profile" });
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      const notice = await screen.findByRole("region", { name: "Sign out" });
      await waitFor(() => expect(within(notice).getByRole("alert")).toHaveFocus());
      expect(screen.getByRole("region", { name: "Sign out" })).toBe(notice);
    });
  });

  it("only the latest attempt's failure shows: Sign out again elsewhere takes this one's words away", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    const signOut = vi.fn<AuthContextValue["signOut"]>().mockRejectedValue(new SignOutEverywhereError(new Error("Failed to fetch")));
    const auth = fakeAuthValue({ email: "mia@example.com", signOut });
    render(
      <FakeAuthProvider value={auth}>
        <div data-testid="one">
          <AccountContent />
        </div>
        <div data-testid="two">
          <AccountContent />
        </div>
      </FakeAuthProvider>,
    );
    const [one, two] = [screen.getByTestId("one"), screen.getByTestId("two")];
    await within(one).findByRole("button", { name: "Delete your profile" });
    fireEvent.click(within(one).getByRole("button", { name: "Sign out" }));
    expect(await within(one).findByRole("alert")).toBeInTheDocument();
    fireEvent.click(within(two).getByRole("button", { name: "Sign out" }));
    expect(await within(two).findByRole("alert")).toBeInTheDocument();
    expect(within(one).queryByRole("alert")).toBeNull();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("says how the account signs in (Supabase's providers), as text, in a fixed order", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount(fakeAuthValue({ email: "mia@example.com", providers: ["google", "email"] }));
    // The email on one line, the methods on the next (the owner's picture, Dec 2026).
    const email = screen.getByText("mia@example.com").closest("p");
    const methods = screen.getByText("Email and password · Google").closest("p");
    expect(email).toHaveTextContent(/^Signed in as mia@example\.com$/);
    expect(methods).toHaveTextContent(/^Email and password · Google$/);
    expect(email?.nextElementSibling).toBe(methods);
    await screen.findByRole("button", { name: "Delete your profile" });
    cleanup();

    renderAccount(fakeAuthValue({ email: "x@privaterelay.appleid.com", providers: ["apple"] }));
    expect(screen.getByText("x@privaterelay.appleid.com").closest("p")).toHaveTextContent(/^Signed in as x@privaterelay\.appleid\.com$/);
    expect(screen.getByText("Apple").closest("p")).toHaveTextContent(/^Apple$/);
    await screen.findByRole("button", { name: "Delete your profile" });
  });

  it("leaves the sign-in methods line out when they aren't known", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount(fakeAuthValue({ email: "mia@example.com", providers: ["github"] }));
    await screen.findByRole("button", { name: "Delete your profile" });
    const signIn = () => within(screen.getByRole("region", { name: "Sign-in" })).getByText(/^Signed in as/).closest("p");
    expect(signIn()).toHaveTextContent(/^Signed in as mia@example\.com$/);
    expect(document.querySelector("[data-sign-in-methods]")).toBeNull();
    cleanup();
    renderAccount(fakeAuthValue({ email: "mia@example.com" }));
    await screen.findByRole("button", { name: "Delete your profile" });
    expect(signIn()).toHaveTextContent(/^Signed in as mia@example\.com$/);
    expect(document.querySelector("[data-sign-in-methods]")).toBeNull();
  });

  it("keeps focus on Yes, delete when deleting fails, so it can be retried", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount();
    fireEvent.click(await openDelete());
    let reject: (err: unknown) => void = () => {};
    deleteMyProfile.mockReturnValueOnce(new Promise((_, rj) => (reject = rj)));

    const yes = screen.getByRole("button", { name: "Yes, delete" });
    yes.focus();
    fireEvent.click(yes);
    const deleting = screen.getByRole("button", { name: "Deleting…" });
    expect(deleting).not.toBeDisabled();
    expect(deleting).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveAttribute("aria-disabled", "true");

    await act(async () => reject(new ApiError(500, "boom")));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't delete your profile. Try again.");
    expect(screen.getByRole("button", { name: "Yes, delete" })).toHaveFocus();
  });

  it("puts the row to the profile first, then Privacy, Sign-in and Events, and no profile form", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount(fakeAuthValue({ email: "mia@example.com", providers: ["email"] }));
    await screen.findByRole("button", { name: "Delete your profile" });
    const profile = within(screen.getByRole("navigation", { name: "Profile" })).getByRole("link", { name: "Your profile" });
    // One column, at every width (the owner's picture, Dec 2026).
    const privacy = screen.getByRole("region", { name: "Privacy" });
    const order = [
      profile,
      privacy,
      screen.getByRole("button", { name: "Delete your profile" }),
      screen.getByRole("region", { name: "Sign-in" }),
      await screen.findByRole("navigation", { name: "Events" }),
      screen.getByRole("region", { name: "Delete account" }),
    ];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // Edited in one place, /profile: here it's the one row, with no form and no second link to it.
    expect(profile).toHaveAttribute("href", "/profile");
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
    expect(within(privacy).getByRole("link", { name: /^How we handle your information/ })).toHaveAttribute(
      "href",
      "/privacy#whos-going",
    );
    within(privacy).getByRole("button", { name: "Delete your profile" });
    // Its disclosure heading sits under the section's h2.
    expect(within(privacy).getByRole("heading", { level: 2, name: "Privacy" })).toBeInTheDocument();
    expect(within(privacy).getByRole("heading", { level: 3, name: "Delete your profile" })).toBeInTheDocument();
    expect(within(privacy).queryByRole("heading", { level: 2, name: "Delete your profile" })).toBeNull();
    const sign = screen.getByRole("region", { name: "Sign-in" });
    expect(within(sign).getByText("mia@example.com")).toBeInTheDocument();
    expect(within(sign).getByText("Email and password")).toBeInTheDocument();
    expect(within(sign).getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    // Delete account, last: what it does (and that it isn't Delete profile), then the link to the page that does it.
    const deleteAccount = screen.getByRole("region", { name: "Delete account" });
    expect(deleteAccount).toHaveTextContent(
      "Deletes your whole Sheltüh account and signs you out everywhere. Tickets you’ve bought still work from your emails.",
    );
    expect(within(deleteAccount).getByRole("link", { name: "Delete your account" })).toHaveAttribute("href", "/account/delete");
    expect(screen.queryByText(/To delete your account, contact/)).toBeNull();
  });

  it("lists Blocked members under Privacy, Organisers you follow under Events; Your events only for an organiser, Organise events otherwise", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount();
    await screen.findByRole("button", { name: "Delete your profile" });
    await waitFor(() => expect(getMyOrganiser).toHaveBeenCalled());
    // Saved and Messages are in the account area's tabs and sidebar (AccountShell), not here.
    const privacy = screen.getByRole("navigation", { name: "Privacy" });
    expect(within(privacy).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/messages/blocked",
      "/privacy#whos-going",
    ]);
    expect(within(privacy).getByRole("link", { name: /^Blocked members/ })).toBeInTheDocument();
    const links = await screen.findByRole("navigation", { name: "Events" });
    // Not an organiser: the way to become one.
    await within(links).findByRole("link", { name: "Organise events" });
    expect(within(links).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Organise events", "/organisers/apply"],
      ["Organisers you follow", "/following"],
    ]);
    expect(within(links).queryByRole("link", { name: "Your events" })).toBeNull();
    // A fresh page: nothing of the first one's records kept (lib/auth/account-store.ts).
    cleanup();
    resetAccountStores();

    // Couldn't tell (not a 404): the row stays, and the dashboard explains itself.
    getMyOrganiser.mockReset();
    getMyOrganiser.mockRejectedValue(new ApiError(500, "boom"));
    renderAccount();
    const again = await screen.findByRole("navigation", { name: "Events" });
    expect(await within(again).findByRole("link", { name: "Your events" })).toHaveAttribute("href", "/dashboard");
    expect(within(again).queryByRole("link", { name: "Organise events" })).toBeNull();
    await screen.findByRole("button", { name: "Delete your profile" });
  });

});

/** Another useProfile on the page, as the header's avatar menu and drawer have (components/nav/useNavAccount.ts). */
function HeaderProbe() {
  const { state } = useProfile();
  return (
    <p data-testid="header-profile">
      {state.status === "ready" ? (state.profile ? state.profile.displayName : "no profile") : state.status}
    </p>
  );
}

describe("AccountContent and the header share the profile", () => {
  function renderWithHeader() {
    return render(
      <FakeAuthProvider value={fakeAuthValue({ email: "mia@example.com" })}>
        <HeaderProbe />
        <AccountContent />
      </FakeAuthProvider>,
    );
  }

  it("a deleted profile is gone from the header's copy too", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderWithHeader();
    await waitFor(() => expect(screen.getByTestId("header-profile")).toHaveTextContent("Mia T."));
    deleteMyProfile.mockResolvedValueOnce(undefined);
    fireEvent.click(await openDelete());
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await screen.findByText("Profile deleted.");
    expect(screen.getByTestId("header-profile")).toHaveTextContent("no profile");
  });

  it("a load from a later sign-in isn't held back by a change saved in an earlier session", async () => {
    function Publisher() {
      const { setProfile } = useProfile();
      return <button onClick={() => setProfile({ ...PROFILE, displayName: "Mia Thompson" })}>publish</button>;
    }
    const mia = fakeAuthValue({ email: "mia@example.com" });
    getMyProfile.mockResolvedValue(PROFILE);
    const tree = (value: AuthContextValue) => (
      <FakeAuthProvider value={value}>
        <HeaderProbe />
        <Publisher />
      </FakeAuthProvider>
    );
    const { rerender } = render(tree(mia));
    await waitFor(() => expect(screen.getByTestId("header-profile")).toHaveTextContent("Mia T."));
    fireEvent.click(screen.getByRole("button", { name: "publish" }));
    expect(screen.getByTestId("header-profile")).toHaveTextContent("Mia Thompson");
    // Sign out, then back in as the same account: the profile was changed elsewhere in between.
    rerender(tree(fakeAuthValue({ status: "signed-out", email: undefined })));
    getMyProfile.mockResolvedValue({ ...PROFILE, displayName: "Mia Fresh" });
    rerender(tree(fakeAuthValue({ email: "mia@example.com" })));
    await waitFor(() => expect(screen.getByTestId("header-profile")).toHaveTextContent("Mia Fresh"));
  });
});
