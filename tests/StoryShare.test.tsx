// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import StoryShareDialog, { StoryShareScreen, storyShareEvent, type StoryShareEvent } from "@/components/share/StoryShare";
import ShareStoryBox from "@/components/share/ShareStoryBox";

/** The Instagram share screens (Figma 805:8937): the phone's Share page, the desktop dialog and the ticket page's box. */

const BASE = {
  slug: "here-now",
  title: "Here & Now",
  startsAt: "2026-11-14T06:00:00.000Z",
  endsAt: "2026-11-14T10:00:00.000Z",
  timeZone: "Australia/Melbourne" as const,
  state: "VIC" as const,
  venueName: "Interconnect Studio",
  suburb: "Coburg North",
  category: "pop-up" as const,
};
const WITH_PHOTO: StoryShareEvent = storyShareEvent({ ...BASE, imageUrl: "/events/street-market.jpg", imageFocus: { x: 50, y: 30 } });
const NO_PHOTO: StoryShareEvent = storyShareEvent(BASE);

const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

beforeAll(() => {
  // jsdom has no showModal: open the dialog as a browser would.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  writeText.mockClear();
  Reflect.deleteProperty(navigator, "share");
  Reflect.deleteProperty(navigator, "canShare");
});

/** A fetch answer the page's File can take (jsdom's own Blob). */
const jpegResponse = () => ({ ok: true, status: 200, blob: async () => new Blob(["jpeg"], { type: "image/jpeg" }) });

/** The status line, once its 100 ms pause (so the same words are said again) has passed. */
async function status() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(150);
  });
  return screen.getByRole("status");
}

describe("the phone's Share screen (805:8938)", () => {
  it("✕, Share, the preview, the three templates (Photo first), Share to Instagram, Save image, Copy event link and the tip", () => {
    const onClose = vi.fn();
    render(<StoryShareScreen event={WITH_PHOTO} onClose={onClose} titleId="t" />);
    expect(screen.getByRole("heading", { name: "Share" })).toBeInTheDocument();
    const picker = screen.getByRole("group", { name: "Choose a template" });
    expect(within(picker).getAllByRole("radio").map((r) => r.getAttribute("aria-label") ?? r.closest("label")?.textContent)).toHaveLength(3);
    expect(within(picker).getByRole("radio", { name: "Photo" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Share to Instagram" })).toHaveClass("btn-signal");
    expect(screen.getByRole("button", { name: "Save image" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy event link" })).toBeInTheDocument();
    expect(screen.getByText(/^Tip: add a Link sticker in Instagram and paste/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("an event without a photo offers Statement alone", () => {
    render(<StoryShareScreen event={NO_PHOTO} onClose={vi.fn()} titleId="t" />);
    expect(screen.getAllByRole("radio").length).toBe(1);
    expect(screen.getByRole("radio", { name: "Statement" })).toBeChecked();
  });

  it("Copy event link copies the event's public link and says so", async () => {
    render(<StoryShareScreen event={WITH_PHOTO} onClose={vi.fn()} titleId="t" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy event link" }));
    expect(await status()).toHaveTextContent("Event link copied");
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/events/here-now`);
  });

  it("Share to Instagram: copies the link, then hands the chosen template's image to the share sheet", async () => {
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    const fetchMock = vi.fn<(url: string) => Promise<ReturnType<typeof jpegResponse>>>(async () => jpegResponse());
    vi.stubGlobal("fetch", fetchMock);
    render(<StoryShareScreen event={WITH_PHOTO} onClose={vi.fn()} titleId="t" />);
    fireEvent.click(screen.getByRole("radio", { name: "Statement + photo" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Share to Instagram" }));
    });
    const said = await status();
    expect(share).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/events/here-now/story-card?format=story&template=statement-photo");
    const [{ files }] = share.mock.calls[0] as unknown as [{ files: File[] }];
    expect(files[0].name).toBe("sheltuh-here-now-story-statement-photo.jpg");
    expect(writeText).toHaveBeenCalled();
    expect(said).toHaveTextContent("Event link copied for the Link sticker");
  });

  it("closing the share sheet says nothing; an image that can't be made says so", async () => {
    Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    Object.defineProperty(navigator, "share", { value: vi.fn(async () => Promise.reject(new DOMException("closed", "AbortError"))), configurable: true });
    vi.stubGlobal("fetch", vi.fn(async () => jpegResponse()));
    render(<StoryShareScreen event={WITH_PHOTO} onClose={vi.fn()} titleId="t" />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Share to Instagram" }));
    });
    expect((await status()).textContent).toBe("");
    // Opened afresh: a card already downloaded is kept for the next tap.
    cleanup();
    render(<StoryShareScreen event={WITH_PHOTO} onClose={vi.fn()} titleId="t" />);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503 })));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Share to Instagram" }));
    });
    expect(await status()).toHaveTextContent("Couldn’t make the image. Try again.");
  });
});

describe("what to pick in the share menu", () => {
  const HINT = "Choose Instagram, then Story.";
  const canShareFiles = () => Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });

  it("is under Share to Instagram, as its description, only where the browser can share the card", () => {
    const { unmount } = render(<StoryShareScreen event={WITH_PHOTO} onClose={vi.fn()} titleId="t" />);
    expect(screen.queryByText(HINT)).toBeNull();
    unmount();
    canShareFiles();
    render(<StoryShareScreen event={WITH_PHOTO} onClose={vi.fn()} titleId="t" />);
    expect(screen.getByRole("button", { name: "Share to Instagram" })).toHaveAccessibleDescription(HINT);
    expect(screen.getByText(HINT)).toBeInTheDocument();
  });

  it("isn't in the desktop dialog, nor by the ticket page's button, which opens our own screen", () => {
    canShareFiles();
    render(<StoryShareDialog open onClose={vi.fn()} event={WITH_PHOTO} />);
    render(<ShareStoryBox event={WITH_PHOTO} inviteTitle="Here & Now" inviteDate="Sat 14 Nov" />);
    expect(screen.queryByText(HINT)).toBeNull();
  });
});

describe("the desktop dialog (805:11132)", () => {
  it("Share to your story: the words, the picker, Download image for the chosen template, Copy event link and the phone's QR", () => {
    render(<StoryShareDialog open onClose={vi.fn()} event={WITH_PHOTO} />);
    const dialog = screen.getByRole("dialog", { name: "Share to your story" });
    // No paragraph repeating what Download image and the QR card say (minimalism audit, fan #42).
    expect(dialog).not.toHaveTextContent("Instagram stories are posted from your phone.");
    const download = within(dialog).getByRole("link", { name: "Download image" });
    expect(download).toHaveAttribute("href", "/events/here-now/story-card?format=story&template=photo");
    expect(download).toHaveAttribute("download", "sheltuh-here-now-story.jpg");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Statement" }));
    expect(download).toHaveAttribute("href", "/events/here-now/story-card?format=story&template=statement");
    expect(within(dialog).getByText("Scan to share straight to your story.")).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: /phone/i })).toBeInTheDocument();
  });
});

describe("the ticket page's box (805:9140, 805:9073)", () => {
  it("Share to your story on cream, Share to story opens the dialog, More ways lists the other ways", () => {
    render(<ShareStoryBox event={WITH_PHOTO} inviteTitle="Here & Now" inviteDate="Sat 14 Nov" />);
    const box = screen.getByRole("heading", { level: 2, name: "Share to your story" }).closest("section") as HTMLElement;
    expect(box).toHaveAttribute("data-surface", "paper");
    fireEvent.click(within(box).getByRole("button", { name: "Share to story" }));
    expect(screen.getByRole("dialog", { name: "Share to your story" })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("dialog", { name: "Share to your story" })).getByRole("button", { name: "Close" }));
    fireEvent.click(within(box).getByRole("button", { name: "More ways" }));
    const more = screen.getByRole("dialog", { name: "More ways to share" });
    expect(more).toHaveTextContent("Send them the event so you can go together.");
    const links = within(more).getAllByRole("link").map((a) => a.textContent);
    expect(links.join(" ")).toMatch(/WhatsApp/);
    expect(links.join(" ")).toMatch(/Email/);
    expect(within(more).getByRole("button", { name: /Copy link/ })).toBeInTheDocument();
  });
});
