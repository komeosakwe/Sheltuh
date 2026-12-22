import { fireEvent, render, screen } from "@testing-library/react-native";
import { Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import AboutScreen from "~/app/acknowledgements";
import { siteUrl } from "~/ui/legal";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
}));

afterEach(() => jest.restoreAllMocks());

async function renderAbout() {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <AboutScreen />
    </SafeAreaProvider>,
  );
}

describe("About and legal", () => {
  it("is titled About and legal, and keeps the fonts' licence", async () => {
    await renderAbout();
    expect(screen.getByRole("header", { name: "About and legal" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Acknowledgements" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Instrument Sans" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "IBM Plex Mono" })).toBeTruthy();
    // Each bundled face's licence in full: Instrument Sans's and IBM Plex Mono's.
    expect(screen.getAllByText(/SIL OPEN FONT LICENSE Version 1\.1/)).toHaveLength(2);
    expect(screen.getByText(/Reserved Font Name "Plex"/)).toBeTruthy();
  });

  it.each([
    ["Privacy policy", "/privacy"],
    ["Terms", "/terms"],
    ["Help", "/help"],
  ])("%s opens %s on the site in the browser", async (name, path) => {
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await renderAbout();
    const link = screen.getByRole("link", { name });
    expect(link.props.accessibilityHint).toBe("Opens in your browser");
    await fireEvent.press(link);
    expect(openURL).toHaveBeenCalledWith(siteUrl(path));
    // The page on the API's own site (whichever origin this build has), never anywhere else.
    expect(siteUrl(path)).toMatch(new RegExp(`^https://[^/]+${path}$`));
  });

  it("Delete your account opens the deletion screen in the app, not the browser", async () => {
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined).mockClear();
    mockPush.mockClear();
    await renderAbout();
    const link = screen.getByRole("link", { name: "Delete your account" });
    expect(link.props.accessibilityHint).toBe("Opens in the app");
    await fireEvent.press(link);
    expect(mockPush).toHaveBeenCalledWith("/delete-account");
    expect(openURL).not.toHaveBeenCalled();
  });
});
