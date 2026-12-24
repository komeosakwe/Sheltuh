import { render, screen } from "@testing-library/react-native";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { FanHeader } from "~/fan/FanHeader";
import { DISPLAY_TRACKING, displayFont, type } from "~/theme/tokens";
import { AppText, type TextStyleName } from "~/ui/AppText";

const mockWindow = { width: 390, height: 800, scale: 2, fontScale: 1 };
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({ __esModule: true, default: () => mockWindow }));

const names = Object.keys(type) as TextStyleName[];
const bootzyStyles = names.filter((name) => type[name].fontFamily === displayFont);

describe("Bootzy's letter spacing (+2% everywhere: owner, 23 Dec 2026)", () => {
  it("is +2%", () => expect(DISPLAY_TRACKING).toBe(0.02));

  it("finds the Bootzy styles (so none can pass by being missed)", () => {
    expect(bootzyStyles.sort()).toEqual(["fDisplay", "fDisplayS", "fEventTitle", "fTitle", "fTitleAbout", "fTitleM", "fTitleS"]);
  });

  it.each(bootzyStyles)("%s has it, and so do the characters Instrument Sans fills in", async (variant) => {
    const { fontSize, letterSpacing } = type[variant] as { fontSize: number; letterSpacing: number };
    expect(letterSpacing / fontSize).toBeCloseTo(0.02, 6);
    await render(<AppText variant={variant}>Here · Now</AppText>);
    expect(StyleSheet.flatten(screen.getByText("Here · Now").props.style).letterSpacing).toBe(letterSpacing);
    // The filled-in run sets no spacing of its own, so it takes the line's.
    expect(StyleSheet.flatten(screen.getByText("·").props.style)).not.toHaveProperty("letterSpacing");
  });

  it("no other file makes a Bootzy style, or spaces letters itself, but for these", () => {
    const root = path.join(__dirname, "../src");
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((file) => /\.tsx?$/.test(file));
    const having = (words: RegExp) => files.filter((file) => words.test(readFileSync(path.join(root, file), "utf8"))).sort();
    expect(files.length).toBeGreaterThan(100);
    expect(having(/\bdisplayFont\b|Bootzy-Regular"/)).toEqual(["theme/fonts.ts", "theme/tokens.ts", "ui/AppText.tsx"]);
    // None of these four is Bootzy: the door's result, Google's button, the card's mono date, and the ticket's code.
    expect(having(/letterSpacing/)).toEqual(["auth/GoogleButton.tsx", "door/ResultPanel.tsx", "fan/EventCard.tsx", "fan/tickets/TicketPass.tsx", "theme/tokens.ts"]);
  });
});

describe("a page's name beside Back", () => {
  const show = async (title: string, width: number, fontScale = 1) => {
    Object.assign(mockWindow, { width, fontScale });
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width, height: 800 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } }}>
        <FanHeader onBack={jest.fn()} title={title} />
      </SafeAreaProvider>,
    );
    // Centred: the name has Back's width kept clear at its right too.
    return StyleSheet.flatten(screen.getByTestId("page-name").props.style).paddingRight === undefined;
  };

  it.each([
    ["Report this event", 390, 1, true],
    ["Report this event", 320, 1, false],
    ["Ticket information", 320, 1, false],
    ["Blocked people", 320, 1, true],
    ["Edit profile", 320, 1.6, false],
  ])("%s at %i, text at %f: centred is %s", async (title, width, scale, centred) => {
    expect(await show(title, width, scale)).toBe(centred);
  });

  it("a username, with nowhere to break, shrinks to its line; other names can wrap", async () => {
    await show("alexandria.p.marlowe", 320);
    expect(screen.getByRole("header").props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true });
    await screen.unmount();
    await show("Report this event", 320);
    expect(screen.getByRole("header").props.numberOfLines).toBeUndefined();
    expect(screen.getByRole("header").props.adjustsFontSizeToFit).toBe(false);
  });
});
