import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { Share } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { BuyBar } from "~/fan/BuyBar";
import { metaEnv } from "~/config/env";
import { holdTime } from "~/fan/checkout/CheckoutCountdown";
import { calendarUrl, shareStoryCard, storyCardFileName, storyCardUrl } from "~/fan/checkout/done-share";
import { orderRows } from "~/fan/checkout/OrderSummary";
import { ticketTarget } from "~/fan/checkout-link";
import { NO_REFUNDS_LINE, refundLine } from "~/fan/refund-line";
import { ticketPanel } from "~/fan/ticket-panel";
import { adaptPublicEvent } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { DialogSheet } from "~/ui/DialogSheet";
import { siteUrl } from "~/ui/legal";
import { ToggleRow } from "~/ui/Toggle";
import { publicEvent, ticket } from "./fan-fixtures";
import { metrics } from "./member-harness";

const mockDownload = jest.fn(async (_url: string, destination: { uri: string }, _options?: unknown) => destination);
jest.mock("expo-file-system", () => ({
  File: class {
    uri: string;
    contentUri: string;
    constructor(dir: string, name: string) {
      this.uri = `file:///${dir}/${name}`;
      this.contentUri = `content://files/${name}`;
    }
    static downloadFileAsync(url: string, destination: { uri: string }, options: unknown): Promise<{ uri: string }> {
      return mockDownload(url, destination, options);
    }
  },
  Paths: { cache: "cache" },
}));

/** Instagram's composer, as the native module has it; null: the app hasn't got the module (Expo Go). */
let mockInstagram: { shareBackgroundImage: jest.Mock<Promise<boolean>, [string, string]> } | null = null;
jest.mock("../modules/instagram-stories", () => ({ instagramStories: () => mockInstagram }));

function shown(element: ReactElement) {
  return (
    <SafeAreaProvider initialMetrics={metrics()}>
      <PaletteScope palette={dark}>{element}</PaletteScope>
    </SafeAreaProvider>
  );
}

describe("Your order's rows (App v8 E4)", () => {
  it("shows each line before its fee, then the fee on its own row, from the draft's own fees", () => {
    const rows = orderRows({
      lines: [
        { key: "a", name: "Early", quantity: 2, unitTotalCents: 2488, lineTotalCents: 4976, feeCents: 376 },
        { key: "b", name: "Free entry", quantity: 1, unitTotalCents: 0, lineTotalCents: 0 },
      ],
      totalCents: 4976,
      buyerFeeCents: 376,
    });
    expect(rows.rows.map((row) => [row.label, row.amountCents])).toEqual([
      ["2 × Early", 4600],
      ["1 × Free entry", 0],
    ]);
    expect(rows).toMatchObject({ feeCents: 376, totalCents: 4976 });
  });

  it("a host-pays line has no fee of its own; with no fee at all, no fee row", () => {
    const rows = orderRows({ lines: [{ key: "a", name: "GA", quantity: 1, unitTotalCents: 2000, lineTotalCents: 2000, buyerPaysFee: false }], totalCents: 2000, buyerFeeCents: 0 });
    expect(rows.rows[0]?.amountCents).toBe(2000);
    expect(rows.feeCents).toBeNull();
  });

  it("one line whose fee isn't known (the server's) has the rest of the order's fee", () => {
    const rows = orderRows({
      lines: [
        { key: "a", name: "Early", quantity: 1, unitTotalCents: 2488, lineTotalCents: 2488, feeCents: 188 },
        { key: "b", name: "Late", quantity: 1, unitTotalCents: 3000, lineTotalCents: 3000, buyerPaysFee: true },
      ],
      totalCents: 5488,
      buyerFeeCents: 418,
    });
    expect(rows.rows.map((row) => row.amountCents)).toEqual([2300, 2770]);
    expect(rows.feeCents).toBe(418);
  });

  it("two lines it can't tell apart: each says its all-in amount, and there's no fee row (the total is the order's)", () => {
    const rows = orderRows({
      lines: [
        { key: "a", name: "Early", quantity: 1, unitTotalCents: 2488, lineTotalCents: 2488, buyerPaysFee: true },
        { key: "b", name: "Late", quantity: 1, unitTotalCents: 3000, lineTotalCents: 3000, buyerPaysFee: true },
      ],
      totalCents: 5488,
      buyerFeeCents: 418,
    });
    expect(rows.rows.map((row) => row.amountCents)).toEqual([2488, 3000]);
    expect(rows.feeCents).toBeNull();
    expect(rows.totalCents).toBe(5488);
  });

  it("fees that don't add up to the order's fee aren't shown as if they did", () => {
    const rows = orderRows({ lines: [{ key: "a", name: "Early", quantity: 2, unitTotalCents: 2488, lineTotalCents: 4976, feeCents: 300 }], totalCents: 4976, buyerFeeCents: 376 });
    expect(rows.rows[0]?.amountCents).toBe(4976);
    expect(rows.feeCents).toBeNull();
  });
});

describe("the hold bar's time (E4)", () => {
  it("is m:ss under ten minutes and mm:ss above, as App v8 shows it", () => {
    expect(holdTime(9 * 60_000 + 42_000)).toBe("9:42");
    expect(holdTime(14 * 60_000 + 5_000)).toBe("14:05");
    expect(holdTime(0)).toBe("0:00");
  });
});

describe("the refund line (E3, E4)", () => {
  const STARTS = "2026-11-14T06:00:00.000Z";
  it("no change of mind (and no policy at all): the short line, which keeps the buyer's rights for a cancelled or moved event", () => {
    expect(refundLine({ refundPolicy: "no_change_of_mind", startsAt: STARTS, timeZone: "Australia/Melbourne" })).toBe(NO_REFUNDS_LINE);
    expect(NO_REFUNDS_LINE).toBe("No refunds for change of mind. Cancelled or moved events are always refunded.");
  });

  it("a days-before window: when it closes while it's open, the short line once it has", () => {
    const event = { refundPolicy: "days_before" as const, refundDays: 7, startsAt: STARTS, timeZone: "Australia/Melbourne" as const };
    expect(refundLine(event, new Date("2026-11-01T00:00:00.000Z"))).toMatch(
      /^Refunds available until .+ \(7 days before the event\)\. After that, no refunds for change of mind\. Cancelled or moved events are always refunded\.$/,
    );
    expect(refundLine(event, new Date("2026-11-10T00:00:00.000Z"))).toBe(NO_REFUNDS_LINE);
  });
});

describe("the Tickets sheet (E3)", () => {
  it("has the refund line under the tickets, in the sheet only", async () => {
    const event = adaptPublicEvent(publicEvent(1, { refundPolicy: "no_change_of_mind", ticketTypes: [ticket({ id: "t1", name: "Early", priceCents: 2300 })] }));
    const target = ticketTarget(event, "https://sheltuh.example", null, new Date("2026-11-01T00:00:00.000Z"));
    if (!target) throw new Error("expected a ticket target");
    const panel = ticketPanel(event, target);
    await render(shown(<BuyBar inSheet event={event} target={target} panel={panel} onOpen={async () => undefined} onCheckout={async () => undefined} />));
    expect(screen.getByTestId("sheet-refund-line")).toHaveTextContent(NO_REFUNDS_LINE);
    await render(shown(<BuyBar event={event} target={target} panel={panel} onOpen={async () => undefined} onCheckout={async () => undefined} />));
    expect(screen.queryByTestId("sheet-refund-line")).toBeNull();
  });
});

describe("You're going.'s sharing", () => {
  it("the story card and the calendar file are the site's own public pages", () => {
    expect(storyCardUrl("here-and-now")).toBe(`${siteUrl("")}/events/here-and-now/story-card?format=story`);
    expect(calendarUrl("here-and-now")).toBe(`${siteUrl("")}/events/here-and-now/calendar.ics`);
    expect(storyCardUrl("a b/c")).toBe(`${siteUrl("")}/events/a%20b%2Fc/story-card?format=story`);
    expect(storyCardFileName("Here/../Now")).toBe("story-card-here----now.jpg");
  });

  it("iOS: the card downloaded into the cache, then shared as a file; Android: the event's link", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    try {
      await shareStoryCard({ slug: "here-and-now", os: "ios", fallback: { message: "Here & Now", url: "https://x/e" } });
      expect(mockDownload).toHaveBeenCalledWith(storyCardUrl("here-and-now"), expect.objectContaining({ uri: "file:///cache/story-card-here-and-now.jpg" }), { idempotent: true });
      expect(share).toHaveBeenLastCalledWith({ url: "file:///cache/story-card-here-and-now.jpg" });
      mockDownload.mockClear();
      await shareStoryCard({ slug: "here-and-now", os: "android", fallback: { message: "Here & Now\nhttps://x/e" } });
      expect(mockDownload).not.toHaveBeenCalled();
      expect(share).toHaveBeenLastCalledWith({ message: "Here & Now\nhttps://x/e" });
      // A card that couldn't be fetched rejects, for the screen to say so.
      mockDownload.mockRejectedValueOnce(new Error("offline"));
      await expect(shareStoryCard({ slug: "x", os: "ios", fallback: { message: "x" } })).rejects.toThrow("offline");
    } finally {
      share.mockRestore();
    }
  });
});

describe("Share to story, straight into Instagram", () => {
  const APP_ID = "123456789012345";
  const LINK = { message: "Here & Now\nhttps://x/e" };
  let share: jest.SpyInstance;
  beforeEach(() => {
    mockDownload.mockClear();
    metaEnv.appId = APP_ID;
    mockInstagram = { shareBackgroundImage: jest.fn(async (_image: string, _appId: string) => true) };
    share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
  });
  afterEach(() => {
    metaEnv.appId = undefined;
    mockInstagram = null;
    share.mockRestore();
  });
  const send = (os: "ios" | "android") => shareStoryCard({ slug: "here-and-now", os, fallback: LINK });

  it.each([
    ["ios", "file:///cache/story-card-here-and-now.jpg"],
    ["android", "content://files/story-card-here-and-now.jpg"],
  ] as const)("on %s the composer opens with the card placed, and no share sheet", async (os, image) => {
    await expect(send(os)).resolves.toBe("instagram");
    expect(mockDownload).toHaveBeenCalledTimes(1);
    expect(mockInstagram?.shareBackgroundImage).toHaveBeenCalledWith(image, APP_ID);
    expect(share).not.toHaveBeenCalled();
  });

  it.each([
    ["Instagram isn't on the phone", () => mockInstagram?.shareBackgroundImage.mockResolvedValue(false)],
    ["the native call fails", () => mockInstagram?.shareBackgroundImage.mockRejectedValue(new Error("native"))],
    ["there's no Meta app ID", () => (metaEnv.appId = undefined)],
    ["the Meta app ID isn't one", () => (metaEnv.appId = "not-an-id")],
    ["it's Expo Go (no module)", () => (mockInstagram = null)],
  ])("falls back to the share sheet when %s", async (_, given) => {
    given();
    await expect(send("ios")).resolves.toBe("sheet");
    expect(share).toHaveBeenLastCalledWith({ url: "file:///cache/story-card-here-and-now.jpg" });
    await expect(send("android")).resolves.toBe("sheet");
    expect(share).toHaveBeenLastCalledWith(LINK);
  });

  it("Android: a card that can't be fetched still shares the event's link", async () => {
    mockDownload.mockRejectedValueOnce(new Error("offline"));
    await expect(send("android")).resolves.toBe("sheet");
    expect(mockInstagram?.shareBackgroundImage).not.toHaveBeenCalled();
    expect(share).toHaveBeenLastCalledWith(LINK);
  });

  it("the module itself is missing in Expo Go, never an error", () => {
    const real = jest.requireActual<typeof import("../modules/instagram-stories")>("../modules/instagram-stories");
    expect(real.instagramStories()).toBeNull();
  });
});

describe("ToggleRow (E4's Show me as going)", () => {
  it("is one switch that says its name, its help and its state, and flips on press", async () => {
    const onChange = jest.fn();
    await render(shown(<ToggleRow title="Show me as going" help="Your avatar appears on the event." value onChange={onChange} />));
    const toggle = screen.getByRole("switch", { name: "Show me as going" });
    expect(toggle.props.accessibilityHint).toBe("Your avatar appears on the event.");
    expect(toggle.props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(toggle);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("does nothing while disabled", async () => {
    const onChange = jest.fn();
    await render(shown(<ToggleRow title="Show me as going" value={false} onChange={onChange} disabled />));
    await fireEvent.press(screen.getByRole("switch", { name: "Show me as going" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("DialogSheet (X1, AP3)", () => {
  it("shows its title, words and two actions while visible; the scrim is the safe choice", async () => {
    const leave = jest.fn();
    const stay = jest.fn();
    const dismiss = jest.fn();
    await render(
      shown(
        <DialogSheet
          visible
          title="Leave checkout?"
          body="We’re holding your 2 tickets for 9:42 more."
          secondary={{ label: "Leave", onPress: leave }}
          primary={{ label: "Keep buying", onPress: stay }}
          onDismiss={dismiss}
        />,
      ),
    );
    expect(screen.getByRole("header", { name: "Leave checkout?" })).toBeTruthy();
    expect(screen.getByText("We’re holding your 2 tickets for 9:42 more.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Leave" }));
    expect(leave).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Keep buying" }));
    expect(stay).toHaveBeenCalledTimes(1);
    expect(dismiss).not.toHaveBeenCalled();
  });

  it("shows nothing when not visible", async () => {
    await render(shown(<DialogSheet visible={false} title="Leave checkout?" secondary={{ label: "Leave", onPress: jest.fn() }} primary={{ label: "Keep buying", onPress: jest.fn() }} onDismiss={jest.fn()} />));
    expect(screen.queryByText("Leave checkout?")).toBeNull();
  });
});
