// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AccountContent from "@/components/account/AccountContent";
import { ApiError } from "@/lib/api/client";
import type { ProfileRecord } from "@/lib/api/types";
import { resetAccountStores } from "@/lib/auth/account-store";
import { SiteMain } from "@/components/SiteFrame";
import { SessionAlreadyEndedError, SessionExpiredError, SignOutEverywhereError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { dismissSignOutNotice } from "@/lib/auth/sign-out-notice";
import { useProfile } from "@/lib/auth/useProfile";
import { useEffect, useState } from "react";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const getMyProfile = vi.fn();
const saveMyProfile = vi.fn();
const updateMyProfile = vi.fn();
const deleteMyProfile = vi.fn();
vi.mock("@/lib/api/profiles", () => ({
  getMyProfile: (...args: unknown[]) => getMyProfile(...args),
  saveMyProfile: (...args: unknown[]) => saveMyProfile(...args),
  updateMyProfile: (...args: unknown[]) => updateMyProfile(...args),
  deleteMyProfile: (...args: unknown[]) => deleteMyProfile(...args),
}));
const getMyNewsletter = vi.fn();
const setMyNewsletter = vi.fn();
vi.mock("@/lib/api/newsletter", () => ({
  getMyNewsletter: (...args: unknown[]) => getMyNewsletter(...args),
  setMyNewsletter: (...args: unknown[]) => setMyNewsletter(...args),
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
  saveMyProfile.mockReset();
  updateMyProfile.mockReset();
  deleteMyProfile.mockReset();
  getMyOrganiser.mockReset();
  getMyNewsletter.mockReset();
  setMyNewsletter.mockReset();
  // Not getting the weekly email unless a test says so.
  getMyNewsletter.mockResolvedValue({ subscribed: false });
  // Not an organiser unless a test says so.
  getMyOrganiser.mockRejectedValue(new ApiError(404, "No organiser application."));
});

const PROFILE: ProfileRecord = {
  displayName: "Mia T.",
  suspended: false,
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
};

/** The profile form's own status line (the photo has its own too). */
function renameStatus() {
  return within(screen.getByRole("form", { name: "Your profile" })).getByRole("status");
}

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
  it("demo: explains accounts aren't available, with a disabled sample form and no API calls", () => {
    renderAccount(fakeAuthValue({ configured: false, status: "signed-out" }));
    expect(screen.getByRole("note")).toHaveTextContent("Accounts aren’t available in this demo.");
    expect(screen.getByLabelText("Display name")).toHaveValue("Mia T.");
    expect(screen.getByLabelText("Display name")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Delete your profile" })).toBeNull();
    expect(getMyProfile).not.toHaveBeenCalled();
  });

  it("signed out: offers sign in, returning here", () => {
    renderAccount(fakeAuthValue({ status: "signed-out", email: undefined }));
    expect(screen.getByText("Sign in to manage your account")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Faccount");
    expect(getMyProfile).not.toHaveBeenCalled();
  });

  it("no profile yet: offers to create one (name + 18+), and nothing to delete", async () => {
    getMyProfile.mockRejectedValue(new ApiError(404, "You haven't set up a profile yet."));
    renderAccount();
    expect(screen.getByText("mia@example.com")).toBeInTheDocument();
    expect(await screen.findByText(/No profile yet\./)).toBeInTheDocument();
    const form = screen.getByRole("form", { name: "Create your Who's Going profile" });
    expect(within(form).getByLabelText("Display name")).toHaveValue("");
    expect(within(form).getByRole("checkbox", { name: "I’m 18 or older" })).not.toBeChecked();
    expect(within(form).getByRole("link", { name: "How we handle your information" })).toHaveAttribute(
      "href",
      "/privacy#whos-going",
    );
    expect(screen.queryByRole("button", { name: "Delete your profile" })).toBeNull();
    // Deleting the whole account is still explained.
    expect(screen.getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
  });

  it("creates a profile: validates first, sends the 18+ confirmation, then shows and focuses the result", async () => {
    getMyProfile.mockRejectedValue(new ApiError(404, "You haven't set up a profile yet."));
    renderAccount();
    const form = await screen.findByRole("form", { name: "Create your Who's Going profile" });
    const input = within(form).getByLabelText("Display name");
    fireEvent.change(input, { target: { value: "Mia T." } });
    fireEvent.click(within(form).getByRole("button", { name: "Create profile" }));
    const adult = within(form).getByRole("checkbox", { name: "I’m 18 or older" });
    expect(adult).toHaveAccessibleDescription("Confirm you're 18 or older to be shown.");
    expect(adult).toHaveFocus();
    expect(saveMyProfile).not.toHaveBeenCalled();

    saveMyProfile.mockResolvedValueOnce(PROFILE);
    fireEvent.click(adult);
    fireEvent.click(within(form).getByRole("button", { name: "Create profile" }));
    const done = await screen.findByText("You’ll be shown as Mia T.");
    // Focus moves in an effect after the swap to the saved profile, so allow it to settle.
    await waitFor(() => expect(done.closest("[tabindex='-1']")).toHaveFocus());
    expect(saveMyProfile).toHaveBeenCalledWith({ displayName: "Mia T.", adultConfirmed: true }, expect.any(Function));
    expect(screen.getByRole("button", { name: "Save changes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete your profile" })).toBeInTheDocument();
  });

  it("shows why creating is refused (suspended: 403) and the API's name error on the field", async () => {
    getMyProfile.mockRejectedValue(new ApiError(404, "You haven't set up a profile yet."));
    renderAccount();
    const form = await screen.findByRole("form", { name: "Create your Who's Going profile" });
    const input = within(form).getByLabelText("Display name");
    fireEvent.change(input, { target: { value: "Mia" } });
    fireEvent.click(within(form).getByRole("checkbox", { name: "I’m 18 or older" }));

    saveMyProfile.mockRejectedValueOnce(new ApiError(403, "Your profile can't be changed right now."));
    fireEvent.click(within(form).getByRole("button", { name: "Create profile" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Your profile can't be changed right now.");

    saveMyProfile.mockRejectedValueOnce(
      new ApiError(400, "Invalid input.", { displayName: "Display names can't mix Latin, Cyrillic or Greek letters in one word." }),
    );
    fireEvent.click(within(form).getByRole("button", { name: "Create profile" }));
    await waitFor(() => expect(input).toHaveAccessibleDescription(expect.stringContaining("can't mix Latin")));
    expect(input).toHaveFocus();
  });

  it("renaming a profile that has gone (404) switches to setting one up, with focus on why", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount();
    const input = await screen.findByLabelText("Display name");
    updateMyProfile.mockRejectedValueOnce(new ApiError(404, "You haven't set up a profile yet."));
    fireEvent.change(input, { target: { value: "Mia Thompson" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const message = await screen.findByText(/No profile yet\./);
    await waitFor(() => expect(message.closest("[tabindex='-1']")).toHaveFocus());
    expect(screen.getByRole("form", { name: "Create your Who's Going profile" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete your profile" })).toBeNull();
  });

  it("shows a load error with Try again", async () => {
    getMyProfile.mockRejectedValueOnce(new ApiError(500, "boom")).mockResolvedValueOnce(PROFILE);
    renderAccount();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load your profile.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Display name")).toHaveValue("Mia T.");
  });

  it("renames, confirming in a status message; the API's field error shows on the field", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount();
    const input = await screen.findByLabelText("Display name");

    updateMyProfile.mockRejectedValueOnce(
      new ApiError(400, "Invalid input.", { displayName: "Display names can't include links, email addresses or @handles." }),
    );
    fireEvent.change(input, { target: { value: "mia.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"));
    expect(input).toHaveAccessibleDescription(expect.stringContaining("can't include links"));
    // Focus moves in an effect after the error renders (MemberProfileSettings' focusFirstError): an update after
    // an await is a passive effect, flushed after the commit that waitFor above can already see.
    await waitFor(() => expect(input).toHaveFocus());

    updateMyProfile.mockResolvedValueOnce({ ...PROFILE, displayName: "Mia Thompson" });
    fireEvent.change(input, { target: { value: " Mia Thompson " } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(renameStatus()).toHaveTextContent(/^Saved\. Events you’ve joined now show Mia Thompson\.$/),
    );
    // Only the name changed, so only the name is sent.
    expect(updateMyProfile).toHaveBeenLastCalledWith({ displayName: "Mia Thompson" }, expect.any(Function));
    expect(saveMyProfile).not.toHaveBeenCalled();

    // The confirmation goes once the name is edited again.
    fireEvent.change(input, { target: { value: "Mia T" } });
    expect(renameStatus()).toBeEmptyDOMElement();
  });

  it("validates the name before saving", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount();
    const input = await screen.findByLabelText("Display name");
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(expect.stringContaining("Enter a display name."));
    expect(updateMyProfile).not.toHaveBeenCalled();
  });

  it("deletes the profile after an inline confirm, with focus handled throughout", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount();
    const del = await openDelete();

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
    expect(screen.queryByLabelText("Display name")).toBeNull();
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
    await screen.findByLabelText("Display name");
  });

  it("when signing out everywhere fails, says so and stays signed in, and Sign out tries again", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    let fail: (err: Error) => void = () => {};
    const signOut = vi
      .fn<AuthContextValue["signOut"]>()
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)))
      .mockResolvedValueOnce(undefined);
    renderAccount(fakeAuthValue({ email: "mia@example.com", signOut }));
    await screen.findByLabelText("Display name");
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
    await screen.findByLabelText("Display name");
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
    await screen.findByLabelText("Display name");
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
    await screen.findByLabelText("Display name");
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
    await screen.findByLabelText("Display name");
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
      await screen.findByLabelText("Display name");
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      expect(await screen.findByRole("region", { name: "Sign out" })).toBeInTheDocument();
      expect(screen.getByText("Sign in to manage your account")).toBeInTheDocument();
      // Signed in again elsewhere (say, the header's Sign in, or another tab).
      act(() => control.signInAgain?.());
      await screen.findByLabelText("Display name");
      await waitFor(() => expect(screen.queryByRole("region", { name: "Sign out" })).toBeNull());
    });

    it("stays while the account signed in here was already another one when it showed (no new sign-in since)", async () => {
      getMyProfile.mockResolvedValue(PROFILE);
      render(<Harness signedOutHere={false} />);
      await screen.findByLabelText("Display name");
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
    await within(one).findByLabelText("Display name");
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
    // As the Settings frames word it: "Signed in as latte@email.com · Google".
    expect(screen.getByText("Email and password, Google").closest("p")).toHaveTextContent(
      /^Signed in as mia@example\.com · Email and password, Google$/,
    );
    await screen.findByLabelText("Display name");
    cleanup();

    renderAccount(fakeAuthValue({ email: "x@privaterelay.appleid.com", providers: ["apple"] }));
    expect(screen.getByText("Apple").closest("p")).toHaveTextContent(/^Signed in as x@privaterelay\.appleid\.com · Apple$/);
    await screen.findByLabelText("Display name");
  });

  it("leaves the sign-in methods line out when they aren't known", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount(fakeAuthValue({ email: "mia@example.com", providers: ["github"] }));
    await screen.findByLabelText("Display name");
    const signIn = () => within(screen.getByRole("region", { name: "Sign-in" })).getByText(/^Signed in as/).closest("p");
    expect(signIn()).toHaveTextContent(/^Signed in as mia@example\.com$/);
    expect(document.querySelector("[data-sign-in-methods]")).toBeNull();
    cleanup();
    renderAccount(fakeAuthValue({ email: "mia@example.com" }));
    await screen.findByLabelText("Display name");
    expect(signIn()).toHaveTextContent(/^Signed in as mia@example\.com$/);
    expect(document.querySelector("[data-sign-in-methods]")).toBeNull();
  });

  it("keeps focus on Save changes while saving (busy, not disabled), and after it's saved", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount();
    const input = await screen.findByLabelText("Display name");
    let resolve: (profile: ProfileRecord) => void = () => {};
    updateMyProfile.mockReturnValueOnce(new Promise<ProfileRecord>((r) => (resolve = r)));

    fireEvent.change(input, { target: { value: "Mia Thompson" } });
    const save = screen.getByRole("button", { name: "Save changes" });
    save.focus();
    fireEvent.click(save);
    const saving = screen.getByRole("button", { name: "Saving…" });
    expect(saving).toBe(save);
    expect(saving).not.toBeDisabled(); // `disabled` would drop focus to the page
    expect(saving).toHaveAttribute("aria-disabled", "true");
    expect(saving).toHaveFocus();
    fireEvent.click(saving); // ignored while busy
    expect(updateMyProfile).toHaveBeenCalledTimes(1);

    await act(async () => resolve({ ...PROFILE, displayName: "Mia T." }));
    expect(save).toHaveFocus();
    expect(save).not.toHaveAttribute("aria-disabled");
    // The name's own full stop isn't doubled.
    expect(renameStatus()).toHaveTextContent(/^Saved\. Events you’ve joined now show Mia T\.$/);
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

  it("offers Sign in, back to /account, when the session has expired", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    updateMyProfile.mockRejectedValueOnce(new SessionExpiredError());
    renderAccount();
    fireEvent.change(await screen.findByLabelText("Display name"), { target: { value: "Mia" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Your session has expired. Sign in again to continue.");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Faccount");
  });

  it("tells a suspended member their name is hidden, with the support address", async () => {
    getMyProfile.mockResolvedValue({ ...PROFILE, suspended: true });
    renderAccount();
    const notice = await screen.findByText(/Your display name is hidden from Who’s Going\./);
    expect(within(notice).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute(
      "href",
      "mailto:support@sheltuh.com.au",
    );
  });

  it("puts the profile first, then the link rows, Sign-in, and Delete your profile last", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount(fakeAuthValue({ email: "mia@example.com", providers: ["email"] }));
    await screen.findByLabelText("Display name");
    const profile = screen.getByRole("region", { name: "Your profile" });
    // Latte's Settings frames: Your profile and Privacy (with Delete your profile) on the left,
    // then Sign-in and Events on the right (stacked in that order on a phone).
    const privacy = screen.getByRole("region", { name: "Privacy" });
    const order = [
      profile,
      privacy,
      screen.getByRole("button", { name: "Delete your profile" }),
      screen.getByRole("region", { name: "Sign-in" }),
      await screen.findByRole("navigation", { name: "Events" }),
    ];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // The profile card holds the photo, name, bio, Instagram and the switch, with one Save.
    within(profile).getByLabelText(/Photo \(optional\)/);
    within(profile).getByLabelText("Display name");
    within(profile).getByLabelText("Bio (optional)");
    within(profile).getByLabelText("Instagram username (optional)");
    within(profile).getByRole("checkbox", { name: "Show my profile to other members" });
    expect(within(profile).getAllByRole("button", { name: /^Save/ })).toHaveLength(1);
    expect(within(privacy).getByRole("link", { name: /^How we handle your information/ })).toHaveAttribute(
      "href",
      "/privacy#whos-going",
    );
    within(privacy).getByRole("button", { name: "Delete your profile" });
    // Its disclosure heading sits under the card's h2.
    expect(within(privacy).getByRole("heading", { level: 2, name: "Privacy" })).toBeInTheDocument();
    expect(within(privacy).getByRole("heading", { level: 3, name: "Delete your profile" })).toBeInTheDocument();
    expect(within(privacy).queryByRole("heading", { level: 2, name: "Delete your profile" })).toBeNull();
    const sign = screen.getByRole("region", { name: "Sign-in" });
    expect(within(sign).getByText("mia@example.com")).toBeInTheDocument();
    expect(within(sign).getByText("Email and password")).toBeInTheDocument();
    expect(within(sign).getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
  });

  it("lists Blocked members under Privacy, Organisers you follow under Events; Your events only for an organiser, Organise events otherwise", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderAccount();
    await screen.findByLabelText("Display name");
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
    await screen.findByLabelText("Display name");
  });

  it("saves the name and the rest in one press (one request), with the API's errors on each field", async () => {
    getMyProfile.mockResolvedValue({ ...PROFILE, profileId: "pid-1", profileVisible: false });
    renderAccount();
    const name = await screen.findByLabelText("Display name");
    const bio = screen.getByLabelText("Bio (optional)");
    fireEvent.change(name, { target: { value: "mia.com" } });
    fireEvent.change(bio, { target: { value: "Hi" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Show my profile to other members" }));

    updateMyProfile.mockRejectedValueOnce(
      new ApiError(400, "Fix the highlighted fields.", {
        displayName: "Display names can't include links, email addresses or @handles.",
        bio: "Bios can't include that.",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(name).toHaveFocus());
    expect(name).toHaveAccessibleDescription(expect.stringContaining("can't include links"));
    expect(bio).toHaveAttribute("aria-invalid", "true");
    expect(bio).toHaveAccessibleDescription(expect.stringContaining("Bios can't include that."));
    expect(updateMyProfile).toHaveBeenCalledWith(
      { displayName: "mia.com", profileVisible: true, bio: "Hi" },
      expect.any(Function),
    );

    updateMyProfile.mockResolvedValueOnce({ ...PROFILE, displayName: "Mia Thompson", profileVisible: true, bio: "Hi" });
    fireEvent.change(name, { target: { value: "Mia Thompson" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(renameStatus()).toHaveTextContent(
        "Saved. Events you’ve joined now show Mia Thompson. Other members can now open your profile from Who’s Going lists.",
      ),
    );
    expect(updateMyProfile).toHaveBeenCalledTimes(2);
    expect(updateMyProfile).toHaveBeenLastCalledWith(
      { displayName: "Mia Thompson", profileVisible: true, bio: "Hi" },
      expect.any(Function),
    );
    expect(name).not.toHaveAttribute("aria-invalid");
    expect(bio).not.toHaveAttribute("aria-invalid");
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

  it("a rename saved on /account reaches the header's copy at once, with no reload", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderWithHeader();
    const input = await screen.findByLabelText("Display name");
    await waitFor(() => expect(screen.getByTestId("header-profile")).toHaveTextContent("Mia T."));
    updateMyProfile.mockResolvedValueOnce({ ...PROFILE, displayName: "Mia Thompson" });
    fireEvent.change(input, { target: { value: "Mia Thompson" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByTestId("header-profile")).toHaveTextContent("Mia Thompson"));
    // One load for the page, shared by both; the header learnt of the change without fetching again.
    expect(getMyProfile).toHaveBeenCalledTimes(1);
  });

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

  it("a load still in flight when the change lands doesn't put the old profile back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let resolveLate: (profile: ProfileRecord) => void = () => {};
    // /account loads first; a reader mounted a minute later checks again, slowly, and answers with the
    // profile from before the save.
    getMyProfile.mockResolvedValueOnce(PROFILE).mockReturnValueOnce(new Promise((resolve) => (resolveLate = resolve)));
    const auth = fakeAuthValue({ email: "mia@example.com" });
    const { rerender } = render(
      <FakeAuthProvider value={auth}>
        <AccountContent />
      </FakeAuthProvider>,
    );
    const input = await screen.findByLabelText("Display name");
    vi.setSystemTime(Date.now() + 60_000);
    rerender(
      <FakeAuthProvider value={auth}>
        <AccountContent />
        <HeaderProbe />
      </FakeAuthProvider>,
    );
    // The known profile at once, while it's checked again.
    expect(screen.getByTestId("header-profile")).toHaveTextContent("Mia T.");
    // The check starts once the account's token is in hand (lib/auth/account-store.ts loadWithToken).
    await waitFor(() => expect(getMyProfile).toHaveBeenCalledTimes(2));
    updateMyProfile.mockResolvedValueOnce({ ...PROFILE, displayName: "Mia Thompson" });
    fireEvent.change(input, { target: { value: "Mia Thompson" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByTestId("header-profile")).toHaveTextContent("Mia Thompson"));
    await act(async () => resolveLate(PROFILE));
    expect(screen.getByTestId("header-profile")).toHaveTextContent("Mia Thompson");
    vi.useRealTimers();
  });

  it("keeps another account's change out", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    render(
      <>
        <FakeAuthProvider value={fakeAuthValue({ email: "someone@example.com" })}>
          <HeaderProbe />
        </FakeAuthProvider>
        <FakeAuthProvider value={fakeAuthValue({ email: "mia@example.com" })}>
          <AccountContent />
        </FakeAuthProvider>
      </>,
    );
    const input = await screen.findByLabelText("Display name");
    updateMyProfile.mockResolvedValueOnce({ ...PROFILE, displayName: "Mia Thompson" });
    fireEvent.change(input, { target: { value: "Mia Thompson" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(renameStatus()).toHaveTextContent(/Mia Thompson/));
    // The page keeps one account's profile at a time: the other account's reader never shows Mia's.
    expect(screen.getByTestId("header-profile")).not.toHaveTextContent("Mia Thompson");
    expect(screen.getByTestId("header-profile")).not.toHaveTextContent("Mia T.");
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

describe("AccountContent: the weekly email (Notifications)", () => {
  const card = () => screen.getByRole("region", { name: "Notifications" });
  const toggle = () => within(card()).getByRole("switch", { name: "Send me what's on each week" });

  // Switched on (NEXT_PUBLIC_NEWSLETTER), as it will be once launched; the "switched off" tests turn it off.
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_NEWSLETTER", "1");
    getMyProfile.mockResolvedValue(PROFILE);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("switched off (NEXT_PUBLIC_NEWSLETTER not 1): no card, and nothing is fetched", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEWSLETTER", "");
    renderAccount();
    await screen.findByRole("region", { name: "Sign-in" });
    await waitFor(() => expect(getMyProfile).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    expect(screen.queryByRole("switch", { name: /what's on/i })).toBeNull();
    expect(getMyNewsletter).not.toHaveBeenCalled();
    cleanup();
    renderAccount(fakeAuthValue({ configured: false, status: "signed-out" }));
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
  });

  it("asks with the token of the account it was shown for: another account's session here is refused before anything is sent", async () => {
    const getAccessTokenFor = vi.fn().mockResolvedValue("mia-token");
    renderAccount(fakeAuthValue({ email: "mia@example.com", getAccessTokenFor }));
    await waitFor(() => expect(getMyNewsletter).toHaveBeenCalled());
    const getToken = getMyNewsletter.mock.calls[0][0] as () => Promise<string>;
    await expect(getToken()).resolves.toBe("mia-token");
    expect(getAccessTokenFor).toHaveBeenCalledWith({ email: "mia@example.com" });
    cleanup();
    // The real check (fakeAuthValue's, as AuthContext's): someone else signed in here meanwhile.
    getMyNewsletter.mockReset();
    getMyNewsletter.mockResolvedValue({ subscribed: false });
    const mia = fakeAuthValue({ email: "mia@example.com" });
    renderAccount(mia);
    await waitFor(() => expect(getMyNewsletter).toHaveBeenCalled());
    mia.email = "someone@example.com";
    const stale = getMyNewsletter.mock.calls[0][0] as () => Promise<string>;
    // The getter was bound to Mia's address when the card rendered.
    await expect(stale()).rejects.toThrow();
  });

  it("loads once with the token getter, then shows the switch off, described by the registry's line", async () => {
    renderAccount();
    expect(within(card()).getByText("Loading")).toBeInTheDocument();
    await waitFor(() => expect(toggle()).toHaveAttribute("aria-checked", "false"));
    expect(toggle()).toHaveAccessibleDescription("One email a week. Unsubscribe any time.");
    expect(getMyNewsletter).toHaveBeenCalledTimes(1);
    expect(typeof getMyNewsletter.mock.calls[0][0]).toBe("function");
    expect(setMyNewsletter).not.toHaveBeenCalled();
  });

  it("turns it on with the Settings consent version, moving at once, busy (focus kept) while it saves, then announces it", async () => {
    let resolve: (value: { subscribed: boolean }) => void = () => {};
    setMyNewsletter.mockReturnValue(new Promise((r) => (resolve = r)));
    renderAccount();
    await waitFor(() => expect(toggle()).toHaveAttribute("aria-checked", "false"));
    toggle().focus();
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-checked", "true");
    expect(toggle()).toHaveAttribute("aria-disabled", "true");
    expect(toggle()).not.toBeDisabled();
    expect(toggle()).toHaveFocus();
    expect(setMyNewsletter).toHaveBeenCalledWith({ subscribed: true, consentVersion: "settings-2026-12" }, expect.any(Function));
    // A second press while it saves does nothing.
    fireEvent.click(toggle());
    expect(setMyNewsletter).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ subscribed: true }));
    expect(toggle()).toHaveAttribute("aria-checked", "true");
    expect(toggle()).not.toHaveAttribute("aria-disabled");
    expect(within(card()).getByRole("status")).toHaveTextContent("Turned on. One email a week.");
  });

  it("turns it off with no consent version", async () => {
    getMyNewsletter.mockResolvedValue({ subscribed: true });
    setMyNewsletter.mockResolvedValue({ subscribed: false });
    renderAccount();
    await waitFor(() => expect(toggle()).toHaveAttribute("aria-checked", "true"));
    fireEvent.click(toggle());
    await waitFor(() => expect(within(card()).getByRole("status")).toHaveTextContent("Turned off."));
    expect(setMyNewsletter).toHaveBeenCalledWith({ subscribed: false }, expect.any(Function));
    expect(toggle()).toHaveAttribute("aria-checked", "false");
  });

  it("a failed save puts the switch back and says why in an alert", async () => {
    setMyNewsletter.mockRejectedValue(new ApiError(429, "Too many changes. Try again in an hour.", undefined, { code: "rate_limited" }));
    renderAccount();
    await waitFor(() => expect(toggle()).toHaveAttribute("aria-checked", "false"));
    fireEvent.click(toggle());
    expect(await within(card()).findByRole("alert")).toHaveTextContent("Too many changes. Try again in an hour.");
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    expect(within(card()).getByRole("status")).toHaveTextContent("");
  });

  it("couldn't load: says so, with Try again, which loads it again", async () => {
    getMyNewsletter.mockRejectedValueOnce(new ApiError(500, "boom"));
    renderAccount();
    expect(await within(card()).findByRole("alert")).toHaveTextContent("Couldn’t load your email settings.");
    expect(within(card()).queryByRole("switch")).toBeNull();
    fireEvent.click(within(card()).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(toggle()).toHaveAttribute("aria-checked", "false"));
    expect(getMyNewsletter).toHaveBeenCalledTimes(2);
    expect(within(card()).queryByRole("alert")).toBeNull();
  });

  it("an expired session offers Sign in, back to /account", async () => {
    getMyNewsletter.mockRejectedValue(new SessionExpiredError());
    renderAccount();
    const alert = await within(card()).findByRole("alert");
    expect(alert).toHaveTextContent("Your session has expired. Sign in again to continue.");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Faccount");
  });

  it("not switched on for this deploy (503 newsletter_unavailable): the switch is disabled, with a short line", async () => {
    getMyNewsletter.mockRejectedValue(
      new ApiError(503, "The weekly email isn't available right now. Try again later.", undefined, { code: "newsletter_unavailable" }),
    );
    renderAccount();
    await waitFor(() => expect(toggle()).toBeDisabled());
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    expect(within(card()).getByText("Not available right now. Try again later.")).toBeInTheDocument();
    expect(within(card()).queryByRole("alert")).toBeNull();
    fireEvent.click(toggle());
    expect(setMyNewsletter).not.toHaveBeenCalled();
  });

  it("demo: the switch is there, off and disabled, and nothing is fetched", () => {
    renderAccount(fakeAuthValue({ configured: false, status: "signed-out" }));
    expect(toggle()).toBeDisabled();
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    // The page's one demo note covers it.
    expect(screen.getAllByRole("note")).toHaveLength(1);
    expect(getMyNewsletter).not.toHaveBeenCalled();
  });
});
