import { fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import MeScreen from "~/app/(fan)/(tabs)/me";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useScrollToTop: jest.fn(),
}));

async function renderMe() {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <PaletteScope palette={dark}>
        <MeScreen />
      </PaletteScope>
    </SafeAreaProvider>,
  );
}

describe("Me", () => {
  beforeEach(() => mockPush.mockClear());

  it("is titled Me, with no fan sign-in", async () => {
    await renderMe();
    expect(screen.getByRole("header", { name: "Me" })).toBeTruthy();
    expect(screen.queryByText(/sign in/i)).toBeNull();
  });

  it("opens the door from Door check-in (its own sign-in decides the rest)", async () => {
    await renderMe();
    await fireEvent.press(screen.getByRole("link", { name: "Door check-in, For hosts and their door staff" }));
    expect(mockPush).toHaveBeenCalledWith("/door");
  });

  it("opens About and legal", async () => {
    await renderMe();
    await fireEvent.press(screen.getByRole("link", { name: "About and legal" }));
    expect(mockPush).toHaveBeenCalledWith("/acknowledgements");
  });
});
