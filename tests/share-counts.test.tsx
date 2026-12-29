// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ShareButton from "@/components/ShareButton";
import { countShare } from "@/components/share/count-share";
import ShareStoryBox from "@/components/share/ShareStoryBox";
import { StoryShareDesktop, StoryShareScreen, storyShareEvent } from "@/components/share/StoryShare";

/**
 * Share counts (docs/architecture.md, "Share counts"): each share that happens is counted once, with how it was
 * shared (POST /api/events/{id}/shares through lib/api/analytics.ts, and PostHog's event_shared); a share that was
 * cancelled or failed isn't, nor a page that isn't an event.
 */

const { recordEventShare, track } = vi.hoisted(() => ({ recordEventShare: vi.fn(), track: vi.fn() }));
vi.mock("@/lib/api/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/analytics")>()),
  recordEventShare,
}));
vi.mock("@/lib/analytics", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/analytics")>()), track }));

const EVENT_ID = "6f0c1f9e-6c43-4a4f-9d0b-8b1f3e7a2c11";
const SLUG = "here-now";

/** The counts so far: [method, eventId] per share, and PostHog's methods. */
const counted = () => recordEventShare.mock.calls.map(([eventId, method]) => [method, eventId]);
const tracked = () => track.mock.calls.map(([name, props]) => [name, props]);

type Nav = { share?: unknown; canShare?: unknown; clipboard?: unknown };
function setNavigator(values: Nav) {
  for (const key of ["share", "canShare", "clipboard"] as const) {
    Object.defineProperty(navigator, key, { value: values[key], configurable: true, writable: true });
  }
}

const EVENT = storyShareEvent({
  id: EVENT_ID,
  slug: SLUG,
  title: "Here & Now",
  startsAt: "2026-11-14T06:00:00.000Z",
  endsAt: "2026-11-14T10:00:00.000Z",
  timeZone: "Australia/Melbourne",
  state: "VIC",
  venueName: "Interconnect Studio",
  suburb: "Coburg North",
  category: "pop-up",
  imageUrl: "/events/street-market.jpg",
});

const jpegResponse = () => ({ ok: true, status: 200, blob: async () => new Blob(["jpeg"], { type: "image/jpeg" }) });

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

beforeEach(() => {
  recordEventShare.mockClear();
  track.mockClear();
  // jsdom has no matchMedia: a wide screen.
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches: query.includes("min-width"), media: query, addEventListener: () => {}, removeEventListener: () => {} }),
  });
});

afterEach(() => {
  cleanup();
  setNavigator({});
  vi.unstubAllGlobals();
});

describe("countShare", () => {
  it("counts with the event's id, and tells PostHog the slug and method only", () => {
    countShare({ slug: SLUG, eventId: EVENT_ID }, "copy_link");
    expect(counted()).toEqual([["copy_link", EVENT_ID]]);
    expect(tracked()).toEqual([["event_shared", { event_slug: SLUG, method: "copy_link" }]]);
  });

  it("without an id, only PostHog hears of it; and it never throws", () => {
    countShare({ slug: SLUG }, "whatsapp");
    expect(counted()).toEqual([]);
    expect(tracked()).toEqual([["event_shared", { event_slug: SLUG, method: "whatsapp" }]]);
    track.mockImplementationOnce(() => {
      throw new Error("analytics broke");
    });
    expect(() => countShare({ slug: SLUG, eventId: EVENT_ID }, "email")).not.toThrow();
  });
});

describe("the Share button", () => {
  const renderButton = (props: { eventId?: string } = { eventId: EVENT_ID }) => {
    render(<ShareButton slug={SLUG} title="Here & Now" {...props} />);
    return screen.getByRole("button", { name: "Share Here & Now" });
  };

  it("counts native_share once the share sheet was used", async () => {
    setNavigator({ share: vi.fn().mockResolvedValue(undefined), canShare: () => true });
    const button = renderButton();
    await act(async () => fireEvent.click(button));
    expect(counted()).toEqual([["native_share", EVENT_ID]]);
  });

  it("counts nothing when the share sheet is closed", async () => {
    setNavigator({ share: vi.fn().mockRejectedValue(new DOMException("cancelled", "AbortError")), clipboard: { writeText: vi.fn() } });
    const button = renderButton();
    await act(async () => fireEvent.click(button));
    expect(counted()).toEqual([]);
    expect(track).not.toHaveBeenCalled();
  });

  it("counts copy_link once the link was copied, and nothing while the clipboard refuses", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValue(undefined);
    setNavigator({ clipboard: { writeText } });
    const button = renderButton();
    await act(async () => fireEvent.click(button));
    // Refused: the copy-by-hand popover, and nothing counted.
    expect(screen.getByRole("textbox", { name: "Link to this event" })).toBeInTheDocument();
    expect(counted()).toEqual([]);
    // Copy in the popover works this time.
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy" })));
    expect(counted()).toEqual([["copy_link", EVENT_ID]]);
    // And a straight copy, next time.
    await act(async () => fireEvent.click(button));
    expect(counted()).toEqual([
      ["copy_link", EVENT_ID],
      ["copy_link", EVENT_ID],
    ]);
  });

  it("never counts another page's share (an organiser's profile)", async () => {
    setNavigator({ clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    render(<ShareButton path="/organisers/abc" title="Print Club" />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Share Print Club" })));
    expect(counted()).toEqual([]);
    expect(track).not.toHaveBeenCalled();
  });
});

describe("the story share", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts instagram_story once the card went through the share sheet, nothing when it was closed", async () => {
    const share = vi.fn().mockRejectedValueOnce(new DOMException("closed", "AbortError")).mockResolvedValue(undefined);
    setNavigator({ share, canShare: () => true, clipboard: { writeText: vi.fn(async () => {}) } });
    vi.stubGlobal("fetch", vi.fn(async () => jpegResponse()));
    render(<StoryShareScreen event={EVENT} onClose={vi.fn()} titleId="t" />);
    const button = screen.getByRole("button", { name: "Share to Instagram" });
    await act(async () => fireEvent.click(button));
    expect(counted()).toEqual([]);
    await act(async () => fireEvent.click(button));
    // The quiet copy for the Link sticker is part of the story share, not a copy_link of its own.
    expect(counted()).toEqual([["instagram_story", EVENT_ID]]);
  });

  it("counts story_download where the card can't be shared and is saved instead, and for Save image", async () => {
    setNavigator({ canShare: () => false, clipboard: { writeText: vi.fn(async () => {}) } });
    vi.stubGlobal("fetch", vi.fn(async () => jpegResponse()));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(<StoryShareScreen event={EVENT} onClose={vi.fn()} titleId="t" />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Share to Instagram" })));
    fireEvent.click(screen.getByRole("button", { name: "Save image" }));
    expect(counted()).toEqual([
      ["story_download", EVENT_ID],
      ["story_download", EVENT_ID],
    ]);
    click.mockRestore();
  });

  it("counts nothing when the card couldn't be made", async () => {
    setNavigator({ share: vi.fn(), canShare: () => true, clipboard: { writeText: vi.fn(async () => {}) } });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503 })));
    render(<StoryShareScreen event={EVENT} onClose={vi.fn()} titleId="t" />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Share to Instagram" })));
    expect(counted()).toEqual([]);
  });

  it("Copy event link counts copy_link when it copied, nothing when it couldn't", async () => {
    const writeText = vi.fn(async () => {}).mockRejectedValueOnce(new Error("denied"));
    setNavigator({ clipboard: { writeText } });
    render(<StoryShareScreen event={EVENT} onClose={vi.fn()} titleId="t" />);
    const copy = screen.getByRole("button", { name: "Copy event link" });
    await act(async () => fireEvent.click(copy));
    expect(counted()).toEqual([]);
    await act(async () => fireEvent.click(copy));
    expect(counted()).toEqual([["copy_link", EVENT_ID]]);
  });

  it("the desktop dialog's Download image counts story_download", () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(<StoryShareDesktop event={EVENT} onClose={vi.fn()} titleId="t" />);
    const link = screen.getByRole("link", { name: "Download image" });
    link.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(link);
    expect(counted()).toEqual([["story_download", EVENT_ID]]);
    click.mockRestore();
  });
});

describe("the ticket page's More ways", () => {
  it("counts each app as it's chosen, and Copy link once it copied", async () => {
    setNavigator({ clipboard: { writeText: vi.fn(async () => {}) } });
    render(<ShareStoryBox event={EVENT} inviteTitle="Here & Now" inviteDate="Saturday 14 November 2026" />);
    fireEvent.click(screen.getByRole("button", { name: "More ways" }));
    for (const name of [/^WhatsApp/, /^Messages/, /^Email/]) {
      const link = screen.getByRole("link", { name, hidden: true });
      link.addEventListener("click", (e) => e.preventDefault());
      fireEvent.click(link);
    }
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy link", hidden: true })));
    expect(counted()).toEqual([
      ["whatsapp", EVENT_ID],
      ["messages", EVENT_ID],
      ["email", EVENT_ID],
      ["copy_link", EVENT_ID],
    ]);
  });
});
