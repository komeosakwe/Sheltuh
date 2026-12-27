// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AccountContent from "@/components/account/AccountContent";
import { avatarFileError } from "@/components/account/AvatarField";
import MemberProfileSettings from "@/components/account/MemberProfileSettings";
import { ApiError } from "@/lib/api/client";
import type { ProfileRecord } from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/AuthContext";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const getMyProfile = vi.fn();
const updateMyProfile = vi.fn();
const uploadMyAvatar = vi.fn();
const deleteMyAvatar = vi.fn();
const deleteMyProfile = vi.fn();
const fetchAvatar = vi.fn();
vi.mock("@/lib/api/profiles", () => ({
  getMyProfile: (...args: unknown[]) => getMyProfile(...args),
  saveMyProfile: vi.fn(),
  deleteMyProfile: (...args: unknown[]) => deleteMyProfile(...args),
  updateMyProfile: (...args: unknown[]) => updateMyProfile(...args),
  uploadMyAvatar: (...args: unknown[]) => uploadMyAvatar(...args),
  deleteMyAvatar: (...args: unknown[]) => deleteMyAvatar(...args),
  fetchAvatar: (...args: unknown[]) => fetchAvatar(...args),
}));
vi.mock("@/lib/api/organisers", () => ({
  getMyOrganiser: () => Promise.reject(new ApiError(404, "No organiser application.")),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

let blobCount = 0;
beforeEach(() => {
  for (const fn of [getMyProfile, updateMyProfile, uploadMyAvatar, deleteMyAvatar, deleteMyProfile, fetchAvatar]) fn.mockReset();
  blobCount = 0;
  Object.assign(URL, {
    createObjectURL: vi.fn(() => `blob:${++blobCount}`),
    revokeObjectURL: vi.fn(),
  });
  fetchAvatar.mockResolvedValue(new Blob(["x"], { type: "image/webp" }));
});
afterEach(cleanup);

const PROFILE: ProfileRecord = {
  displayName: "Mia T.",
  suspended: false,
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
  profileId: "pid-1",
  profileVisible: false,
  hasAvatar: false,
};

function renderSettings(profile: ProfileRecord = PROFILE, onSaved = vi.fn(), onMissing = vi.fn()) {
  const getToken = vi.fn().mockResolvedValue("t");
  render(<MemberProfileSettings profile={profile} getToken={getToken} onSaved={onSaved} onMissing={onMissing} returnTo="/account" />);
  return { onSaved, onMissing, getToken };
}

/** The form on a page that keeps its profile, as Settings and Profile do. `set`: a change from elsewhere (another tab). */
function renderLive(initial: ProfileRecord = PROFILE) {
  let set: (next: ProfileRecord) => void = () => {};
  function Page() {
    const [profile, setProfile] = useState(initial);
    set = setProfile;
    return (
      <>
        <output data-testid="profile">{JSON.stringify(profile)}</output>
        <MemberProfileSettings
          profile={profile}
          getToken={async () => "t"}
          onSaved={setProfile}
          onMissing={() => {}}
          returnTo="/account"
        />
      </>
    );
  }
  render(<Page />);
  return {
    set: (next: ProfileRecord) => act(() => set(next)),
    profile: () => JSON.parse(screen.getByTestId("profile").textContent ?? "") as ProfileRecord,
  };
}

/** A request answered when the test says so. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve: (value: T) => act(async () => resolve(value)) };
}

const nameField = () => screen.getByLabelText("Display name");
const bioField = () => screen.getByLabelText("Bio (optional)");
const handleField = () => screen.getByLabelText("Instagram username (optional)");
const visibleSwitch = () => screen.getByRole("checkbox", { name: "Show my profile to other members" });
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

describe("member profile settings (/account)", () => {
  it("suggests the browser's saved nickname for the display name, and nothing for the Instagram handle", () => {
    renderSettings();
    expect(screen.getByLabelText("Display name")).toHaveAttribute("autocomplete", "nickname");
    expect(screen.getByLabelText("Instagram username (optional)")).toHaveAttribute("autocomplete", "off");
  });

  it("sits first on the account page in the Your profile card, off by default, with the delete wording updated", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "mia@example.com" })}>
        <AccountContent />
      </FakeAuthProvider>,
    );
    const toggle = await screen.findByRole("checkbox", { name: "Show my profile to other members" });
    const section = screen.getByRole("region", { name: "Your profile" });
    expect(section).toContainElement(toggle);
    expect(section).toHaveAttribute("id", "member-profile");
    expect(toggle).not.toBeChecked();
    expect(screen.getByRole("link", { name: "Organisers you follow" })).toHaveAttribute("href", "/following");
    fireEvent.click(screen.getByRole("button", { name: "Delete your profile" }));
    expect(screen.getByText(/Removes your display name, bio, Instagram and photo/)).toBeVisible();
  });

  it("explains the toggle in words, tied to the checkbox", () => {
    renderSettings();
    const toggle = screen.getByRole("checkbox", { name: "Show my profile to other members" });
    expect(toggle).toHaveAccessibleDescription(
      /^When on, other members .*from Who’s Going lists .*your bio, Instagram, photo and upcoming events\. Your email isn’t shown\.$/,
    );
  });

  it("sends only what changed: visibility, bio, and a handle (a pasted link reduced to the name)", async () => {
    updateMyProfile.mockResolvedValue({ ...PROFILE, profileVisible: true, bio: "Hi", instagramHandle: "mia.t" });
    const { onSaved } = renderSettings();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show my profile to other members" }));
    fireEvent.change(screen.getByLabelText("Bio (optional)"), { target: { value: "  Hi  " } });
    fireEvent.change(screen.getByLabelText("Instagram username (optional)"), {
      target: { value: "https://www.instagram.com/mia.t/" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(updateMyProfile).toHaveBeenCalledWith(
        { profileVisible: true, bio: "Hi", instagramHandle: "mia.t" },
        expect.any(Function),
      ),
    );
    expect(onSaved).toHaveBeenCalled();
    expect(await screen.findByText(/Other members can now open your profile/)).toBeInTheDocument();
  });

  it("clears a bio or handle with null", async () => {
    renderSettings({ ...PROFILE, bio: "Old", instagramHandle: "old" });
    updateMyProfile.mockResolvedValue(PROFILE);
    fireEvent.change(screen.getByLabelText("Bio (optional)"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Instagram username (optional)"), { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateMyProfile).toHaveBeenCalledWith({ bio: null, instagramHandle: null }, expect.any(Function)));
  });

  it("when the profile changes under the form (its recheck, another tab), untouched fields follow it and Save sends only what was edited", async () => {
    updateMyProfile.mockImplementation(async (input: object) => ({ ...PROFILE, displayName: "Mia Tran", ...input }));
    const props = { getToken: vi.fn().mockResolvedValue("t"), onSaved: vi.fn(), onMissing: vi.fn(), returnTo: "/account" };
    const { rerender } = render(<MemberProfileSettings profile={PROFILE} {...props} />);
    fireEvent.change(screen.getByLabelText("Bio (optional)"), { target: { value: "Zines and gigs" } });
    // The page's shared copy is checked again: the name was changed in another tab.
    rerender(<MemberProfileSettings profile={{ ...PROFILE, displayName: "Mia Tran", instagramHandle: "mia.tran" }} {...props} />);
    expect(screen.getByLabelText("Display name")).toHaveValue("Mia Tran");
    expect(screen.getByLabelText("Instagram username (optional)")).toHaveValue("mia.tran");
    expect(screen.getByLabelText("Bio (optional)")).toHaveValue("Zines and gigs");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    // Only the bio: never the old name sent back over the new one.
    await waitFor(() => expect(updateMyProfile).toHaveBeenCalledWith({ bio: "Zines and gigs" }, expect.any(Function)));
  });

  it("a field the person has edited keeps their words when the profile changes under it, and is the one sent", async () => {
    updateMyProfile.mockImplementation(async (input: object) => ({ ...PROFILE, ...input }));
    const props = { getToken: vi.fn().mockResolvedValue("t"), onSaved: vi.fn(), onMissing: vi.fn(), returnTo: "/account" };
    const { rerender } = render(<MemberProfileSettings profile={PROFILE} {...props} />);
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Mimi" } });
    rerender(<MemberProfileSettings profile={{ ...PROFILE, displayName: "Mia Tran", profileVisible: true }} {...props} />);
    expect(screen.getByLabelText("Display name")).toHaveValue("Mimi");
    expect(screen.getByRole("checkbox", { name: "Show my profile to other members" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateMyProfile).toHaveBeenCalledWith({ displayName: "Mimi" }, expect.any(Function)));
  });

  it("counts the name and the bio as 8/40 and 0/200, read out with the field and never as you type", () => {
    renderSettings({ ...PROFILE, displayName: "Mia Osei" });
    const name = screen.getByLabelText("Display name");
    const bio = screen.getByLabelText("Bio (optional)");
    expect(screen.getByText("8/40")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("0/200")).toHaveAttribute("aria-hidden", "true");
    expect(name).toHaveAccessibleDescription("8 of 40 characters");
    expect(bio).toHaveAccessibleDescription("0 of 200 characters");
    expect(screen.getByText("8/40").closest("[aria-live], [role='status']")).toBeNull();
    expect(screen.getByText("0/200").closest("[aria-live], [role='status']")).toBeNull();
    // Code points, as the API counts them: an emoji is one.
    fireEvent.change(bio, { target: { value: "Hi 🎨" } });
    expect(screen.getByText("4/200")).toBeInTheDocument();
    fireEvent.change(name, { target: { value: "Mia Osei-Bah" } });
    expect(screen.getByText("12/40")).toBeInTheDocument();
  });

  it("the bio's count turns red past 200, and Save refuses it, focused, before sending", async () => {
    renderSettings();
    const bio = screen.getByLabelText("Bio (optional)");
    fireEvent.change(bio, { target: { value: "x".repeat(200) } });
    expect(screen.getByText("200/200").closest("p")).not.toHaveClass("text-danger");
    fireEvent.change(bio, { target: { value: "x".repeat(201) } });
    expect(screen.getByText("201/200").closest("p")).toHaveClass("text-danger");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bio).toHaveFocus());
    expect(bio).toHaveAttribute("aria-invalid", "true");
    expect(bio).toHaveAccessibleDescription(/Your bio must be 200 characters or fewer\./);
    expect(updateMyProfile).not.toHaveBeenCalled();
  });

  it("the bio's count leaves out the spaces and new lines around it, as Save does", () => {
    renderSettings();
    type(bioField(), `${"x".repeat(200)}\n`);
    expect(screen.getByText("200/200").closest("p")).not.toHaveClass("text-danger");
    expect(bioField()).toHaveAccessibleDescription("200 of 200 characters");
  });

  it("puts the API's field error on its field (focused)", async () => {
    updateMyProfile.mockRejectedValue(
      new ApiError(400, "Fix the highlighted fields.", { instagramHandle: "That isn't an Instagram username." }),
    );
    renderSettings();
    const handle = screen.getByLabelText("Instagram username (optional)");
    fireEvent.change(handle, { target: { value: "no spaces allowed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(handle).toHaveFocus());
    expect(handle).toHaveAccessibleDescription(/That isn't an Instagram username\./);
    // Edited, the field's old error goes: it was about what was sent.
    fireEvent.change(handle, { target: { value: "mia" } });
    expect(handle).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByText(/That isn't an Instagram username\./)).toBeNull();
  });

  it("draws the @ in the Instagram field: not in its name or its value, and a pasted @name or link loses it", async () => {
    updateMyProfile.mockImplementation(async (input: object) => ({ ...PROFILE, ...input }));
    renderSettings();
    const handle = screen.getByLabelText("Instagram username (optional)");
    expect(handle).toHaveAccessibleName("Instagram username (optional)");
    expect(handle).toHaveValue("");
    expect(handle).toHaveAttribute("placeholder", "username");
    const prefix = document.querySelector("[data-handle-prefix]");
    expect(prefix).toHaveTextContent(/^@$/);
    expect(prefix).toHaveAttribute("aria-hidden", "true");

    // Tidied once the field is left, so the @ isn't shown twice.
    fireEvent.change(handle, { target: { value: " @mia.t " } });
    fireEvent.blur(handle);
    expect(handle).toHaveValue("mia.t");
    fireEvent.change(handle, { target: { value: "instagram.com/mia.osei?igsh=1" } });
    fireEvent.blur(handle);
    expect(handle).toHaveValue("mia.osei");
    // Something that isn't a username is left for the API to answer.
    fireEvent.change(handle, { target: { value: "@@mia" } });
    fireEvent.blur(handle);
    expect(handle).toHaveValue("@@mia");
    fireEvent.change(handle, { target: { value: "@" } });
    fireEvent.blur(handle);
    expect(handle).toHaveValue("@");

    // Sent without the @ even when the field was never left (Enter).
    fireEvent.change(handle, { target: { value: "@mia.t" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateMyProfile).toHaveBeenCalledWith({ instagramHandle: "mia.t" }, expect.any(Function)));
  });

  describe("Save changes is off until something would be sent", () => {
    const SAVED: ProfileRecord = { ...PROFILE, bio: "Zines", instagramHandle: "mia.t" };
    const save = () => screen.getByRole("button", { name: "Save changes" });
    const isOff = () => save().getAttribute("aria-disabled") === "true";

    it("off at first: pressing it or submitting the form sends nothing", () => {
      renderSettings(SAVED);
      expect(isOff()).toBe(true);
      fireEvent.click(save());
      fireEvent.submit(screen.getByRole("form", { name: "Your profile" }));
      expect(updateMyProfile).not.toHaveBeenCalled();
      expect(screen.queryByText(/^Saved/)).toBeNull();
    });

    it.each([
      ["Display name", "Mia Osei", "Mia T."],
      ["Bio (optional)", "Zines and gigs", "Zines"],
      ["Instagram username (optional)", "mia.osei", "mia.t"],
    ])("%s: on when it changes, off again when that's undone", (label, next, before) => {
      renderSettings(SAVED);
      const field = screen.getByLabelText(label);
      fireEvent.change(field, { target: { value: next } });
      expect(isOff()).toBe(false);
      fireEvent.change(field, { target: { value: before } });
      expect(isOff()).toBe(true);
      // Emptied is a change too (the name's is then refused, with its error).
      fireEvent.change(field, { target: { value: "" } });
      expect(isOff()).toBe(false);
    });

    it("the visibility switch turns it on, and back off", () => {
      renderSettings(SAVED);
      const toggle = screen.getByRole("checkbox", { name: "Show my profile to other members" });
      fireEvent.click(toggle);
      expect(isOff()).toBe(false);
      fireEvent.click(toggle);
      expect(isOff()).toBe(true);
    });

    it("spaces around the words, and the same name as @name or a link, aren't changes", () => {
      renderSettings(SAVED);
      fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "  Mia T. " } });
      fireEvent.change(screen.getByLabelText("Bio (optional)"), { target: { value: "Zines\n " } });
      const handle = screen.getByLabelText("Instagram username (optional)");
      fireEvent.change(handle, { target: { value: "@mia.t" } });
      expect(isOff()).toBe(true);
      fireEvent.change(handle, { target: { value: "https://www.instagram.com/mia.t/" } });
      expect(isOff()).toBe(true);
    });

    it("spaces alone in an empty bio aren't a change", () => {
      renderSettings();
      fireEvent.change(screen.getByLabelText("Bio (optional)"), { target: { value: "   " } });
      expect(isOff()).toBe(true);
    });

    it("off again once it's saved, with focus still on it", async () => {
      updateMyProfile.mockImplementation(async (input: object) => ({ ...SAVED, ...input }));
      renderLive(SAVED);
      fireEvent.change(screen.getByLabelText("Bio (optional)"), { target: { value: "Gigs" } });
      save().focus();
      fireEvent.click(save());
      expect(await screen.findByText(/^Saved\./)).toBeInTheDocument();
      expect(isOff()).toBe(true);
      expect(save()).toHaveFocus();
      expect(save()).not.toBeDisabled(); // `disabled` would drop focus to the page
    });

    it("a failed save keeps the edits and stays on, to try again; undoing the edit takes the failure away", async () => {
      updateMyProfile.mockRejectedValue(new ApiError(500, "boom"));
      renderSettings(SAVED);
      const bio = screen.getByLabelText("Bio (optional)");
      fireEvent.change(bio, { target: { value: "Gigs" } });
      fireEvent.click(save());
      expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t save your profile. Try again.");
      expect(bio).toHaveValue("Gigs");
      expect(isOff()).toBe(false);
      fireEvent.click(save());
      await waitFor(() => expect(updateMyProfile).toHaveBeenCalledTimes(2));
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      fireEvent.change(bio, { target: { value: "Zines" } });
      expect(screen.queryByRole("alert")).toBeNull();
      expect(isOff()).toBe(true);
    });
  });

  describe("while a save is on its way", () => {
    const SAVED: ProfileRecord = { ...PROFILE, bio: "Zines", instagramHandle: "mia.t" };
    const press = () => fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const isOff = () => screen.getByRole("button", { name: "Save changes" }).getAttribute("aria-disabled") === "true";

    it("what's typed or switched meanwhile stays, and can be saved next", async () => {
      const reply = deferred<ProfileRecord>();
      updateMyProfile.mockReturnValueOnce(reply.promise);
      const page = renderLive(SAVED);
      type(nameField(), "Mia Osei");
      type(bioField(), "Gigs");
      fireEvent.click(visibleSwitch());
      press();
      type(bioField(), "Gigs and zines");
      type(handleField(), "mia.osei");
      fireEvent.click(visibleSwitch());
      await reply.resolve({ ...SAVED, displayName: "Mia Osei", bio: "Gigs", profileVisible: true });

      expect(page.profile()).toMatchObject({ displayName: "Mia Osei", bio: "Gigs", profileVisible: true });
      expect(nameField()).toHaveValue("Mia Osei");
      expect(bioField()).toHaveValue("Gigs and zines");
      expect(handleField()).toHaveValue("mia.osei");
      expect(visibleSwitch()).not.toBeChecked();

      updateMyProfile.mockImplementation(async (input: object) => ({ ...page.profile(), ...input }));
      press();
      await waitFor(() =>
        expect(updateMyProfile).toHaveBeenLastCalledWith(
          { bio: "Gigs and zines", instagramHandle: "mia.osei", profileVisible: false },
          expect.any(Function),
        ),
      );
    });

    it("a field put back to what it was before the save stays that way", async () => {
      const reply = deferred<ProfileRecord>();
      updateMyProfile.mockReturnValueOnce(reply.promise);
      renderLive(SAVED);
      type(bioField(), "Gigs");
      press();
      type(bioField(), "Zines");
      await reply.resolve({ ...SAVED, bio: "Gigs" });
      expect(bioField()).toHaveValue("Zines");
      expect(isOff()).toBe(false);
    });

    it("a reply that differs from what was typed is what the fields show", async () => {
      const reply = deferred<ProfileRecord>();
      updateMyProfile.mockReturnValueOnce(reply.promise);
      renderLive(SAVED);
      type(nameField(), "  Mia   Osei ");
      type(bioField(), "Gigs\n\n\n\nzines ");
      type(handleField(), "@Mia.Osei");
      press();
      // Left mid-save, the field is tidied: still what was sent.
      fireEvent.blur(handleField());
      // The name was sent; another tab had changed the visibility.
      await reply.resolve({ ...SAVED, displayName: "Mia Osei", bio: "Gigs\n\nzines", instagramHandle: "mia.osei", profileVisible: true });
      expect(nameField()).toHaveValue("Mia Osei");
      expect(bioField()).toHaveValue("Gigs\n\nzines");
      expect(handleField()).toHaveValue("mia.osei");
      expect(visibleSwitch()).toBeChecked();
      expect(isOff()).toBe(true);
    });

    it("a recheck that lands first, with the old words, doesn't undo them; a failed save still keeps them", async () => {
      let fail: (err: Error) => void = () => {};
      updateMyProfile.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
      const page = renderLive(SAVED);
      type(bioField(), "Gigs");
      press();
      page.set({ ...SAVED, displayName: "Mia Tran" });
      expect(bioField()).toHaveValue("Gigs");
      expect(nameField()).toHaveValue("Mia Tran");
      await act(async () => fail(new ApiError(500, "boom")));
      page.set({ ...SAVED, displayName: "Mia Tran" });
      expect(bioField()).toHaveValue("Gigs");
      expect(isOff()).toBe(false);
    });

    it("a photo saved meanwhile isn't undone by the reply", async () => {
      const reply = deferred<ProfileRecord>();
      updateMyProfile.mockReturnValueOnce(reply.promise);
      const page = renderLive(SAVED);
      type(bioField(), "Gigs");
      press();
      page.set({ ...SAVED, hasAvatar: true, avatarUrl: "/api/profiles/me/avatar?v=2" });
      await reply.resolve({ ...SAVED, bio: "Gigs" });
      expect(page.profile()).toMatchObject({ bio: "Gigs", hasAvatar: true, avatarUrl: "/api/profiles/me/avatar?v=2" });
    });
  });

  it("spaces around the words aren't an edit: the field follows a change made in another tab, and Save stays off", () => {
    const saved = { ...PROFILE, bio: "Zines", instagramHandle: "mia.t" };
    const page = renderLive(saved);
    type(nameField(), " Mia T.");
    type(bioField(), "Zines ");
    type(handleField(), "@mia.t");
    // Checked again with nothing new: the space being typed isn't taken away.
    page.set({ ...saved });
    expect(bioField()).toHaveValue("Zines ");
    page.set({ ...saved, displayName: "Mia Tran", bio: "Gigs", instagramHandle: "mia.tran" });
    expect(nameField()).toHaveValue("Mia Tran");
    expect(bioField()).toHaveValue("Gigs");
    expect(handleField()).toHaveValue("mia.tran");
    expect(screen.getByRole("button", { name: "Save changes" })).toHaveAttribute("aria-disabled", "true");
  });

  it("says why it can't save (403 unverified), as an alert", async () => {
    updateMyProfile.mockRejectedValue(new ApiError(403, "Verify your email address first."));
    renderSettings();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show my profile to other members" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Verify your email address first.");
  });

  it("a suspended profile can't be changed", () => {
    renderSettings({ ...PROFILE, suspended: true });
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByText(/Suspended profiles can’t be changed/)).toBeInTheDocument();
  });

  it("links to the profile as members see it once it's visible", () => {
    renderSettings({ ...PROFILE, profileVisible: true });
    expect(screen.getByRole("link", { name: "See your profile as members see it" })).toHaveAttribute("href", "/members/pid-1");
  });

  it("leaves that link out where the page has its own (showMemberPageLink false, /profile)", () => {
    render(
      <MemberProfileSettings
        profile={{ ...PROFILE, profileVisible: true }}
        getToken={vi.fn().mockResolvedValue("t")}
        onSaved={vi.fn()}
        onMissing={vi.fn()}
        returnTo="/profile"
        showMemberPageLink={false}
      />,
    );
    expect(screen.getByRole("form", { name: "Your profile" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "See your profile as members see it" })).toBeNull();
  });
});

describe("profile photo", () => {
  function pick(file: File) {
    fireEvent.change(screen.getByLabelText(/Photo \(optional\)/), { target: { files: [file] } });
  }

  it("checks type and size before sending anything", () => {
    expect(avatarFileError(new File(["x"], "a.gif", { type: "image/gif" }))).toBe("Choose a JPEG, PNG or WebP photo.");
    const big = new File(["x"], "a.jpg", { type: "image/jpeg" });
    Object.defineProperty(big, "size", { value: 5 * 1024 * 1024 + 1 });
    expect(avatarFileError(big)).toMatch(/over 5 MB/);
    expect(avatarFileError(new File(["x"], "a.webp", { type: "image/webp" }))).toBeNull();

    renderSettings();
    pick(new File(["x"], "a.heic", { type: "image/heic" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a JPEG, PNG or WebP photo.");
    expect(uploadMyAvatar).not.toHaveBeenCalled();
  });

  it("the picker is a real file input, named and described, behind the words Change photo (with or without a photo yet)", () => {
    renderSettings();
    const input = screen.getByLabelText(/Photo \(optional\)/);
    expect(input).toHaveAttribute("type", "file");
    expect(input).toHaveAttribute("accept", "image/jpeg,image/png,image/webp");
    expect(input).toHaveAccessibleName("Photo (optional) Change photo");
    expect(input).toHaveAccessibleDescription("JPEG, PNG or WebP · Max 5 MB. Camera and location data removed.");
    expect(screen.getByText("Change photo").closest("label")).toHaveAttribute("for", input.id);
    expect(screen.queryByRole("button", { name: "Remove photo" })).toBeNull();
  });

  it("previews the chosen photo while it uploads, says so, then saves", async () => {
    let resolve: (p: ProfileRecord) => void = () => {};
    uploadMyAvatar.mockReturnValue(new Promise<ProfileRecord>((r) => (resolve = r)));
    const page = renderLive();
    const file = new File(["x"], "me.jpg", { type: "image/jpeg" });
    pick(file);
    expect(uploadMyAvatar).toHaveBeenCalledWith(file, expect.any(Function));
    expect(screen.getByRole("img", { name: "Your new photo, uploading" })).toHaveAttribute("src", "blob:1");
    expect(screen.getAllByRole("status").some((s) => s.textContent === "Uploading your photo…")).toBe(true);
    resolve({ ...PROFILE, hasAvatar: true, avatarUrl: "/api/profiles/me/avatar?v=2" });
    await waitFor(() => expect(page.profile()).toMatchObject({ hasAvatar: true, avatarUrl: "/api/profiles/me/avatar?v=2" }));
    expect(screen.getAllByRole("status").some((s) => s.textContent === "Photo saved.")).toBe(true);
    // The preview is revoked by an effect cleanup after the busy state clears, a render after onSaved.
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:1"));
  });

  it("on Settings, a photo upload's expired session offers Sign in back to the card (/account#member-profile)", async () => {
    getMyProfile.mockResolvedValue(PROFILE);
    uploadMyAvatar.mockRejectedValue(new SessionExpiredError());
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "mia@example.com" })}>
        <AccountContent />
      </FakeAuthProvider>,
    );
    await screen.findByRole("form", { name: "Your profile" });
    pick(new File(["x"], "me.png", { type: "image/png" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Your session has expired.");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login?next=%2Faccount%23member-profile",
    );
  });

  it("explains a refused upload (413)", async () => {
    uploadMyAvatar.mockRejectedValue(new ApiError(413, "Too large."));
    renderSettings();
    pick(new File(["x"], "me.png", { type: "image/png" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That photo is over 5 MB.");
  });

  it("shows the saved photo (fetched with the token) and removes it", async () => {
    deleteMyAvatar.mockResolvedValue(undefined);
    const page = renderLive({ ...PROFILE, hasAvatar: true, avatarUrl: "/api/profiles/me/avatar?v=1" });
    expect(await screen.findByRole("img", { name: "Your profile photo" })).toHaveAttribute("src", "blob:1");
    expect(screen.getByLabelText(/Photo \(optional\)/)).toHaveAccessibleName("Photo (optional) Change photo");
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    await waitFor(() => expect(deleteMyAvatar).toHaveBeenCalled());
    await waitFor(() => expect(page.profile().hasAvatar).toBe(false));
    expect(page.profile().avatarUrl).toBeUndefined();
    expect(screen.getAllByRole("status").some((s) => s.textContent === "Photo removed.")).toBe(true);
    // Remove goes with the photo, so focus moves to the picker.
    expect(screen.getByLabelText(/Photo \(optional\)/)).toHaveFocus();
  });

  it("a name saved while the photo is being removed, or uploaded, stays", async () => {
    const removed = deferred<void>();
    deleteMyAvatar.mockReturnValue(removed.promise);
    const withPhoto = { ...PROFILE, hasAvatar: true, avatarUrl: "/api/profiles/me/avatar?v=1" };
    const page = renderLive(withPhoto);
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    page.set({ ...withPhoto, displayName: "Mia Osei" });
    await removed.resolve();
    expect(page.profile()).toMatchObject({ displayName: "Mia Osei", hasAvatar: false });

    const uploaded = deferred<ProfileRecord>();
    uploadMyAvatar.mockReturnValue(uploaded.promise);
    pick(new File(["x"], "me.jpg", { type: "image/jpeg" }));
    page.set({ ...page.profile(), displayName: "Mia Tran" });
    // Answered from before the rename.
    await uploaded.resolve({ ...PROFILE, displayName: "Mia Osei", hasAvatar: true, avatarUrl: "/api/profiles/me/avatar?v=2" });
    expect(page.profile()).toMatchObject({ displayName: "Mia Tran", hasAvatar: true, avatarUrl: "/api/profiles/me/avatar?v=2" });
    expect(nameField()).toHaveValue("Mia Tran");
  });
});
