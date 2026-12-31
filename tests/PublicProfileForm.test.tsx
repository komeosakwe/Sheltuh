// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicProfileForm from "@/components/dashboard/PublicProfileForm";
import PublicProfilePanel from "@/components/dashboard/PublicProfilePanel";
import { ApiError } from "@/lib/api/client";
import type { OrganiserRecord } from "@/lib/api/types";
import { SessionExpiredError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { callsTokenFirst, fakeAuthValue, FakeAuthProvider, switchableSession } from "./test-utils/fakeAuth";

const updateOrganiserProfile = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));

vi.mock("@/lib/api/organisers", () => ({
  updateOrganiserProfile: (...args: unknown[]) => updateOrganiserProfile(...args),
  // The panel's cover, logo and categories fields (tested in their own files); never called here.
  uploadOrganiserLogo: vi.fn(),
  deleteOrganiserLogo: vi.fn(),
  uploadOrganiserCover: vi.fn(),
  deleteOrganiserCover: vi.fn(),
  setOrganiserTags: vi.fn(),
  // The Notifications card (tests/SaleEmailsCard.test.tsx): not offered here.
  getSaleEmails: vi.fn().mockResolvedValue({ available: false, enabled: false }),
  setSaleEmails: vi.fn(),
}));

let organiserState: { loading: boolean; organiser: OrganiserRecord | null; error: string | null };
const announceOrganiserChange = vi.fn();
vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ ...organiserState, refetch: vi.fn() }),
  announceOrganiserChange: (...args: unknown[]) => announceOrganiserChange(...args),
}));

const RECORD: OrganiserRecord = {
  ownerUserId: "user-1",
  organiserId: "org-1",
  displayName: "Northside Noise",
  contactEmail: "org@example.com",
  description: "Loud nights in small rooms.",
  categories: ["live-music"],
  websiteUrl: "https://northside.example",
  instagramHandle: "northside.noise",
  tiktokHandle: "northside_noise",
  status: "approved",
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
};

afterEach(cleanup);
beforeEach(() => {
  updateOrganiserProfile.mockReset();
  announceOrganiserChange.mockReset();
  organiserState = { loading: false, organiser: RECORD, error: null };
});

function renderForm(record: OrganiserRecord = RECORD) {
  render(
    <FakeAuthProvider value={fakeAuthValue()}>
      <PublicProfileForm organiser={record} />
    </FakeAuthProvider>,
  );
}

function save() {
  fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
}

function describedBy(element: HTMLElement): string {
  const ids = element.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" | ");
}

describe("PublicProfileForm", () => {
  it("suggests the browser's saved website, and nothing for the bio or handles", () => {
    renderForm();
    const website = screen.getByLabelText("Website (optional)");
    expect(website).toHaveAttribute("type", "url");
    expect(website).toHaveAttribute("autocomplete", "url");
    expect(website).toHaveAttribute("inputmode", "url");
    expect(screen.getByLabelText("Instagram username")).toHaveAttribute("autocomplete", "off");
  });

  it("starts from the saved profile", () => {
    renderForm();
    expect(screen.getByLabelText("Bio (required)")).toHaveValue("Loud nights in small rooms.");
    expect(screen.getByLabelText("Website (optional)")).toHaveValue("https://northside.example");
    expect(screen.getByLabelText("Instagram username")).toHaveValue("northside.noise");
    expect(screen.getByLabelText("TikTok username")).toHaveValue("northside_noise");
    expect(screen.getByLabelText("Facebook page")).toHaveValue("");
    expect(screen.getByLabelText("X username")).toHaveValue("");
    expect(screen.getByLabelText("X username")).not.toHaveAttribute("aria-describedby");
    // The count shows only near the limit (200 left or fewer).
    expect(describedBy(screen.getByLabelText("Bio (required)"))).not.toContain("characters left");
    expect(screen.queryByText(/characters left/)).toBeNull();
  });

  it("flags an empty bio and a website without https://, focusing the first, without saving", async () => {
    renderForm();
    fireEvent.change(screen.getByLabelText("Bio (required)"), { target: { value: "   " } });
    fireEvent.change(screen.getByLabelText("Website (optional)"), { target: { value: "northside.example" } });
    save();

    const bio = screen.getByLabelText("Bio (required)");
    await waitFor(() => expect(bio).toHaveFocus());
    expect(bio).toHaveAttribute("aria-invalid", "true");
    expect(describedBy(bio)).toContain("Enter a bio.");
    const website = screen.getByLabelText("Website (optional)");
    expect(website).toHaveAttribute("aria-invalid", "true");
    expect(describedBy(website)).toContain("Enter a valid URL, including https://");
    expect(screen.getByRole("alert")).toHaveTextContent("Please fix the highlighted fields.");
    expect(updateOrganiserProfile).not.toHaveBeenCalled();
  });

  it("counts the bio down and refuses one over 2,000 characters", () => {
    renderForm();
    const bio = screen.getByLabelText("Bio (required)");
    fireEvent.change(bio, { target: { value: "a".repeat(2001) } });
    expect(describedBy(bio)).toContain("1 character too many");
    save();
    expect(describedBy(bio)).toContain("Your bio must be 2,000 characters or fewer.");
    expect(updateOrganiserProfile).not.toHaveBeenCalled();
  });

  it("sends only what changed, shows the stored values and announces success", async () => {
    let resolve: (record: OrganiserRecord) => void = () => {};
    updateOrganiserProfile.mockReturnValue(new Promise<OrganiserRecord>((r) => (resolve = r)));
    renderForm();

    fireEvent.change(screen.getByLabelText("Bio (required)"), { target: { value: "  New bio.  " } });
    fireEvent.change(screen.getByLabelText("X username"), { target: { value: " @nsnoise " } });
    save();

    expect(updateOrganiserProfile).toHaveBeenCalledTimes(1);
    expect(updateOrganiserProfile.mock.calls[0][0]).toEqual({ description: "New bio.", xHandle: "@nsnoise" });
    // Sent with the owner's token (the fake session's own).
    await expect(updateOrganiserProfile.mock.calls[0][1]()).resolves.toBe("fake-access-token");
    const busy = screen.getByRole("button", { name: "Saving…" });
    expect(busy).toHaveAttribute("aria-disabled", "true");

    expect(announceOrganiserChange).not.toHaveBeenCalled();
    resolve({ ...RECORD, description: "New bio.", xHandle: "nsnoise" });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Profile saved."));
    // The dashboard's sidebar and rail (their own useOrganiser) take the saved record.
    expect(announceOrganiserChange).toHaveBeenCalledWith({ ...RECORD, description: "New bio.", xHandle: "nsnoise" });
    expect(screen.getByLabelText("X username")).toHaveValue("nsnoise");
    expect(screen.getByRole("button", { name: "Save profile" })).not.toHaveAttribute("aria-disabled");
  });

  it("clears a website and handles that are emptied (sent as null)", async () => {
    updateOrganiserProfile.mockResolvedValue({ ...RECORD, websiteUrl: undefined, tiktokHandle: undefined });
    renderForm();

    fireEvent.change(screen.getByLabelText("Website (optional)"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("TikTok username"), { target: { value: "  " } });
    save();

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Profile saved."));
    expect(updateOrganiserProfile.mock.calls[0][0]).toEqual({ websiteUrl: null, tiktokHandle: null });
    expect(screen.getByLabelText("TikTok username")).toHaveValue("");
  });

  it("doesn't call the API when nothing changed, and says so again on every press", async () => {
    renderForm();
    const status = screen.getByRole("status");
    save();
    await waitFor(() => expect(status).toHaveTextContent("No changes to save."));
    expect(updateOrganiserProfile).not.toHaveBeenCalled();

    // A live region only speaks when its text changes: a second press empties
    // it first, then fills it again, so it's heard again.
    save();
    expect(status).toBeEmptyDOMElement();
    await waitFor(() => expect(status).toHaveTextContent("No changes to save."));
    expect(screen.getByRole("status")).toBe(status); // the same region throughout
  });

  it("drops a pending 'No changes' message once something is edited", async () => {
    vi.useFakeTimers();
    try {
      renderForm();
      save();
      await act(async () => {
        await vi.runAllTimersAsync();
      });
      expect(screen.getByRole("status")).toHaveTextContent("No changes to save.");

      save();
      fireEvent.change(screen.getByLabelText("Bio (required)"), { target: { value: "Edited." } });
      await act(async () => {
        await vi.runAllTimersAsync();
      });
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the status region in the page (never display:none) while it's empty", () => {
    renderForm();
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    expect(status.className).not.toMatch(/(^|\s)(empty:)?hidden(\s|$)/);
    expect(status).toHaveClass("empty:sr-only");
  });

  it("groups the eight social fields under a 'Social links' heading, each with its short hint", () => {
    renderForm();
    const group = screen.getByRole("group", { name: "Social links" });
    const hints: Record<string, string> = {
      Spotify: "Paste your Spotify artist, podcast or profile link.",
      SoundCloud: "Your name after soundcloud.com/, or paste your link.",
      YouTube: "Your @handle, or paste your channel link.",
      LinkedIn: "Paste your LinkedIn profile or company page link.",
    };
    for (const label of ["Instagram username", "TikTok username", "Facebook page", "X username", ...Object.keys(hints)]) {
      expect(group).toContainElement(screen.getByLabelText(label));
    }
    for (const [label, hint] of Object.entries(hints)) {
      expect(describedBy(screen.getByLabelText(label))).toContain(hint);
    }
  });

  it("sends a pasted Spotify, SoundCloud, YouTube and LinkedIn link as the small value the API stores", async () => {
    updateOrganiserProfile.mockResolvedValue(RECORD);
    renderForm();
    const paste = (label: string, text: string) => {
      const input = screen.getByLabelText(label) as HTMLInputElement;
      input.select();
      fireEvent.paste(input, { clipboardData: { getData: () => text } });
    };
    paste("Spotify", "https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb?si=abc");
    paste("SoundCloud", "https://soundcloud.com/northside-noise");
    paste("YouTube", "https://www.youtube.com/@northsidenoise");
    paste("LinkedIn", "https://www.linkedin.com/company/northside-noise/");
    expect(screen.getByLabelText("Spotify")).toHaveValue("artist/4Z8W4fKeB5YxbusRsdQVPb");
    expect(screen.getByLabelText("LinkedIn")).toHaveValue("company/northside-noise");
    save();
    await waitFor(() => expect(updateOrganiserProfile).toHaveBeenCalledTimes(1));
    expect(updateOrganiserProfile.mock.calls[0][0]).toMatchObject({
      spotifyPath: "artist/4Z8W4fKeB5YxbusRsdQVPb",
      soundcloudHandle: "northside-noise",
      youtubeChannel: "@northsidenoise",
      linkedinPath: "company/northside-noise",
    });
  });

  it("marks the bio as required in its label", () => {
    renderForm();
    expect(screen.getByLabelText("Bio (required)")).toBeInTheDocument();
  });

  it("gives no hint where the @ prefix says what to type, and keeps the others' hints", () => {
    renderForm();
    for (const label of ["Instagram username", "TikTok username", "X username"]) {
      expect(screen.getByLabelText(label)).not.toHaveAttribute("aria-describedby");
    }
    expect(screen.queryByText(/Without the @/)).not.toBeInTheDocument();
    expect(describedBy(screen.getByLabelText("Facebook page"))).toBe("Letters, numbers and ., 5 to 50.");
  });

  it("shows the server's field errors on their fields and keeps what was typed", async () => {
    updateOrganiserProfile.mockRejectedValue(
      new ApiError(400, "Please fix the highlighted fields.", {
        instagramHandle: "Enter just your Instagram username: up to 30 letters, numbers, full stops or underscores.",
      }),
    );
    renderForm();
    const instagram = screen.getByLabelText("Instagram username");
    fireEvent.change(instagram, { target: { value: "northside noise" } });
    save();

    await waitFor(() => expect(instagram).toHaveFocus());
    expect(instagram).toHaveAttribute("aria-invalid", "true");
    // Without a hint, the error alone describes the field, and it states the rule.
    expect(describedBy(instagram)).toBe(
      "Enter just your Instagram username: up to 30 letters, numbers, full stops or underscores.",
    );
    expect(instagram).toHaveValue("northside noise");
    expect(screen.getByRole("alert")).toHaveTextContent("Please fix the highlighted fields.");
    expect(screen.getByLabelText("Bio (required)")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("shows other failures", async () => {
    updateOrganiserProfile.mockRejectedValue(new ApiError(409, "Your organiser status changed — refresh and try again."));
    renderForm();
    fireEvent.change(screen.getByLabelText("Bio (required)"), { target: { value: "Changed." } });
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent("Your organiser status changed");
    expect(announceOrganiserChange).not.toHaveBeenCalled();
  });
});

describe("PublicProfileForm — bold, italic and underline in the bio", () => {
  it("has the toolbar and its hint, formats the selection, offers a preview, and saves the markers", async () => {
    updateOrganiserProfile.mockResolvedValue({ ...RECORD, description: "Loud nights in **small** rooms." });
    renderForm();
    const bio = screen.getByLabelText("Bio (required)") as HTMLTextAreaElement;
    expect(describedBy(bio)).toContain(
      "Select words, then choose Bold, Italic or Underline (Ctrl+B, I, U). Stars and underscores in the text set the style.",
    );
    const group = screen.getByRole("group", { name: "Format text" });
    expect(within(group).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Bold", "Italic", "Underline"]);
    // No preview until something is formatted.
    expect(screen.queryByRole("button", { name: "Show preview" })).toBeNull();

    bio.setSelectionRange(15, 20);
    fireEvent.click(within(group).getByRole("button", { name: "Bold" }));
    expect(bio).toHaveValue("Loud nights in **small** rooms.");
    expect(screen.getByText("Bold on")).toBeInTheDocument();
    // Markers count towards the 2,000 characters, as the database counts them (the count shows from 200 left).
    expect(describedBy(bio)).not.toContain("characters left");
    fireEvent.change(bio, { target: { value: `${"a".repeat(1795)} **b**` } });
    expect(describedBy(bio)).toContain("199 characters left");
    fireEvent.change(bio, { target: { value: "Loud nights in **small** rooms." } });

    // The preview is closed until asked for, so it never pushes the rest of the form down.
    const show = screen.getByRole("button", { name: "Show preview" });
    expect(show).toHaveAttribute("aria-expanded", "false");
    expect(show).toHaveClass("min-h-11");
    const preview = document.querySelector("[data-bio-preview]");
    expect(preview).not.toBeVisible();
    fireEvent.click(show);
    expect(screen.getByRole("button", { name: "Hide preview" })).toHaveAttribute("aria-expanded", "true");
    expect(preview).toBeVisible();
    expect(preview?.querySelector("strong")).toHaveTextContent("small");

    save();
    await waitFor(() => expect(updateOrganiserProfile).toHaveBeenCalledTimes(1));
    expect(updateOrganiserProfile.mock.calls[0][0]).toEqual({ description: "Loud nights in **small** rooms." });
  });

  it("shows the bio's error straight under the field, before the hint, the count and the preview", () => {
    renderForm({ ...RECORD, description: "**Loud** nights." });
    const bio = screen.getByLabelText("Bio (required)");
    fireEvent.change(bio, { target: { value: "   " } });
    save();
    const error = screen.getByText("Enter a bio.");
    expect(bio.nextElementSibling).toBe(error);
  });

  it("formats with Ctrl+B, I and U in the bio", () => {
    renderForm();
    const bio = screen.getByLabelText("Bio (required)") as HTMLTextAreaElement;
    bio.setSelectionRange(0, 4);
    expect(fireEvent.keyDown(bio, { key: "u", ctrlKey: true })).toBe(false);
    expect(bio).toHaveValue("__Loud__ nights in small rooms.");
  });
});

describe("PublicProfileForm — website rule", () => {
  const SECURE = "Use your site's secure address, starting with https://";

  it.each([
    ["http://northside.example/new", SECURE],
    ["https://bank.example@evil.example", "Enter the address without a username or password."],
  ])("refuses a new website %s, focusing it, without saving", async (value, message) => {
    renderForm();
    const website = screen.getByLabelText("Website (optional)");
    fireEvent.change(website, { target: { value } });
    save();
    await waitFor(() => expect(website).toHaveFocus());
    expect(website).toHaveAttribute("aria-invalid", "true");
    expect(website).toHaveAccessibleDescription(message);
    expect(updateOrganiserProfile).not.toHaveBeenCalled();
  });

  it("leaves a stored http:// website alone when it isn't changed, saving the rest", async () => {
    updateOrganiserProfile.mockResolvedValue({ ...RECORD, websiteUrl: "http://old.example", description: "New." });
    renderForm({ ...RECORD, websiteUrl: "http://old.example" });
    fireEvent.change(screen.getByLabelText("Bio (required)"), { target: { value: "New." } });
    save();
    await waitFor(() => expect(updateOrganiserProfile).toHaveBeenCalledTimes(1));
    expect(updateOrganiserProfile.mock.calls[0][0]).toEqual({ description: "New." });
    expect(screen.getByLabelText("Website (optional)")).not.toHaveAttribute("aria-invalid");
  });

  it("refuses a stored http:// website once it's edited (still http://)", async () => {
    renderForm({ ...RECORD, websiteUrl: "http://old.example" });
    const website = screen.getByLabelText("Website (optional)");
    fireEvent.change(website, { target: { value: "http://old.example/about" } });
    save();
    await waitFor(() => expect(website).toHaveFocus());
    expect(website).toHaveAccessibleDescription(SECURE);
    expect(updateOrganiserProfile).not.toHaveBeenCalled();
  });

  it("accepts the https:// version of a stored http:// website", async () => {
    updateOrganiserProfile.mockResolvedValue({ ...RECORD, websiteUrl: "https://old.example" });
    renderForm({ ...RECORD, websiteUrl: "http://old.example" });
    fireEvent.change(screen.getByLabelText("Website (optional)"), { target: { value: "https://old.example" } });
    save();
    await waitFor(() => expect(updateOrganiserProfile).toHaveBeenCalledTimes(1));
    expect(updateOrganiserProfile.mock.calls[0][0]).toEqual({ websiteUrl: "https://old.example" });
  });

  it("shows the server's website error on the field", async () => {
    updateOrganiserProfile.mockRejectedValue(
      new ApiError(400, "Please fix the highlighted fields.", { websiteUrl: SECURE }),
    );
    renderForm();
    const website = screen.getByLabelText("Website (optional)");
    fireEvent.change(website, { target: { value: "https://northside.example/new" } });
    save();
    await waitFor(() => expect(website).toHaveFocus());
    expect(website).toHaveAttribute("aria-invalid", "true");
    expect(website).toHaveAccessibleDescription(SECURE);
    expect(website).toHaveValue("https://northside.example/new");
  });
});

describe("PublicProfilePanel", () => {
  function renderPanel() {
    render(
      <FakeAuthProvider value={fakeAuthValue()}>
        <PublicProfilePanel />
      </FakeAuthProvider>,
    );
  }

  it("is Latte's Settings (434:7610): Organiser profile and Team, then Sign-in and how to close the account", () => {
    renderPanel();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Organiser profile", "Team", "Sign-in", "Public profile"]);

    const profile = screen.getByRole("region", { name: "Organiser profile" });
    // The name is shown but changed by support (the API refuses a new name).
    const name = within(profile).getByLabelText("Name");
    expect(name).toHaveValue("Northside Noise");
    expect(name).toHaveAttribute("readonly");
    expect(name).toHaveAccessibleDescription("To change your name, contact email or event categories, email support@sheltuh.com.au.");
    expect(within(profile).getByLabelText("About")).toHaveValue("Loud nights in small rooms.");
    expect(within(profile).getByRole("button", { name: "Save changes" })).toBeInTheDocument();
    // Nothing behind them yet: no Handle field, no Notifications card, no Invite someone.
    expect(screen.queryByLabelText("Handle")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Notifications" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Invite someone" })).toBeNull();

    const team = screen.getByRole("region", { name: "Team" });
    const owner = within(team).getByRole("listitem");
    expect(owner).toHaveTextContent("Northside Noise");
    expect(owner).toHaveTextContent("org@example.com");
    expect(owner).toHaveTextContent("Owner");

    const signIn = screen.getByRole("region", { name: "Sign-in" });
    expect(signIn).toHaveTextContent("Signed in as");
    expect(within(signIn).getByRole("button", { name: "Sign out" })).toHaveClass("min-h-11");
    const close = screen.getByText(/Upcoming events need to be cancelled or handed over first\./);
    expect(close).toHaveTextContent("To close your organiser account, contact support@sheltuh.com.au.");
    expect(within(close).getByRole("link", { name: "support@sheltuh.com.au" })).toHaveAttribute(
      "href",
      "mailto:support@sheltuh.com.au",
    );
  });

  it("About saves on its own: only the bio, with Save changes", async () => {
    updateOrganiserProfile.mockResolvedValue({ ...RECORD, description: "New bio." });
    renderPanel();
    const profile = screen.getByRole("region", { name: "Organiser profile" });
    fireEvent.change(within(profile).getByLabelText("About"), { target: { value: "New bio." } });
    // An edit in the other form isn't sent with it.
    fireEvent.change(screen.getByLabelText("Website (optional)"), { target: { value: "https://other.example" } });
    fireEvent.click(within(profile).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateOrganiserProfile).toHaveBeenCalledTimes(1));
    expect(updateOrganiserProfile.mock.calls[0][0]).toEqual({ description: "New bio." });
  });

  it("the links save on their own, without the bio", async () => {
    updateOrganiserProfile.mockResolvedValue({ ...RECORD, websiteUrl: "https://other.example" });
    renderPanel();
    fireEvent.change(screen.getByLabelText("About"), { target: { value: "Unsaved bio." } });
    fireEvent.change(screen.getByLabelText("Website (optional)"), { target: { value: "https://other.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Save links" }));
    await waitFor(() => expect(updateOrganiserProfile).toHaveBeenCalledTimes(1));
    expect(updateOrganiserProfile.mock.calls[0][0]).toEqual({ websiteUrl: "https://other.example" });
  });

  it("links an approved organiser to their public profile, in the Public profile card", () => {
    renderPanel();
    const card = screen.getByRole("region", { name: "Public profile" });
    expect(within(card).getByRole("link", { name: "View public profile" })).toHaveAttribute("href", "/organisers/org-1");
    expect(within(card).getByLabelText("Website (optional)")).toBeInTheDocument();
  });

  it("follows the public profile's order: cover, logo, categories, then the links; says event categories are ours to change", () => {
    renderPanel();
    const cover = screen.getByLabelText(/Cover photo \(optional\)/);
    const logo = screen.getByLabelText(/^Profile picture or logo/, { selector: "input" });
    const categories = screen.getByRole("group", { name: "Categories" });
    const website = screen.getByLabelText("Website (optional)");
    expect(logo).toHaveAttribute("type", "file");
    const order = [cover, logo, categories, website];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // Each saves on its own: the cover and logo aren't in a form, the categories have their own.
    expect(cover.closest("form")).toBeNull();
    expect(logo.closest("form")).toBeNull();
    expect(categories.closest("form")).not.toBe(website.closest("form"));
    expect(screen.getByText("Changes go live straight away.")).toBeInTheDocument();
  });

  it("has no logo field before approval, or where accounts aren't configured (the demo)", () => {
    organiserState = { loading: false, organiser: { ...RECORD, status: "pending" }, error: null };
    renderPanel();
    expect(screen.queryByLabelText(/^Profile picture or logo/, { selector: "input" })).toBeNull();
    cleanup();
    organiserState = { loading: false, organiser: RECORD, error: null };
    render(
      <FakeAuthProvider value={fakeAuthValue({ configured: false, status: "signed-out" })}>
        <PublicProfilePanel />
      </FakeAuthProvider>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Accounts aren’t configured in this environment yet.");
    expect(screen.queryByLabelText(/^Profile picture or logo/, { selector: "input" })).toBeNull();
  });

  it("has no form until the organiser is approved", () => {
    organiserState = { loading: false, organiser: { ...RECORD, status: "pending" }, error: null };
    renderPanel();
    expect(screen.getByText(/goes live once your organiser application is approved/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Bio")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View public profile" })).not.toBeInTheDocument();
  });

  it("sends a signed-out visitor to sign in and back here", () => {
    render(
      <FakeAuthProvider value={fakeAuthValue({ status: "signed-out" })}>
        <PublicProfilePanel />
      </FakeAuthProvider>,
    );
    const signIn = screen.getByRole("link", { name: "Sign in" });
    expect(signIn).toHaveAttribute("href", "/login?next=%2Fdashboard%2Fprofile");
    expect(signIn).toHaveClass("min-h-11");
  });

  it("gives its actions 44px targets", () => {
    organiserState = { loading: false, organiser: null, error: null };
    renderPanel();
    expect(screen.getByRole("link", { name: "Apply as an organiser" })).toHaveClass("min-h-11");
    cleanup();
    organiserState = { loading: false, organiser: null, error: "Couldn't load your organiser status." };
    renderPanel();
    expect(screen.getByRole("button", { name: "Try again" })).toHaveClass("min-h-11");
  });

  it("shows loading and error states", () => {
    organiserState = { loading: true, organiser: null, error: null };
    renderPanel();
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    cleanup();
    organiserState = { loading: false, organiser: null, error: "Couldn't load your organiser status." };
    renderPanel();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your organiser status.");
  });
});

describe("PublicProfileForm: featured video", () => {
  it("starts with the saved video's link and a preview facade (no player loaded)", () => {
    const { container } = render(
      <FakeAuthProvider value={fakeAuthValue()}>
        <PublicProfileForm organiser={{ ...RECORD, featuredVideo: { provider: "vimeo", id: "76979871" } }} />
      </FakeAuthProvider>,
    );
    expect(screen.getByLabelText("Featured video (optional)")).toHaveValue("https://vimeo.com/76979871");
    expect(screen.getByRole("button", { name: "Play video: Your featured video" })).toBeInTheDocument();
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("refuses a link that isn't a YouTube or Vimeo video, on the field (focused), before sending", async () => {
    renderForm();
    const field = screen.getByLabelText("Featured video (optional)");
    fireEvent.change(field, { target: { value: "https://www.youtube.com/playlist?list=abc" } });
    save();
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(describedBy(field)).toMatch(/Paste a YouTube or Vimeo link/);
    expect(updateOrganiserProfile).not.toHaveBeenCalled();
  });

  it("sends a new video, and only when it's a different one; blank removes it", async () => {
    updateOrganiserProfile.mockImplementation(async (input: { featuredVideoUrl?: string | null }) => ({
      ...RECORD,
      featuredVideo: input.featuredVideoUrl ? { provider: "youtube", id: "dQw4w9WgXcQ" } : undefined,
    }));
    renderForm();
    const field = screen.getByLabelText("Featured video (optional)");
    fireEvent.change(field, { target: { value: "youtu.be/dQw4w9WgXcQ" } });
    expect(screen.getByRole("button", { name: /Play video/ })).toBeInTheDocument();
    save();
    await waitFor(() =>
      expect(updateOrganiserProfile).toHaveBeenCalledWith({ featuredVideoUrl: "youtu.be/dQw4w9WgXcQ" }, expect.any(Function)),
    );
    // Stored as provider + id: the field shows its canonical link.
    await waitFor(() => expect(field).toHaveValue("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
    // The same video pasted another way is no change.
    fireEvent.change(field, { target: { value: "https://youtu.be/dQw4w9WgXcQ" } });
    save();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("No changes to save."));
    expect(updateOrganiserProfile).toHaveBeenCalledTimes(1);
    fireEvent.change(field, { target: { value: "" } });
    save();
    await waitFor(() => expect(updateOrganiserProfile).toHaveBeenLastCalledWith({ featuredVideoUrl: null }, expect.any(Function)));
  });
});

describe("PublicProfileForm — never saved as another account", () => {
  const OWNER = { userId: "user-1", email: "org@example.com" };
  const OTHER = { userId: "user-2", email: "other@example.com" };

  function renderAs(session = switchableSession(OWNER)) {
    const tree = (account: Partial<AuthContextValue>) => (
      <FakeAuthProvider value={fakeAuthValue({ status: "signed-in", ...account, ...session.auth })}>
        <PublicProfileForm organiser={RECORD} />
      </FakeAuthProvider>
    );
    const view = render(tree(OWNER));
    return (account: Partial<AuthContextValue>) => view.rerender(tree(account));
  }

  it("someone else signed in by now (another tab): the recovery opens, locked to the owner, and nothing is saved", async () => {
    const become = renderAs();
    fireEvent.change(screen.getByLabelText("Bio (required)"), { target: { value: "New bio." } });
    become(OTHER);
    save();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(new SessionExpiredError().message));
    expect(updateOrganiserProfile).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Email")).toHaveValue("org@example.com");
    expect(screen.getByText(/^You're signed in as a different account/)).toBeInTheDocument();
    expect(screen.getByLabelText("Bio (required)")).toHaveValue("New bio.");
  });

  it("changed after the check, before the request: the token is refused, so nothing is saved as them", async () => {
    const session = switchableSession(OWNER);
    updateOrganiserProfile.mockImplementation((...args: unknown[]) => {
      session.become(OTHER); // After the check, before the request's token.
      return callsTokenFirst({ ...RECORD, description: "New bio." })(...args);
    });
    renderAs(session);
    fireEvent.change(screen.getByLabelText("Bio (required)"), { target: { value: "New bio." } });
    save();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(new SessionExpiredError().message));
    expect(screen.queryByText(/Profile saved/)).toBeNull();
    expect(screen.getByLabelText("Bio (required)")).toHaveValue("New bio.");
  });
});
