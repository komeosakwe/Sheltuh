// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FavouritesProvider } from "@/components/favourites/FavouritesProvider";
import SaveButton, { type SaveButtonVariant } from "@/components/favourites/SaveButton";
import { ApiError } from "@/lib/api/client";
import { MAX_FAVOURITES } from "@/lib/api/types";
import { SessionExpiredError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { SAVED_STORAGE_KEY } from "@/lib/saved-storage";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

let pathname = "/events";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

/** Each link drawn, and whether Next would prefetch its page (true unless it says not to). */
const links: { href: unknown; prefetch: boolean }[] = [];
vi.mock("next/link", async (original) => {
  const { default: Link } = await original<typeof import("next/link")>();
  return {
    default: (props: ComponentProps<typeof Link>) => {
      links.push({ href: props.href, prefetch: props.prefetch !== false });
      return <Link {...props} />;
    },
  };
});

const api = {
  listFavouriteIds: vi.fn(),
  addFavourite: vi.fn(),
  removeFavourite: vi.fn(),
  listFavourites: vi.fn(),
};
vi.mock("@/lib/api/favourites", () => ({
  listFavouriteIds: (...a: unknown[]) => api.listFavouriteIds(...a),
  addFavourite: (...a: unknown[]) => api.addFavourite(...a),
  removeFavourite: (...a: unknown[]) => api.removeFavourite(...a),
  listFavourites: (...a: unknown[]) => api.listFavourites(...a),
}));

const EVENT = { id: "evt-1", title: "Night Market", slug: "night-market" };

beforeEach(() => {
  pathname = "/events";
  for (const fn of Object.values(api)) fn.mockReset();
  api.addFavourite.mockResolvedValue({ eventId: "evt-1", favourited: true });
  api.removeFavourite.mockResolvedValue({ eventId: "evt-1", favourited: false });
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const demo = () => fakeAuthValue({ configured: false, status: "signed-out", email: undefined, accessToken: undefined });
const signedOut = () => fakeAuthValue({ status: "signed-out", email: undefined, accessToken: undefined });

function renderHeart(auth: AuthContextValue = fakeAuthValue(), variant: SaveButtonVariant = "overlay") {
  return render(
    <FakeAuthProvider value={auth}>
      <FavouritesProvider>
        <SaveButton event={EVENT} variant={variant} />
      </FavouritesProvider>
    </FakeAuthProvider>,
  );
}

const heart = () => screen.getByRole("button", { name: "Save Night Market" });
const liveRegion = () => document.querySelector("[data-favourites-status]");
const bar = () => document.querySelector<HTMLElement>("[data-favourites-notice]");

async function readyHeart(ids: string[] = [], auth?: AuthContextValue, variant?: SaveButtonVariant) {
  api.listFavouriteIds.mockResolvedValue({ eventIds: ids });
  renderHeart(auth, variant);
  await waitFor(() => expect(heart()).not.toHaveAttribute("aria-disabled"));
  return heart();
}

describe("SaveButton — live", () => {
  it("is a toggle with a fixed name and aria-pressed, filled from one ids request", async () => {
    const button = await readyHeart(["evt-1"]);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button.querySelector("svg")).toHaveAttribute("fill", "currentColor");
    expect(api.listFavouriteIds).toHaveBeenCalledTimes(1);
  });

  it("is aria-disabled (not faded) and ignores taps while the ids load", async () => {
    api.listFavouriteIds.mockImplementation(() => new Promise(() => {}));
    renderHeart();
    expect(heart()).toHaveAttribute("aria-disabled", "true");
    expect(heart()).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(heart());
    expect(api.addFavourite).not.toHaveBeenCalled();
  });

  it("is aria-disabled while auth resolves, and makes no request", () => {
    renderHeart(fakeAuthValue({ status: "loading" }));
    expect(heart()).toHaveAttribute("aria-disabled", "true");
    expect(api.listFavouriteIds).not.toHaveBeenCalled();
  });

  it("saves optimistically, sends PUT and announces it", async () => {
    let resolve!: () => void;
    api.addFavourite.mockImplementation(() => new Promise<void>((r) => (resolve = r)));
    const button = await readyHeart();
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(api.addFavourite).toHaveBeenCalledWith("evt-1", expect.any(Function));
    await waitFor(() => expect(liveRegion()).toHaveTextContent("Saved Night Market."));
    await act(async () => resolve());
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(bar()).toBeNull(); // a normal tap needs no bar: the fill is the feedback
  });

  it("the card's white square has an ink edge, so it stays clear of cream poster letters", async () => {
    const button = await readyHeart();
    expect(button.firstElementChild).toHaveClass("ring-1", "ring-ink");
  });

  // docs/design/motion.md, "Save": the fill settles only on the tap that saves, never as a saved heart loads.
  it("settles the fill only on the tap that saves", async () => {
    const fill = () => heart().querySelector("[data-heart-fill]");
    const button = await readyHeart();
    expect(fill()).toBeNull();
    fireEvent.click(button);
    expect(fill()).toHaveClass("heart-settle");
    fireEvent.click(button);
    expect(fill()).toBeNull();
    cleanup();
    await readyHeart(["evt-1"]);
    expect(fill()).not.toBeNull();
    expect(fill()).not.toHaveClass("heart-settle");
  });

  it("removes with DELETE and announces it", async () => {
    const button = await readyHeart(["evt-1"]);
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(api.removeFavourite).toHaveBeenCalledWith("evt-1", expect.any(Function));
    await waitFor(() => expect(liveRegion()).toHaveTextContent("Removed Night Market from saved."));
  });

  it("rolls back a failed save and offers Try again, which resends", async () => {
    api.addFavourite.mockRejectedValueOnce(new ApiError(0, "Couldn't reach the server."));
    const button = await readyHeart();
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "false"));
    expect(bar()).toHaveTextContent("Couldn't save Night Market. Check your connection and try again.");
    expect(bar()).toHaveClass("border-danger");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(button).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(api.addFavourite).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(bar()).toBeNull());
  });

  it("rolls back a failed removal with its own words", async () => {
    api.removeFavourite.mockRejectedValueOnce(new ApiError(500, "boom"));
    const button = await readyHeart(["evt-1"]);
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "true"));
    expect(bar()).toHaveTextContent("Couldn't remove Night Market from saved. Check your connection and try again.");
  });

  it("404: the event is no longer listed (no Try again)", async () => {
    api.addFavourite.mockRejectedValueOnce(new ApiError(404, "Event not found."));
    const button = await readyHeart();
    fireEvent.click(button);
    await waitFor(() => expect(bar()).toHaveTextContent("Couldn't save Night Market. It's no longer listed."));
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("409 from the server is the 500 cap", async () => {
    api.addFavourite.mockRejectedValueOnce(new ApiError(409, "Too many."));
    const button = await readyHeart();
    fireEvent.click(button);
    await waitFor(() => expect(bar()).toHaveTextContent("You've saved 500 events, the most you can."));
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("link", { name: "Manage saved" })).toHaveAttribute("href", "/saved");
  });

  it.each([
    ["a 401", new ApiError(401, "Sign in.")],
    ["an expired session", new SessionExpiredError()],
  ])("%s asks to sign in again, back to this page", async (_label, error) => {
    pathname = "/events/night-market";
    api.addFavourite.mockRejectedValueOnce(error);
    fireEvent.click(await readyHeart());
    await waitFor(() => expect(bar()).toHaveTextContent("Your session has ended. Sign in to keep saving."));
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login?next=%2Fevents%2Fnight-market",
    );
  });

  it("removing something already gone (404) counts as removed, quietly", async () => {
    api.removeFavourite.mockRejectedValueOnce(new ApiError(404, "Event not found."));
    const button = await readyHeart(["evt-1"]);
    fireEvent.click(button);
    await act(async () => {});
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(bar()).toBeNull();
  });

  it(`at ${MAX_FAVOURITES} saved, a new save doesn't flip and the cap message shows at once`, async () => {
    const ids = Array.from({ length: MAX_FAVOURITES }, (_, i) => `other-${i}`);
    const button = await readyHeart(ids);
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(api.addFavourite).not.toHaveBeenCalled();
    expect(bar()).toHaveTextContent("You've saved 500 events");
  });

  it("when the ids couldn't load, a tap explains and Try again reloads them", async () => {
    api.listFavouriteIds.mockRejectedValueOnce(new ApiError(500, "down")).mockResolvedValue({ eventIds: ["evt-1"] });
    renderHeart();
    await waitFor(() => expect(heart()).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(heart());
    expect(api.addFavourite).not.toHaveBeenCalled();
    expect(bar()).toHaveTextContent("Couldn't load your saved events.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(heart()).toHaveAttribute("aria-pressed", "true"));
  });

  it("Dismiss closes the bar; it never takes focus", async () => {
    api.addFavourite.mockRejectedValueOnce(new ApiError(0, "offline"));
    const button = await readyHeart();
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(bar()).not.toBeNull());
    expect(button).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(bar()).toBeNull();
  });

  // The event page's photo mark (owner, 27 Nov 2026: Option A): a 40px white square in a 48px target below 640px, a
  // labelled 44px chip from 640px; "Save" is in the button (shown from 640px) and starts the name.
  it("the event page's photo mark: a 40px mark in a 48px target, its 'Save' word from 640px, inside the name", async () => {
    const button = await readyHeart([], undefined, "photo");
    expect(button).toHaveAttribute("data-save-variant", "photo");
    expect(button).toHaveTextContent("Save");
    expect(button).toHaveAccessibleName("Save Night Market");
    expect(button).toHaveClass("size-12", "sm:size-auto", "sm:min-h-11");
    const mark = button.firstElementChild as HTMLElement;
    expect(mark).toHaveClass("size-10", "bg-paper", "text-ink", "rounded-control", "sm:h-11");
    expect(within(mark).getByText("Save")).toHaveClass("hidden", "sm:inline");
    // The icon: 20px alone, 16px beside its word.
    expect(button.querySelector("svg")).toHaveClass("size-5", "sm:size-4");
  });

  // On a photo in both themes: the mark's tokens are pinned to Light, so its cream hover stays cream in Dark (Dark's
  // --hover is near-black, which would hide the black heart), and keyboard focus is a two-tone ring (black hugging the
  // white mark, white outside it) that shows on any photo; never orange.
  it("the photo mark: paper in both themes, a cream hover, a two-tone focus ring, and the page's outline dropped", async () => {
    const button = await readyHeart([], undefined, "photo");
    const mark = button.firstElementChild as HTMLElement;
    expect(mark).toHaveAttribute("data-surface", "paper");
    expect(mark).toHaveClass("group-hover/save:bg-hover!");
    expect(button).toHaveClass("group/save", "focus-visible:outline-hidden!");
    expect(mark).toHaveClass(
      "group-focus-visible/save:ring-2",
      "group-focus-visible/save:ring-paper",
      "group-focus-visible/save:ring-offset-2",
      "group-focus-visible/save:ring-offset-ink",
      "motion-safe:group-active/save:scale-90",
    );
    expect(`${button.className} ${mark.className}`).not.toMatch(/signal|orange/);
  });

  it("the photo mark signed out is the sign-in link, with the same mark and word", () => {
    renderHeart(signedOut(), "photo");
    const link = screen.getByRole("link", { name: "Sign in to save Night Market" });
    expect(link).toHaveClass("size-12", "focus-visible:outline-hidden!");
    expect(link.firstElementChild).toHaveAttribute("data-surface", "paper");
    expect(link).toHaveTextContent("Save");
  });

  // The rules' card anatomy: "stays a heart, outline → filled orange" (a non-text mark, 3.4:1 on white).
  it("fills the heart orange once saved, on a card and on the event page", async () => {
    for (const variant of ["overlay", "photo"] as const) {
      const button = await readyHeart(["evt-1"], undefined, variant);
      const icon = button.querySelector("svg");
      expect(icon).toHaveAttribute("fill", "currentColor");
      expect(icon).toHaveClass("text-signal");
      cleanup();
    }
    const unsaved = await readyHeart([], undefined, "overlay");
    expect(unsaved.querySelector("svg")).not.toHaveClass("text-signal");
  });
});

describe("SaveButton — the card's white heart in Dark (overlay)", () => {
  // Dark's --hover is near-black: under the black heart it hid the mark on hover. Pinned to Light, it stays cream.
  it("pins the mark to Light (paper), so its hover is cream in both themes; the glass mark keeps its own fill", async () => {
    const button = await readyHeart();
    const mark = button.firstElementChild as HTMLElement;
    expect(mark).toHaveAttribute("data-surface", "paper");
    expect(mark).toHaveClass("group-hover/save:bg-hover!");
    cleanup();
    const glass = await readyHeart([], undefined, "glass");
    expect(glass.firstElementChild).not.toHaveAttribute("data-surface");
  });
});

describe("SaveButton — focus on a photo (overlay)", () => {
  it("rings the 32px mark, black on a white gap, instead of the outline that can vanish into dark art; never orange; the page's outline is dropped (!important beats the unlayered rule), so there's one ring", async () => {
    const button = await readyHeart();
    const mark = button.firstElementChild as HTMLElement;
    expect(button).toHaveClass("group/save", "focus-visible:outline-hidden!");
    // A 48px target, and 40px from 1024px with a fine pointer (brand-supplement.md §1.4), around a white 32px mark.
    expect(button).toHaveClass("size-12", "lg-fine:size-10");
    expect(mark).toHaveClass("bg-paper", "text-ink", "rounded-control");
    expect(mark).toHaveClass(
      "size-8",
      "group-focus-visible/save:ring-2",
      "group-focus-visible/save:ring-ink",
      "group-focus-visible/save:ring-offset-2",
      "group-focus-visible/save:ring-offset-paper",
    );
    expect(`${button.className} ${mark.className}`).not.toMatch(/signal|orange/);
  });

  it("does the same when it's the sign-in link (signed out)", () => {
    renderHeart(signedOut());
    const link = screen.getByRole("link", { name: "Sign in to save Night Market" });
    expect(link).toHaveClass("focus-visible:outline-hidden!");
    expect(link.firstElementChild).toHaveClass("group-focus-visible/save:ring-ink", "group-focus-visible/save:ring-offset-paper");
  });

  it("other variants keep the page's own outline", async () => {
    const button = await readyHeart([], undefined, "plain");
    expect(button.className).not.toMatch(/outline-(none|hidden)/);
  });
});

describe("SaveButton — signed out (live)", () => {
  it("is a link to sign in that comes back to the event and saves it", () => {
    links.length = 0;
    renderHeart(signedOut());
    const link = screen.getByRole("link", { name: "Sign in to save Night Market" });
    const href = "/login?next=%2Fevents%2Fnight-market%3Fsave%3D1";
    expect(link).toHaveAttribute("href", href);
    // One on every card: the sign-in page isn't prefetched for each.
    expect(links).toEqual([{ href, prefetch: false }]);
    expect(screen.queryByRole("button")).toBeNull();
    expect(api.listFavouriteIds).not.toHaveBeenCalled();
  });
});

describe("SaveButton — demo mode", () => {
  it("keeps the list in localStorage and never calls the API", async () => {
    renderHeart(demo());
    await waitFor(() => expect(heart()).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(heart());
    await waitFor(() => expect(localStorage.getItem(SAVED_STORAGE_KEY)).toBe('{"ids":["evt-1"]}'));
    expect(heart()).toHaveAttribute("aria-pressed", "true");
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
  });

  it("reads saved ids after mount", async () => {
    localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify({ ids: ["evt-1"] }));
    renderHeart(demo());
    await waitFor(() => expect(heart()).toHaveAttribute("aria-pressed", "true"));
  });

  it("follows another tab's changes", async () => {
    renderHeart(demo());
    await waitFor(() => expect(heart()).not.toHaveAttribute("aria-disabled"));
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: SAVED_STORAGE_KEY, newValue: '{"ids":["evt-1"]}' }));
    });
    expect(heart()).toHaveAttribute("aria-pressed", "true");
  });

  it("works in memory, with no error, when storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    renderHeart(demo());
    await waitFor(() => expect(heart()).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(heart());
    await act(async () => {});
    expect(heart()).toHaveAttribute("aria-pressed", "true");
    expect(bar()).toBeNull();
  });
});

describe("SaveButton — no provider", () => {
  it("renders nothing (isolated cards and previews)", () => {
    const { container } = render(<SaveButton event={EVENT} variant="overlay" />);
    expect(container).toBeEmptyDOMElement();
  });
});
