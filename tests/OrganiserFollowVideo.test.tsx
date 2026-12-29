// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FollowingPage from "@/app/following/page";
import FollowingList from "@/components/following/FollowingList";
import FollowButton from "@/components/organisers/FollowButton";
import OrganiserProfileView from "@/components/organisers/OrganiserProfileView";
import VideoFacade from "@/components/organisers/VideoFacade";
import { ApiError } from "@/lib/api/client";
import type { PublicOrganiserProfile } from "@/lib/api/types";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const getFollowStatus = vi.fn();
const followOrganiser = vi.fn();
const unfollowOrganiser = vi.fn();
const listFollowing = vi.fn();
vi.mock("@/lib/api/follows", () => ({
  getFollowStatus: (...args: unknown[]) => getFollowStatus(...args),
  followOrganiser: (...args: unknown[]) => followOrganiser(...args),
  unfollowOrganiser: (...args: unknown[]) => unfollowOrganiser(...args),
  listFollowing: (...args: unknown[]) => listFollowing(...args),
}));

beforeEach(() => {
  for (const fn of [getFollowStatus, followOrganiser, unfollowOrganiser, listFollowing]) fn.mockReset();
});
afterEach(cleanup);

const ORG = "8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11";

function withAuth(children: React.ReactNode, auth: AuthContextValue = fakeAuthValue({ email: "mia@example.com" })) {
  return render(<FakeAuthProvider value={auth}>{children}</FakeAuthProvider>);
}

describe("VideoFacade (click to load)", () => {
  it("loads no player until Play is pressed; then the privacy-enhanced iframe, titled and focused", async () => {
    const { container } = render(<VideoFacade video={{ provider: "youtube", id: "dQw4w9WgXcQ" }} title="Northside’s featured video" />);
    expect(container.querySelector("iframe")).toBeNull();
    // Only YouTube's cookie-free still, without a referrer.
    const still = container.querySelector("img");
    expect(still).toHaveAttribute("src", "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
    expect(still).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(still).toHaveAttribute("alt", "");
    const play = screen.getByRole("button", { name: "Play video: Northside’s featured video" });
    fireEvent.click(play);
    const frame = container.querySelector("iframe");
    expect(frame).toHaveAttribute("src", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0");
    expect(frame).toHaveAttribute("title", "Northside’s featured video (YouTube video)");
    await waitFor(() => expect(frame).toHaveFocus());
  });

  it("works from the keyboard (a real button) and offers a plain link to the video's page", () => {
    render(<VideoFacade video={{ provider: "vimeo", id: "76979871" }} title="Clip" />);
    const play = screen.getByRole("button", { name: "Play video: Clip" });
    expect(play.tagName).toBe("BUTTON");
    const link = screen.getByRole("link", { name: "Watch on Vimeo (opens in a new tab)" });
    expect(link).toHaveAttribute("href", "https://vimeo.com/76979871");
  });

  it("Vimeo has no still (nothing requested from Vimeo before the press), and plays with dnt=1", () => {
    const { container } = render(<VideoFacade video={{ provider: "vimeo", id: "76979871" }} title="Clip" />);
    expect(container.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Play video/ }));
    expect(container.querySelector("iframe")?.getAttribute("src")).toBe("https://player.vimeo.com/video/76979871?dnt=1&autoplay=1");
  });
});

describe("FollowButton", () => {
  it("signed out: a link to sign in, back to the organiser", () => {
    withAuth(<FollowButton organiserId={ORG} organiserName="Northside Noise" />, fakeAuthValue({ status: "signed-out" }));
    expect(screen.getByRole("link", { name: "Sign in to follow" })).toHaveAttribute(
      "href",
      `/login?next=${encodeURIComponent(`/organisers/${ORG}`)}`,
    );
    expect(getFollowStatus).not.toHaveBeenCalled();
  });

  it("keeps the black (solid) look and an outline sign-in link by default, as on the event page", () => {
    withAuth(<FollowButton organiserId={ORG} organiserName="N" />, fakeAuthValue({ status: "signed-out" }));
    expect(screen.getByRole("link", { name: "Sign in to follow" })).toHaveClass("btn-outline");
  });

  it("while the session loads, the card keeps no place for it beside what's next to it", () => {
    const { container } = withAuth(
      <FollowButton organiserId={ORG} organiserName="N" beside={<button type="button">Share</button>} />,
      fakeAuthValue({ status: "loading" }),
    );
    expect(container.querySelector("[data-follow-placeholder]")).toBeNull();
    expect(screen.getByRole("button", { name: "Share" })).toBeInTheDocument();
  });

  it("follows with the email choice (unticked until chosen: consent), as a pressed toggle, and announces it", async () => {
    getFollowStatus.mockResolvedValue({ following: false, notifyNewEvents: false });
    followOrganiser.mockResolvedValue({ following: true, notifyNewEvents: true });
    withAuth(<FollowButton organiserId={ORG} organiserName="Northside Noise" />);
    const button = await screen.findByRole("button", { name: "Follow Northside Noise" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    const email = screen.getByRole("checkbox", { name: "Email me when they announce a new event" });
    expect(email).not.toBeChecked();
    await waitFor(() => expect(email).toBeEnabled());
    fireEvent.click(email);
    expect(followOrganiser).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(followOrganiser).toHaveBeenCalledWith(ORG, { notifyNewEvents: true }, expect.any(Function)));
    // One name for the toggle ("Follow"), its state in aria-pressed.
    await screen.findByRole("button", { name: "Follow Northside Noise", pressed: true });
    expect(screen.queryByRole("button", { name: /^Following/ })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("We’ll email you when they announce a new event.");
  });

  it("left unticked, follows without emails, saying so explicitly (notifyNewEvents: false)", async () => {
    getFollowStatus.mockResolvedValue({ following: false, notifyNewEvents: false });
    followOrganiser.mockResolvedValue({ following: true, notifyNewEvents: false });
    withAuth(<FollowButton organiserId={ORG} organiserName="N" />);
    const email = await screen.findByRole("checkbox", { name: "Email me when they announce a new event" });
    expect(email).not.toBeChecked();
    fireEvent.click(await screen.findByRole("button", { name: "Follow N" }));
    await waitFor(() => expect(followOrganiser).toHaveBeenCalledWith(ORG, { notifyNewEvents: false }, expect.any(Function)));
  });

  it("if the follow status can't be loaded, it still starts unticked and sends an explicit false (Spam Act consent)", async () => {
    getFollowStatus.mockRejectedValue(new ApiError(500, "Server error."));
    followOrganiser.mockResolvedValue({ following: true, notifyNewEvents: false });
    withAuth(<FollowButton organiserId={ORG} organiserName="N" />);
    const email = await screen.findByRole("checkbox", { name: "Email me when they announce a new event" });
    await waitFor(() => expect(email).toBeEnabled());
    expect(email).not.toBeChecked();
    fireEvent.click(await screen.findByRole("button", { name: "Follow N" }));
    await waitFor(() => expect(followOrganiser).toHaveBeenCalledWith(ORG, { notifyNewEvents: false }, expect.any(Function)));
  });

  it("while following, the checkbox changes the email choice, and the pressed Follow unfollows", async () => {
    getFollowStatus.mockResolvedValue({ following: true, notifyNewEvents: true });
    followOrganiser.mockResolvedValue({ following: true, notifyNewEvents: false });
    unfollowOrganiser.mockResolvedValue(undefined);
    withAuth(<FollowButton organiserId={ORG} organiserName="N" />);
    const email = await screen.findByRole("checkbox", { name: "Email me when they announce a new event" });
    await waitFor(() => expect(email).toBeEnabled());
    fireEvent.click(email);
    await waitFor(() => expect(followOrganiser).toHaveBeenCalledWith(ORG, { notifyNewEvents: false }, expect.any(Function)));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("New-event emails off."));
    fireEvent.click(screen.getByRole("button", { name: "Follow N", pressed: true }));
    await waitFor(() => expect(unfollowOrganiser).toHaveBeenCalledWith(ORG, expect.any(Function)));
    expect(await screen.findByRole("button", { name: "Follow N" })).toHaveAttribute("aria-pressed", "false");
  });

  it("an unverified member is told why (403), as an alert", async () => {
    getFollowStatus.mockResolvedValue({ following: false, notifyNewEvents: false });
    followOrganiser.mockRejectedValue(new ApiError(403, "Verify your email address first."));
    withAuth(<FollowButton organiserId={ORG} organiserName="N" />);
    fireEvent.click(await screen.findByRole("button", { name: "Follow N" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Verify your email address first.");
  });

  describe("another account signs in without a sign-out in between (from another tab)", () => {
    const mia = fakeAuthValue({ userId: "mia", email: "mia@example.com" });
    // As in the real context, the functions are the same ones whoever is signed in.
    const { getAccessToken, getAccessTokenFor } = mia;
    const sam = fakeAuthValue({ userId: "sam", email: "sam@example.com", getAccessToken, getAccessTokenFor });
    const EMAIL = "Email me when they announce a new event";
    const tree = (auth: AuthContextValue) => (
      <FakeAuthProvider value={auth}>
        <FollowButton organiserId={ORG} organiserName="N" />
      </FakeAuthProvider>
    );

    it.each([
      ["follows nobody", () => Promise.resolve({ following: false, notifyNewEvents: false })],
      ["whose follow status can't be loaded", () => Promise.reject(new ApiError(500, "Server error."))],
    ])("one who %s starts unticked: the last account's consent is never theirs", async (_who, status) => {
      getFollowStatus.mockResolvedValueOnce({ following: true, notifyNewEvents: true });
      const { rerender } = render(tree(mia));
      await waitFor(() => expect(screen.getByRole("checkbox", { name: EMAIL })).toBeChecked());

      getFollowStatus.mockImplementationOnce(status);
      followOrganiser.mockResolvedValue({ following: true, notifyNewEvents: false });
      rerender(tree(sam));
      // Until sam's own status is known, neither the choice nor Follow can be used.
      expect(screen.getByRole("checkbox", { name: EMAIL })).not.toBeChecked();
      expect(screen.getByRole("checkbox", { name: EMAIL })).toBeDisabled();
      await waitFor(() => expect(getFollowStatus).toHaveBeenCalledTimes(2));
      const follow = screen.getByRole("button", { name: "Follow N" });
      await waitFor(() => expect(follow).not.toHaveAttribute("aria-disabled"));
      expect(screen.getByRole("checkbox", { name: EMAIL })).not.toBeChecked();
      fireEvent.click(follow);
      await waitFor(() => expect(followOrganiser).toHaveBeenCalledWith(ORG, { notifyNewEvents: false }, expect.any(Function)));
    });

    it("an answer to the last account's change doesn't land on theirs", async () => {
      getFollowStatus.mockResolvedValueOnce({ following: true, notifyNewEvents: false });
      let answer: (follow: { following: boolean; notifyNewEvents: boolean }) => void = () => {};
      followOrganiser.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      const { rerender } = render(tree(mia));
      await waitFor(() => expect(screen.getByRole("checkbox", { name: EMAIL })).toBeEnabled());
      fireEvent.click(screen.getByRole("checkbox", { name: EMAIL }));
      getFollowStatus.mockResolvedValueOnce({ following: false, notifyNewEvents: false });
      rerender(tree(sam));
      await waitFor(() => expect(screen.getByRole("checkbox", { name: EMAIL })).toBeEnabled());
      await act(async () => answer({ following: true, notifyNewEvents: true }));
      expect(screen.getByRole("checkbox", { name: EMAIL })).not.toBeChecked();
      expect(screen.getByRole("button", { name: "Follow N" })).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    });
  });

  it("isn't offered for an organiser you can't follow (404)", async () => {
    getFollowStatus.mockRejectedValue(new ApiError(404, "Not found."));
    const { container } = withAuth(<FollowButton organiserId={ORG} organiserName="N" />);
    await waitFor(() => expect(getFollowStatus).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

describe("FollowButton look=profile (the organiser's own page)", () => {
  const share = <button type="button">Share</button>;
  const EMAIL = "Email me when they announce a new event";
  const button = () => <FollowButton organiserId={ORG} organiserName="Northside Noise" look="profile" beside={share} />;
  async function openPanel() {
    const following = await screen.findByRole("button", { name: "Following Northside Noise" });
    fireEvent.click(following);
    return following;
  }

  it("while the session loads: a placeholder holds Follow's place beside what's next to it", () => {
    const { container } = withAuth(button(), fakeAuthValue({ status: "loading" }));
    const placeholder = container.querySelector("[data-follow-placeholder]");
    expect(placeholder).toHaveAttribute("aria-hidden", "true");
    expect(placeholder).toHaveClass("min-h-11", "grow", "basis-40");
    expect(placeholder?.nextElementSibling).toHaveTextContent("Share");
    expect(screen.queryByRole("button", { name: /Follow/ })).toBeNull();
  });

  it("orange while not following, with no menu and no email choice; light grey 'Following' after, the same button, still focused", async () => {
    getFollowStatus.mockResolvedValue({ following: false, notifyNewEvents: false });
    followOrganiser.mockResolvedValue({ following: true, notifyNewEvents: false });
    withAuth(button());
    const follow = await screen.findByRole("button", { name: "Follow Northside Noise" });
    await waitFor(() => expect(follow).not.toHaveAttribute("aria-disabled"));
    expect(follow).toHaveClass("btn-signal", "min-h-11", "grow");
    expect(follow).not.toHaveAttribute("aria-expanded");
    expect(screen.queryByRole("checkbox")).toBeNull();
    follow.focus();
    fireEvent.click(follow);
    const following = await screen.findByRole("button", { name: "Following Northside Noise" });
    expect(following).toBe(follow);
    expect(following).toHaveFocus();
    expect(following).toHaveClass("btn-quiet", "min-h-11", "grow");
    expect(following).not.toHaveClass("btn-signal");
    // The tick and the chevron.
    expect(following.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(2);
    expect(following).toHaveAttribute("aria-expanded", "false");
    // Following never asks for emails by itself.
    expect(followOrganiser).toHaveBeenCalledWith(ORG, { notifyNewEvents: false }, expect.any(Function));
    expect(screen.getByRole("status")).toHaveTextContent("You’re following Northside Noise.");
  });

  it("Following opens a panel with the email choice (as saved) and Unfollow, before Share in the tab order", async () => {
    getFollowStatus.mockResolvedValue({ following: true, notifyNewEvents: false });
    followOrganiser.mockResolvedValue({ following: true, notifyNewEvents: true });
    withAuth(button());
    const following = await openPanel();
    expect(unfollowOrganiser).not.toHaveBeenCalled();
    const panel = screen.getByRole("group", { name: "Following Northside Noise" });
    expect(following).toHaveAttribute("aria-expanded", "true");
    expect(following).toHaveAttribute("aria-controls", panel.id);
    expect(panel.compareDocumentPosition(screen.getByRole("button", { name: "Share" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const email = within(panel).getByRole("checkbox", { name: EMAIL });
    expect(email).not.toBeChecked();
    fireEvent.click(email);
    await waitFor(() => expect(followOrganiser).toHaveBeenCalledWith(ORG, { notifyNewEvents: true }, expect.any(Function)));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("New-event emails on."));
    // It stays open, showing the change.
    expect(within(panel).getByRole("checkbox", { name: EMAIL })).toBeChecked();
  });

  it("Unfollow closes the panel, keeps focus on the button, and following again starts from no emails", async () => {
    getFollowStatus.mockResolvedValue({ following: true, notifyNewEvents: true });
    unfollowOrganiser.mockResolvedValue(undefined);
    followOrganiser.mockResolvedValue({ following: true, notifyNewEvents: false });
    withAuth(button());
    await openPanel();
    expect(screen.getByRole("checkbox", { name: EMAIL })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Unfollow" }));
    expect(screen.queryByRole("group")).toBeNull();
    await waitFor(() => expect(unfollowOrganiser).toHaveBeenCalledWith(ORG, expect.any(Function)));
    const follow = await screen.findByRole("button", { name: "Follow Northside Noise" });
    expect(follow).toHaveFocus();
    expect(follow).toHaveClass("btn-signal");
    expect(screen.getByRole("status")).toHaveTextContent("You’ve unfollowed Northside Noise.");
    // Consent isn't carried over from before (Spam Act): the choice wasn't on screen.
    fireEvent.click(follow);
    await waitFor(() => expect(followOrganiser).toHaveBeenCalledWith(ORG, { notifyNewEvents: false }, expect.any(Function)));
  });

  it("closes on Escape (focus back on the button), on a press elsewhere, on tabbing out and on a second press", async () => {
    getFollowStatus.mockResolvedValue({ following: true, notifyNewEvents: false });
    withAuth(button());
    const following = await openPanel();
    const email = screen.getByRole("checkbox", { name: EMAIL });
    email.focus();
    fireEvent.keyDown(email, { key: "Escape" });
    expect(screen.queryByRole("group")).toBeNull();
    expect(following).toHaveFocus();

    fireEvent.click(following);
    fireEvent.pointerDown(screen.getByRole("checkbox", { name: EMAIL }));
    expect(screen.getByRole("group")).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("group")).toBeNull();

    fireEvent.click(following);
    fireEvent.blur(screen.getByRole("button", { name: "Unfollow" }), { relatedTarget: screen.getByRole("button", { name: "Share" }) });
    expect(screen.queryByRole("group")).toBeNull();

    fireEvent.click(following);
    fireEvent.click(following);
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("an unfollow that fails says so and leaves them following", async () => {
    getFollowStatus.mockResolvedValue({ following: true, notifyNewEvents: false });
    unfollowOrganiser.mockRejectedValue(new ApiError(429, "Too many requests. Try again shortly."));
    withAuth(button());
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Unfollow" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests. Try again shortly.");
    expect(screen.getByRole("button", { name: "Following Northside Noise" })).toBeInTheDocument();
  });

  it("a first Follow never asks for emails, even if the status says the choice is on", async () => {
    getFollowStatus.mockResolvedValue({ following: false, notifyNewEvents: true });
    followOrganiser.mockResolvedValue({ following: true, notifyNewEvents: false });
    withAuth(button());
    const follow = await screen.findByRole("button", { name: "Follow Northside Noise" });
    await waitFor(() => expect(follow).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(follow);
    await waitFor(() => expect(followOrganiser).toHaveBeenCalledWith(ORG, { notifyNewEvents: false }, expect.any(Function)));
  });

  it("Unfollow waits while the email choice saves: unavailable, the panel stays open, and it works once saved", async () => {
    getFollowStatus.mockResolvedValue({ following: true, notifyNewEvents: false });
    unfollowOrganiser.mockResolvedValue(undefined);
    let saved: (follow: { following: boolean; notifyNewEvents: boolean }) => void = () => {};
    followOrganiser.mockReturnValue(new Promise((resolve) => (saved = resolve)));
    withAuth(button());
    await openPanel();
    fireEvent.click(screen.getByRole("checkbox", { name: EMAIL }));
    const unfollow = screen.getByRole("button", { name: "Unfollow" });
    expect(unfollow).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(unfollow);
    expect(screen.getByRole("group")).toBeInTheDocument();
    expect(unfollowOrganiser).not.toHaveBeenCalled();
    await act(async () => saved({ following: true, notifyNewEvents: true }));
    expect(unfollow).not.toHaveAttribute("aria-disabled");
    fireEvent.click(unfollow);
    await waitFor(() => expect(unfollowOrganiser).toHaveBeenCalledWith(ORG, expect.any(Function)));
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("an email choice that doesn't save says so inside the open panel (with Sign in), and below the row once closed", async () => {
    getFollowStatus.mockResolvedValue({ following: true, notifyNewEvents: false });
    followOrganiser.mockRejectedValue(new ApiError(401, "Unauthorized"));
    withAuth(button());
    const following = await openPanel();
    fireEvent.click(screen.getByRole("checkbox", { name: EMAIL }));
    const panel = screen.getByRole("group");
    const alert = await within(panel).findByRole("alert");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("checkbox", { name: EMAIL })).not.toBeChecked();
    fireEvent.click(following);
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert").closest(".relative")).toBeNull();
  });

  it("Escape closes the panel when focus isn't in it (Safari doesn't focus a clicked button)", async () => {
    getFollowStatus.mockResolvedValue({ following: true, notifyNewEvents: false });
    withAuth(button());
    const following = await openPanel();
    expect(document.body).toHaveFocus();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("group")).toBeNull();
    expect(following).toHaveFocus();
  });

  it("with nothing beside it, the row is still there for the panel to sit under", async () => {
    getFollowStatus.mockResolvedValue({ following: true, notifyNewEvents: false });
    withAuth(<FollowButton organiserId={ORG} organiserName="Northside Noise" look="profile" />);
    await openPanel();
    expect(screen.getByRole("group").closest(".relative")).toHaveClass("w-full");
  });

  it("an organiser you can't follow (404, not approved): what's beside it, alone", async () => {
    getFollowStatus.mockRejectedValue(new ApiError(404, "Not found."));
    withAuth(button());
    await waitFor(() => expect(screen.queryByRole("button", { name: /Follow/ })).toBeNull());
    expect(screen.getByRole("button", { name: "Share" })).toBeInTheDocument();
  });
});

const PROFILE: PublicOrganiserProfile = {
  organiserId: ORG,
  displayName: "Northside Noise",
  description: "Loud nights.",
  categories: ["live-music"],
  socialLinks: {},
  memberSince: "2026-03",
  featuredVideo: { provider: "youtube", id: "dQw4w9WgXcQ" },
  followerCount: 1234,
  eventCount: 7,
  upcomingEvents: [],
  recentEvents: [],
};

describe("organiser page: follow, numbers, video", () => {
  it("shows the follower count (when sent), the event count, an orange Follow with Share beside it, and the video facade", async () => {
    getFollowStatus.mockResolvedValue({ following: false, notifyNewEvents: false });
    const { container } = withAuth(<OrganiserProfileView profile={PROFILE} upcoming={[]} past={[]} />);
    expect(screen.getByText("1,234 followers")).toBeInTheDocument();
    expect(screen.getByText("7 events")).toBeInTheDocument();
    const follow = await screen.findByRole("button", { name: "Follow Northside Noise" });
    // The profile's one primary action: Signal Orange, in a row with Share.
    expect(follow).toHaveClass("btn-signal");
    const share = screen.getByRole("button", { name: "Share Northside Noise" });
    expect(share.closest(".flex-wrap")).toContainElement(follow);
    const video = screen.getByRole("region", { name: "Featured video" });
    expect(within(video).getByRole("button", { name: /Play video/ })).toBeInTheDocument();
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("hides the follower count below 10 (null) and has no video section without one", () => {
    withAuth(<OrganiserProfileView profile={{ ...PROFILE, followerCount: null, featuredVideo: null }} upcoming={[]} past={[]} />, fakeAuthValue({ status: "signed-out" }));
    expect(screen.queryByText(/followers?$/)).toBeNull();
    expect(screen.getByText("7 events")).toBeInTheDocument();
    // Signed out, "Sign in to follow" is the orange one.
    expect(screen.getByRole("link", { name: "Sign in to follow" })).toHaveClass("btn-signal");
    expect(screen.queryByRole("region", { name: "Featured video" })).toBeNull();
  });
});

describe("/following", () => {
  const items = [
    { organiserId: "o1", displayName: "Northside Noise", notifyNewEvents: true, followedAt: "2026-10-01T00:00:00.000Z" },
    { organiserId: "o2", displayName: "Paper Moon", notifyNewEvents: false, followedAt: "2026-09-01T00:00:00.000Z" },
  ];

  it("lists followed organisers with their email choice; Unfollow removes one and focuses the next", async () => {
    listFollowing.mockResolvedValue({ items });
    unfollowOrganiser.mockResolvedValue(undefined);
    followOrganiser.mockResolvedValue({ following: true, notifyNewEvents: true });
    withAuth(<FollowingList />);
    expect(await screen.findByRole("link", { name: "Northside Noise" })).toHaveAttribute("href", "/organisers/o1");
    // No "Following since …" on each row: nothing depends on it (minimalism audit, following #2).
    expect(screen.queryByText(/Following since/)).toBeNull();
    const boxes = screen.getAllByRole("checkbox", { name: "Email me when they announce a new event" });
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([true, false]);
    fireEvent.click(boxes[1]);
    await waitFor(() => expect(followOrganiser).toHaveBeenCalledWith("o2", { notifyNewEvents: true }, expect.any(Function)));
    fireEvent.click(screen.getByRole("button", { name: "Unfollow Northside Noise" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: "Northside Noise" })).toBeNull());
    await waitFor(() => expect(screen.getByRole("heading", { name: "Paper Moon" })).toHaveFocus());
    expect(screen.getByRole("status")).toHaveTextContent("You’ve unfollowed Northside Noise.");
  });

  it("has one heading over the list, and unfollowing the last one moves focus to the empty state's title", async () => {
    listFollowing.mockResolvedValue({ items: items.slice(0, 1) });
    unfollowOrganiser.mockResolvedValue(undefined);
    withAuth(<FollowingPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Unfollow Northside Noise" }));
    const empty = await screen.findByRole("heading", { level: 2, name: "You’re not following anyone yet" });
    await waitFor(() => expect(empty).toHaveFocus());
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Organisers you follow",
      "You’re not following anyone yet",
    ]);
    expect(screen.queryByText("Your account")).toBeNull();
  });

  it("empty, and signed out", async () => {
    listFollowing.mockResolvedValue({ items: [] });
    const first = withAuth(<FollowingList />);
    expect(await screen.findByText("You’re not following anyone yet")).toBeInTheDocument();
    first.unmount();
    withAuth(<FollowingList />, fakeAuthValue({ status: "signed-out" }));
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Ffollowing");
  });

  it("a load failure is shown, with Try again", async () => {
    listFollowing.mockRejectedValueOnce(new ApiError(0, "Couldn't reach the server."));
    listFollowing.mockResolvedValueOnce({ items });
    withAuth(<FollowingList />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't reach the server.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Paper Moon" })).toBeInTheDocument();
  });
});
