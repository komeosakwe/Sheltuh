import { fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import MeScreen from "~/app/(fan)/(tabs)/me";
import { AuthContext, type AuthContextValue, type AuthState } from "~/auth/AuthProvider";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { fakeAuth } from "./fake-auth";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useScrollToTop: jest.fn(),
}));

const SIGNED_IN: AuthState = { status: "signed-in", userId: "u", email: "fan@example.com", isAdmin: false };

async function renderMe(auth: AuthContextValue = fakeAuth({ status: "signed-out" })) {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <AuthContext.Provider value={auth}>
        <PaletteScope palette={dark}>
          <MeScreen />
        </PaletteScope>
      </AuthContext.Provider>
    </SafeAreaProvider>,
  );
  return auth;
}

describe("Me", () => {
  beforeEach(() => mockPush.mockClear());
  afterEach(() => jest.restoreAllMocks());

  it("is titled Me; signed out, it offers the fan sign-in", async () => {
    await renderMe();
    expect(screen.getByRole("header", { name: "Me" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    await fireEvent.press(screen.getByRole("link", { name: "Sign in, Save events and follow hosts" }));
    // The fan side's own sign-in, never the door's /sign-in.
    expect(mockPush).toHaveBeenCalledWith("/account/sign-in");
  });

  it("signed in, shows the account's email and a Sign out that asks first, and keeps the door", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const auth = await renderMe(fakeAuth(SIGNED_IN));
    expect(screen.getByText("fan@example.com")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Sign in/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Door check-in, For hosts and their door staff" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "About and legal" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Sign out" }));
    expect(alert).toHaveBeenCalledWith("Sign out of Sheltüh?", expect.any(String), expect.any(Array));
    expect(auth.signOut).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0]?.[2] ?? [];
    buttons.find((button) => button.text === "Sign out")?.onPress?.();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });

  it("shows no account row while the session is loading or offline", async () => {
    await renderMe(fakeAuth({ status: "offline" }));
    expect(screen.queryByRole("link", { name: /^Sign in/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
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
