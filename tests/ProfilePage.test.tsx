// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProfilePage, { metadata } from "@/app/(account)/profile/page";
import { ApiError } from "@/lib/api/client";
import type { ProfileRecord } from "@/lib/api/types";
import { SessionExpiredError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { useProfile } from "@/lib/auth/useProfile";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/**
 * /profile, the account area's Profile tab: the one place a profile is set up or edited (Settings
 * links here), "See your public profile" once other members can open it, a sign-in that comes
 * back here, and the demo's disabled sample. The API is stubbed at lib/api/profiles.
 */

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const getMyProfile = vi.fn();
const saveMyProfile = vi.fn();
const updateMyProfile = vi.fn();
const uploadMyAvatar = vi.fn();
vi.mock("@/lib/api/profiles", () => ({
  getMyProfile: (...args: unknown[]) => getMyProfile(...args),
  saveMyProfile: (...args: unknown[]) => saveMyProfile(...args),
  updateMyProfile: (...args: unknown[]) => updateMyProfile(...args),
  uploadMyAvatar: (...args: unknown[]) => uploadMyAvatar(...args),
}));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});
beforeEach(() => {
  getMyProfile.mockReset();
  saveMyProfile.mockReset();
  updateMyProfile.mockReset();
  uploadMyAvatar.mockReset();
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:1"), revokeObjectURL: vi.fn() });
});

const PROFILE: ProfileRecord = {
  displayName: "Mia T.",
  suspended: false,
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
  profileId: "pid-1",
  profileVisible: false,
};

function renderProfile(auth: AuthContextValue = fakeAuthValue({ email: "mia@example.com" })) {
  return render(
    <FakeAuthProvider value={auth}>
      <ProfilePage />
    </FakeAuthProvider>,
  );
}

/** The profile form's own status line (the photo has its own too). */
function renameStatus() {
  return within(screen.getByRole("form", { name: "Your profile" })).getByRole("status");
}

const publicLink = () => screen.queryByRole("link", { name: "See your public profile" });

describe("/profile", () => {
  it("has one heading, Your profile", async () => {
    expect(metadata.title).toBe("Your profile — Sheltüh");
    getMyProfile.mockResolvedValue(PROFILE);
    renderProfile();
    await screen.findByRole("form", { name: "Your profile" });
    expect(screen.getAllByRole("heading")).toEqual([screen.getByRole("heading", { level: 1, name: "Your profile" })]);
  });

  it("demo: the disabled sample card and no API calls", () => {
    renderProfile(fakeAuthValue({ configured: false, status: "signed-out" }));
    expect(screen.getByRole("note")).toHaveTextContent("Accounts aren’t available in this demo.");
    expect(screen.getByRole("heading", { level: 1, name: "Your profile" })).toBeInTheDocument();
    expect(screen.getByLabelText("Display name")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(publicLink()).toBeNull();
    expect(getMyProfile).not.toHaveBeenCalled();
  });

  it("signed out: offers sign in, returning to /profile", () => {
    renderProfile(fakeAuthValue({ status: "signed-out", email: undefined }));
    expect(screen.getByText("Sign in to edit your profile")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Fprofile");
    expect(getMyProfile).not.toHaveBeenCalled();
  });

  it("waits for the session: no sign-in prompt and no card yet", () => {
    renderProfile(fakeAuthValue({ status: "loading", email: undefined }));
    expect(screen.getByRole("heading", { level: 1, name: "Your profile" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Your profile" })).toBeNull();
    expect(getMyProfile).not.toHaveBeenCalled();
  });

  it("no profile yet: the create form, and no public profile to see", async () => {
    getMyProfile.mockRejectedValue(new ApiError(404, "You haven't set up a profile yet."));
    renderProfile();
    const form = await screen.findByRole("form", { name: "Create your Who's Going profile" });
    // The form says it: no "No profile yet." above it (minimalism audit, account #7; kept for a profile that's just gone).
    expect(screen.queryByText("No profile yet.")).toBeNull();
    expect(within(form).getByLabelText("Display name")).toHaveValue("");
    expect(within(form).getByRole("checkbox", { name: "I’m 18 or older" })).not.toBeChecked();
    expect(within(form).getByRole("link", { name: "How we handle your information" })).toHaveAttribute(
      "href",
      "/privacy#whos-going",
    );
    expect(publicLink()).toBeNull();
    // Settings' other cards stay on Settings.
    expect(screen.queryByRole("region", { name: "Sign-in" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete your profile" })).toBeNull();
  });

  it("a hidden profile: the edit form, and no public profile to see", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderProfile();
    expect(await screen.findByRole("form", { name: "Your profile" })).toBeInTheDocument();
    expect(screen.getByLabelText("Display name")).toHaveValue("Mia T.");
    expect(publicLink()).toBeNull();
  });

  it("a visible profile: See your public profile goes to the member page, once", async () => {
    getMyProfile.mockResolvedValue({ ...PROFILE, profileVisible: true });
    renderProfile();
    expect(await screen.findByRole("link", { name: "See your public profile" })).toHaveAttribute("href", "/members/pid-1");
    expect(screen.getAllByRole("link", { name: /profile as members see it|public profile/ })).toHaveLength(1);
  });

  it("a suspended member: no public profile link (their page is a 404 while suspended)", async () => {
    getMyProfile.mockResolvedValue({ ...PROFILE, profileVisible: true, suspended: true });
    renderProfile();
    expect(await screen.findByText("Suspended profiles can’t be changed or shown to other members.")).toBeInTheDocument();
    expect(publicLink()).toBeNull();
  });

  it("shows a load failure with Try again, which loads it again", async () => {
    getMyProfile.mockRejectedValueOnce(new ApiError(500, "boom")).mockResolvedValueOnce(PROFILE);
    renderProfile();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load your profile.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("form", { name: "Your profile" })).toBeInTheDocument();
    expect(getMyProfile).toHaveBeenCalledTimes(2);
  });

  it("offers Sign in, back to /profile, when the session has expired", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    updateMyProfile.mockRejectedValueOnce(new SessionExpiredError());
    renderProfile();
    fireEvent.change(await screen.findByLabelText("Display name"), { target: { value: "Mia" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Your session has expired. Sign in again to continue.");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Fprofile");
  });

  it("offers Sign in, back to /profile, when creating a profile finds the session expired", async () => {
    getMyProfile.mockRejectedValue(new ApiError(404, "You haven't set up a profile yet."));
    saveMyProfile.mockRejectedValueOnce(new SessionExpiredError());
    renderProfile();
    const form = await screen.findByRole("form", { name: "Create your Who's Going profile" });
    fireEvent.change(within(form).getByLabelText("Display name"), { target: { value: "Mia T." } });
    fireEvent.click(within(form).getByRole("checkbox", { name: "I’m 18 or older" }));
    fireEvent.click(within(form).getByRole("button", { name: "Create profile" }));
    const alert = await within(form).findByRole("alert");
    expect(alert).toHaveTextContent("Your session has expired. Sign in again to continue.");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Fprofile");
  });

  it("offers Sign in, back to the card on /profile, when a photo upload finds the session expired", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    uploadMyAvatar.mockRejectedValueOnce(new SessionExpiredError());
    renderProfile();
    await screen.findByRole("form", { name: "Your profile" });
    fireEvent.change(screen.getByLabelText(/Photo \(optional\)/), {
      target: { files: [new File(["x"], "me.png", { type: "image/png" })] },
    });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Your session has expired.");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login?next=%2Fprofile%23member-profile",
    );
  });

  it("back from signing in to #member-profile: focuses the card once it has loaded", async () => {
    window.history.replaceState(null, "", "/profile#member-profile");
    getMyProfile.mockResolvedValue(PROFILE);
    renderProfile();
    await screen.findByRole("form", { name: "Your profile" });
    await waitFor(() => expect(screen.getByRole("region", { name: "Your profile" })).toHaveFocus());
  });

  it("without the anchor, leaves focus where it is", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderProfile();
    await screen.findByRole("form", { name: "Your profile" });
    expect(screen.getByRole("region", { name: "Your profile" })).not.toHaveFocus();
  });

  it("creates a profile: validates first, sends the 18+ confirmation, then shows and focuses the result", async () => {
    getMyProfile.mockRejectedValue(new ApiError(404, "You haven't set up a profile yet."));
    renderProfile();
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
  });

  it("shows why creating is refused (suspended: 403) and the API's name error on the field", async () => {
    getMyProfile.mockRejectedValue(new ApiError(404, "You haven't set up a profile yet."));
    renderProfile();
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
    renderProfile();
    const input = await screen.findByLabelText("Display name");
    updateMyProfile.mockRejectedValueOnce(new ApiError(404, "You haven't set up a profile yet."));
    fireEvent.change(input, { target: { value: "Mia Thompson" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const message = await screen.findByText(/No profile yet\./);
    await waitFor(() => expect(message.closest("[tabindex='-1']")).toHaveFocus());
    expect(screen.getByRole("form", { name: "Create your Who's Going profile" })).toBeInTheDocument();
  });

  it("renames, confirming in a status message; the API's field error shows on the field", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderProfile();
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
    renderProfile();
    const input = await screen.findByLabelText("Display name");
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(expect.stringContaining("Enter a display name."));
    expect(updateMyProfile).not.toHaveBeenCalled();
  });

  it("keeps focus on Save changes while saving (busy, not disabled), and after it's saved", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    renderProfile();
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
    // Nothing left to save: off, but still not `disabled`, so focus stays.
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(save).not.toBeDisabled();
    // The name's own full stop isn't doubled.
    expect(renameStatus()).toHaveTextContent(/^Saved\. Events you’ve joined now show Mia T\.$/);
  });

  it("tells a suspended member their name is hidden, with the support address", async () => {
    getMyProfile.mockResolvedValue({ ...PROFILE, suspended: true });
    renderProfile();
    const notice = await screen.findByText(/Your display name is hidden from Who’s Going\./);
    expect(within(notice).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute(
      "href",
      "mailto:support@sheltuh.com.au",
    );
  });

  it("saves the name and the rest in one press (one request), with the API's errors on each field", async () => {
    getMyProfile.mockResolvedValue({ ...PROFILE, profileId: "pid-1", profileVisible: false });
    renderProfile();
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

describe("/profile and the header share the profile", () => {
  function renderWithHeader() {
    return render(
      <FakeAuthProvider value={fakeAuthValue({ email: "mia@example.com" })}>
        <HeaderProbe />
        <ProfilePage />
      </FakeAuthProvider>,
    );
  }

  it("a rename saved on /profile reaches the header's copy at once, with no reload", async () => {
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

  it("a load still in flight when the change lands doesn't put the old profile back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let resolveLate: (profile: ProfileRecord) => void = () => {};
    // /profile loads first; a reader mounted a minute later checks again, slowly, and answers with the
    // profile from before the save.
    getMyProfile.mockResolvedValueOnce(PROFILE).mockReturnValueOnce(new Promise((resolve) => (resolveLate = resolve)));
    const auth = fakeAuthValue({ email: "mia@example.com" });
    const { rerender } = render(
      <FakeAuthProvider value={auth}>
        <ProfilePage />
      </FakeAuthProvider>,
    );
    const input = await screen.findByLabelText("Display name");
    vi.setSystemTime(Date.now() + 60_000);
    rerender(
      <FakeAuthProvider value={auth}>
        <ProfilePage />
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
          <ProfilePage />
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
});
