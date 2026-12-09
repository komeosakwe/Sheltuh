import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AuthApiError } from "@supabase/supabase-js";
import * as AppleAuthentication from "expo-apple-authentication";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, type HostInstance } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthContext, type AuthContextValue, type AuthState, type ProviderSignInOptions, type ProviderSignInResult } from "~/auth/AuthProvider";
import { ProviderButtons } from "~/auth/ProviderButtons";
import { SignInForm } from "~/auth/SignInForm";
import { SocialSignInError, type OAuthProvider } from "~/auth/social-sign-in";
import { doorProviderPointer, providerLegalLead, providerNote, providerPasswordHelp, wrongPasswordWithProviders } from "~/auth/provider-copy";
import { forgetAppleAvailability, useOfferedProviders } from "~/auth/useOfferedProviders";
import { socialSignInEnv } from "~/config/env";
import type { MemberCalls } from "~/fan/member/member-store";
import { MemberProvider, useMember } from "~/fan/member/MemberProvider";
import { PaletteScope } from "~/theme/palette";
import { dark, googleButton, light, type Palette } from "~/theme/tokens";
import { eventId, fakeApi } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";

// Apple's system button as it presents itself to VoiceOver (a button, "Continue with Apple"); the device's answer is
// the test's. Never the library's global mock, so each test says how a sheet ends.
jest.mock("expo-apple-authentication", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const { Pressable: SystemButton } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    isAvailableAsync: jest.fn(async () => true),
    signInAsync: jest.fn(),
    AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
    AppleAuthenticationButtonType: { SIGN_IN: 0, CONTINUE: 1, SIGN_UP: 2 },
    AppleAuthenticationButtonStyle: { WHITE: 0, WHITE_OUTLINE: 1, BLACK: 2 },
    AppleAuthenticationButton: ({ onPress, ...rest }: { onPress: () => void } & Record<string, unknown>) =>
      React.createElement(SystemButton, { ...rest, accessibilityRole: "button", accessibilityLabel: "Continue with Apple", onPress }),
  };
});

let mockLargeText = false;
jest.mock("~/fan/large-text", () => ({ ...jest.requireActual<typeof import("~/fan/large-text")>("~/fan/large-text"), useLargeText: () => mockLargeText }));

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
}));
const mockApi = fakeApi(() => ({}));
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const apple = jest.mocked(AppleAuthentication);
const WEB_ID = "123456789012-webclient0abc.apps.googleusercontent.com";
const IOS_ID = "123456789012-iosclient0def.apps.googleusercontent.com";
const SIGNED_OUT: AuthState = { status: "signed-out" };
const SIGNED_IN: AuthState = { status: "signed-in", userId: "fan-1", email: "fan@example.com", isAdmin: false, providers: ["google"] };

/** The build's flag and Google's client IDs (the EAS environment's public values). */
function flag(authProviders: string | undefined, ids: { web?: string; ios?: string } = { web: WEB_ID, ios: IOS_ID }) {
  jest.replaceProperty(socialSignInEnv, "authProviders", authProviders);
  jest.replaceProperty(socialSignInEnv, "googleWebClientId", ids.web);
  jest.replaceProperty(socialSignInEnv, "googleIosClientId", ids.ios);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** signInWithProvider, held until the test ends it; `onToken` is the provider's sheet handing back. */
function heldSignIn() {
  const held: { provider: OAuthProvider; options?: ProviderSignInOptions; result: ReturnType<typeof deferred<ProviderSignInResult>> }[] = [];
  const signInWithProvider = jest.fn((provider: OAuthProvider, options?: ProviderSignInOptions) => {
    const result = deferred<ProviderSignInResult>();
    held.push({ provider, options, result });
    return result.promise;
  });
  return { signInWithProvider, held };
}

/** A screen's block, as Sign in and Create an account place it: what useOfferedProviders offers. */
function OnScreen() {
  const providers = useOfferedProviders();
  return <ProviderButtons providers={providers} placement="screen" />;
}

async function renderBlock(auth: AuthContextValue, palette: Palette = dark, children: ReactNode = <OnScreen />) {
  await render(
    <AuthContext.Provider value={auth}>
      <PaletteScope palette={palette}>{children}</PaletteScope>
    </AuthContext.Provider>,
  );
  // Apple's availability is asked once, asynchronously.
  await act(async () => undefined);
}

const buttonNames = () => screen.queryAllByRole("button").map((button) => button.props.accessibilityLabel as string);
const flat = (style: unknown) => StyleSheet.flatten(style as Parameters<typeof StyleSheet.flatten>[0]) ?? {};

let announce: jest.SpyInstance;
let focus: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  forgetAppleAvailability();
  mockLargeText = false;
  apple.isAvailableAsync.mockResolvedValue(true);
  announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
  focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
  jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined);
  jest.replaceProperty(Constants, "executionEnvironment", ExecutionEnvironment.Standalone);
  flag("google,apple");
});
afterEach(() => jest.restoreAllMocks());

describe("which buttons show (§5.10a, §1.6)", () => {
  it("with the flag unset (the default), nothing at all: no buttons, no note, no divider", async () => {
    flag(undefined);
    await renderBlock(fakeAuth(SIGNED_OUT));
    expect(buttonNames()).toEqual([]);
    expect(screen.queryByText("or")).toBeNull();
    expect(screen.queryByText(/signs you in/)).toBeNull();
    expect(apple.isAvailableAsync).not.toHaveBeenCalled();
  });

  it("on iOS: Continue with Apple, then Continue with Google, each a button; then the note and the or", async () => {
    await renderBlock(fakeAuth(SIGNED_OUT));
    expect(buttonNames()).toEqual(["Continue with Apple", "Continue with Google"]);
    expect(screen.getByRole("button", { name: "Continue with Apple" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(screen.getByText("Apple or Google signs you in, or creates your account if you’re new.")).toBeTruthy();
    expect(screen.getByText("or")).toBeTruthy();
    // Google's G is decoration: the button's label names it.
    expect(screen.getByTestId("google-g", { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(true);
    // Apple's own button, Continue type, radius 8.
    const appleButton = screen.getByTestId("apple-button");
    expect(appleButton.props.buttonType).toBe(AppleAuthentication.AppleAuthenticationButtonType.CONTINUE);
    expect(appleButton.props.cornerRadius).toBe(8);
  });

  it("whatever order the flag lists them in", async () => {
    flag("apple,google");
    await renderBlock(fakeAuth(SIGNED_OUT));
    expect(buttonNames()).toEqual(["Continue with Apple", "Continue with Google"]);
  });

  it("on Android: Google alone (no native Apple sign-in), and the device isn't asked about Apple", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    await renderBlock(fakeAuth(SIGNED_OUT));
    expect(buttonNames()).toEqual(["Continue with Google"]);
    expect(screen.getByText("Google signs you in, or creates your account if you’re new.")).toBeTruthy();
    expect(apple.isAvailableAsync).not.toHaveBeenCalled();
  });

  it("on an iPhone without Sign in with Apple: Google alone", async () => {
    apple.isAvailableAsync.mockResolvedValue(false);
    await renderBlock(fakeAuth(SIGNED_OUT));
    expect(buttonNames()).toEqual(["Continue with Google"]);
  });

  it("in Expo Go: nothing (its Apple tokens are Expo Go's, and it has no Google module)", async () => {
    jest.replaceProperty(Constants, "executionEnvironment", ExecutionEnvironment.StoreClient);
    await renderBlock(fakeAuth(SIGNED_OUT));
    expect(buttonNames()).toEqual([]);
    expect(screen.queryByText("or")).toBeNull();
  });

  it("in demo mode (auth unconfigured): nothing", async () => {
    await renderBlock(fakeAuth({ status: "unconfigured", problems: ["EXPO_PUBLIC_SUPABASE_URL isn’t an https address."] }));
    expect(buttonNames()).toEqual([]);
  });

  it("without Google's two client IDs: Apple alone", async () => {
    flag("google,apple", { web: WEB_ID });
    await renderBlock(fakeAuth(SIGNED_OUT));
    expect(buttonNames()).toEqual(["Continue with Apple"]);
    expect(screen.getByText("Apple signs you in, or creates your account if you’re new.")).toBeTruthy();
  });

  it("shows nothing until the device has said whether it has Apple (never Google alone first), then asks no more", async () => {
    const answer = deferred<boolean>();
    apple.isAvailableAsync.mockReturnValueOnce(answer.promise);
    await renderBlock(fakeAuth(SIGNED_OUT));
    expect(buttonNames()).toEqual([]);
    await act(async () => answer.resolve(true));
    expect(buttonNames()).toEqual(["Continue with Apple", "Continue with Google"]);
    // Another screen opening later shows both at once: the answer is kept.
    await screen.unmount();
    await render(
      <AuthContext.Provider value={fakeAuth(SIGNED_OUT)}>
        <PaletteScope palette={dark}>
          <OnScreen />
        </PaletteScope>
      </AuthContext.Provider>,
    );
    expect(buttonNames()).toEqual(["Continue with Apple", "Continue with Google"]);
    expect(apple.isAvailableAsync).toHaveBeenCalledTimes(1);
  });
});

describe("how they look", () => {
  it("on the dark fan screens: Apple WHITE, Google's Dark colours", async () => {
    await renderBlock(fakeAuth(SIGNED_OUT), dark);
    expect(screen.getByTestId("apple-button").props.buttonStyle).toBe(AppleAuthentication.AppleAuthenticationButtonStyle.WHITE);
    const google = flat(screen.getByRole("button", { name: "Continue with Google" }).props.style);
    expect(google).toMatchObject({ backgroundColor: googleButton.dark.fill, borderColor: googleButton.dark.stroke, borderWidth: 1, borderRadius: 8 });
    expect(flat(screen.getByText("Continue with Google").props.style).color).toBe(googleButton.dark.text);
  });

  it("on the light sheet: Apple BLACK, Google's Light colours", async () => {
    await renderBlock(fakeAuth(SIGNED_OUT), light);
    expect(screen.getByTestId("apple-button").props.buttonStyle).toBe(AppleAuthentication.AppleAuthenticationButtonStyle.BLACK);
    const google = flat(screen.getByRole("button", { name: "Continue with Google" }).props.style);
    expect(google).toMatchObject({ backgroundColor: googleButton.light.fill, borderColor: googleButton.light.stroke });
  });

  it("are full width and the same height, 48 (56 at large text), always stacked", async () => {
    await renderBlock(fakeAuth(SIGNED_OUT));
    expect(flat(screen.getByTestId("apple-button").props.style)).toMatchObject({ width: "100%", height: 48 });
    expect(flat(screen.getByRole("button", { name: "Continue with Google" }).props.style)).toMatchObject({ width: "100%", minHeight: 48 });
    await screen.unmount();

    mockLargeText = true;
    await renderBlock(fakeAuth(SIGNED_OUT));
    expect(flat(screen.getByTestId("apple-button").props.style)).toMatchObject({ width: "100%", height: 56 });
    expect(flat(screen.getByRole("button", { name: "Continue with Google" }).props.style)).toMatchObject({ width: "100%", minHeight: 56 });
    // Stacked in one column (never side by side), and the title wraps rather than truncating.
    const column = screen.getByTestId("apple-button").parent?.parent;
    expect(flat(column?.props.style).flexDirection ?? "column").toBe("column");
    const title = screen.getByText("Continue with Google");
    expect(title.props.numberOfLines).toBeUndefined();
    expect(title.props.maxFontSizeMultiplier).toBe(1.6);
  });
});

describe("the words name only what's offered", () => {
  it.each([
    [["apple", "google"], "ios", true, "Apple or Google", "Signed up with Apple or Google? Use the button above."],
    [["apple"], "ios", true, "Apple", "Signed up with Apple? Use the button above."],
    [["google"], "ios", false, "Google", "Signed up with Google? Use the button above."],
    [["google"], "android", true, "Google", "Signed up with Google? Use the button above. With Apple? Tap Forgot password? to set one."],
    [["google"], "android", false, "Google", "Signed up with Google? Use the button above."],
  ] as const)("%j on %s (flag lists Apple: %s)", (offered, platform, listsApple, names, help) => {
    expect(providerNote(offered)).toBe(`${names} signs you in, or creates your account if you’re new.`);
    expect(providerLegalLead(offered)).toBe(`${names} signs you in, or creates your account if you’re new. By continuing you agree to Sheltüh’s`);
    expect(providerPasswordHelp(offered, platform, listsApple)).toBe(help);
    expect(wrongPasswordWithProviders(offered)).toBe(`That email and password don’t match. If you signed up with ${names}, use that button above.`);
    expect(doorProviderPointer(offered)).toBe(`Signed up with ${names}? Sign in from Me, then open Door check-in.`);
  });

  it("no help when none is offered", () => {
    expect(providerPasswordHelp([], "ios", true)).toBeUndefined();
  });
});

describe("a tap: busy, cancelled, failed", () => {
  it("makes both busy, says Opening Google… then Signing in…, and ignores more taps on either", async () => {
    const { signInWithProvider, held } = heldSignIn();
    await renderBlock(fakeAuth(SIGNED_OUT, { signInWithProvider }));
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    expect(signInWithProvider).toHaveBeenCalledWith("google", expect.anything());
    expect(screen.getByText("Opening Google…")).toBeTruthy();
    expect(announce).toHaveBeenCalledWith("Opening Google…");
    expect(screen.getByRole("button", { name: "Continue with Google", busy: true })).toBeTruthy();
    expect(screen.getByTestId("apple-button").props.accessibilityState).toEqual({ busy: true });

    await fireEvent.press(screen.getByRole("button", { name: "Continue with Apple" }));
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    expect(signInWithProvider).toHaveBeenCalledTimes(1);

    await act(async () => held[0]?.options?.onToken?.());
    expect(screen.getByText("Signing in…")).toBeTruthy();
    expect(screen.queryByText("Opening Google…")).toBeNull();
    expect(announce).toHaveBeenCalledWith("Signing in…");
    // The status line is a polite live region for TalkBack.
    expect(screen.getByTestId("provider-status").props.accessibilityLiveRegion).toBe("polite");
  });

  it("says Opening Apple… for Apple", async () => {
    const { signInWithProvider } = heldSignIn();
    await renderBlock(fakeAuth(SIGNED_OUT, { signInWithProvider }));
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Apple" }));
    expect(signInWithProvider).toHaveBeenCalledWith("apple", expect.anything());
    expect(screen.getByText("Opening Apple…")).toBeTruthy();
  });

  it("cancelled: silent. Busy ends, no error, nothing said, focus back on Google", async () => {
    const { signInWithProvider, held } = heldSignIn();
    await renderBlock(fakeAuth(SIGNED_OUT, { signInWithProvider }));
    const google = screen.getByRole("button", { name: "Continue with Google" });
    await fireEvent.press(google);
    announce.mockClear();
    await act(async () => held[0]?.result.resolve("cancelled"));
    expect(screen.queryByText("Opening Google…")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(announce).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Continue with Google", busy: false })).toBeTruthy();
    await waitFor(() => expect(focus).toHaveBeenCalledWith(expect.anything(), "focus"));
    // A new tap starts again.
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    expect(signInWithProvider).toHaveBeenCalledTimes(2);
  });

  it.each([
    [new AuthApiError("Unverified", 422, "provider_email_needs_verification"), "google", "Your Google account’s email isn’t verified yet. Verify it with Google, then try again, or use email."],
    [new SocialSignInError("apple", "no-email"), "apple", "Apple didn’t share an email for this account. Use Google or email instead."],
    [new SocialSignInError("google", "play-services"), "google", "Google sign-in needs Google Play services. Update it, or use email."],
    [new AuthApiError("Signups not allowed", 422, "signup_disabled"), "apple", "We’re not taking new accounts right now. If you have one, sign in the way you did before."],
    [new SocialSignInError("google", "failed"), "google", "Couldn’t sign in with Google. Try again, or use email."],
  ] as const)("failed (%s): the error line, an alert, said once; the next tap clears it", async (error, provider, message) => {
    const { signInWithProvider, held } = heldSignIn();
    await renderBlock(fakeAuth(SIGNED_OUT, { signInWithProvider }));
    const name = provider === "apple" ? "Continue with Apple" : "Continue with Google";
    await fireEvent.press(screen.getByRole("button", { name }));
    await act(async () => held[0]?.result.reject(error));
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(announce.mock.calls.filter(([said]) => said === message)).toHaveLength(1);
    expect(screen.queryByText(/^Opening/)).toBeNull();

    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the fan sign-in form beside them (§5.10a)", () => {
  const wrong = () => Promise.reject(new AuthApiError("Invalid login credentials", 400, "invalid_credentials"));

  async function renderForm(providers: readonly OAuthProvider[] | undefined) {
    await renderBlock(fakeAuth(SIGNED_OUT, { signIn: jest.fn(wrong) }), dark, <SignInForm onForgotPassword={jest.fn()} providers={providers} />);
    await fireEvent.changeText(screen.getByLabelText(/^Email/), "fan@example.com");
    await fireEvent.changeText(screen.getByLabelText(/^Password/), "wrong");
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
  }

  it("with Apple and Google: the password help and the wrong-password copy point to them", async () => {
    await renderForm(["apple", "google"]);
    expect(screen.getByText("Signed up with Apple or Google? Use the button above.")).toBeTruthy();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That email and password don’t match. If you signed up with Apple or Google, use that button above.",
    );
  });

  it("on Android, Google only, and Apple accounts are told how to set a password when the flag lists Apple", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    await renderForm(["google"]);
    expect(screen.getByText("Signed up with Google? Use the button above. With Apple? Tap Forgot password? to set one.")).toBeTruthy();
    expect(await screen.findByRole("alert")).toHaveTextContent("That email and password don’t match. If you signed up with Google, use that button above.");
  });

  it("on Android without Apple in the flag, Google only", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    flag("google");
    await renderForm(["google"]);
    expect(screen.getByText("Signed up with Google? Use the button above.")).toBeTruthy();
  });

  it("without providers, exactly as before", async () => {
    await renderForm(undefined);
    expect(screen.queryByText(/Signed up with/)).toBeNull();
    expect(await screen.findByRole("alert")).toHaveTextContent(/^That email and password don’t match\.$/);
  });
});

describe("from the sign-in prompt (§5.10, increment D)", () => {
  const EVENT = eventId(1);
  let setAuth: (state: AuthState) => void = () => undefined;
  let opener: { current: HostInstance | null } = { current: null };

  function Probe() {
    const member = useMember();
    const ref = useRef<HostInstance>(null);
    useEffect(() => {
      opener = ref;
    }, []);
    return (
      <>
        <Text testID="saved">{String(member.isSaved(EVENT))}</Text>
        <Pressable ref={ref} accessibilityRole="button" accessibilityLabel="Save" onPress={() => member.toggleSave(EVENT, ref)} />
      </>
    );
  }

  function memberCalls() {
    return {
      save: jest.fn(async () => true),
      unsave: jest.fn(async () => false),
      follow: jest.fn(async () => true),
      unfollow: jest.fn(async () => undefined),
      savedIds: jest.fn(async () => [] as string[]),
      followingIds: jest.fn(async () => [] as string[]),
    } satisfies MemberCalls;
  }

  /** The fan side, signed out; the test's signInWithProvider signs in (sets the state) when it's told to. */
  async function renderPrompt(signInWithProvider: AuthContextValue["signInWithProvider"]) {
    const calls = memberCalls();
    function Harness() {
      const [state, set] = useState<AuthState>(SIGNED_OUT);
      useEffect(() => {
        setAuth = set;
      }, []);
      return (
        <AuthContext.Provider value={fakeAuth(state, { signInWithProvider })}>
          <PaletteScope palette={dark}>
            <MemberProvider calls={() => calls}>
              <Probe />
            </MemberProvider>
          </PaletteScope>
        </AuthContext.Provider>
      );
    }
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
        <Harness />
      </SafeAreaProvider>,
    );
    await act(async () => undefined);
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("header", { name: "Sign in to save events" });
    return calls;
  }

  const queued = () => jest.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mock.calls.map(([message]) => message);
  const promptOpen = () => screen.queryByRole("header", { name: "Sign in to save events" }) !== null;

  it("offers Apple and Google above Sign in and Create an account, with the sheet's privacy line, in the sheet's light look", async () => {
    await renderPrompt(jest.fn(async () => "cancelled" as const));
    const names = buttonNames();
    const order = ["Continue with Apple", "Continue with Google", "Sign in", "Create an account"].map((name) => names.indexOf(name));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(screen.getByText("Apple or Google signs you in, or creates your account if you’re new. By continuing you agree to Sheltüh’s")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toBeTruthy();
    expect(screen.getByTestId("apple-button").props.buttonStyle).toBe(AppleAuthentication.AppleAuthenticationButtonStyle.BLACK);
  });

  it("signed in: the sheet closes with focus back on Save, it's said, then the save is done once and said", async () => {
    const { signInWithProvider, held } = heldSignIn();
    const calls = await renderPrompt(signInWithProvider);
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    // The sheet stays open, busy, under Google's.
    expect(promptOpen()).toBe(true);
    expect(screen.getByText("Opening Google…")).toBeTruthy();

    await act(async () => {
      setAuth(SIGNED_IN);
      held[0]?.result.resolve("signed-in");
    });
    await waitFor(() => expect(promptOpen()).toBe(false));
    await waitFor(() => expect(calls.save).toHaveBeenCalledTimes(1));
    expect(calls.save).toHaveBeenCalledWith(EVENT, expect.anything());
    await waitFor(() => expect(queued()).toContain("Saved"));
    expect(queued().filter((message) => message === "You’re signed in.")).toHaveLength(1);
    expect(queued().indexOf("You’re signed in.")).toBeLessThan(queued().indexOf("Saved"));
    expect(focus.mock.calls.some(([target, kind]) => target === opener.current && kind === "focus")).toBe(true);
    expect(screen.getByTestId("saved")).toHaveTextContent("true");

    // Once: a later sign-in does nothing more.
    await act(async () => setAuth(SIGNED_OUT));
    await act(async () => setAuth(SIGNED_IN));
    await waitFor(() => expect(calls.savedIds).toHaveBeenCalledTimes(2));
    expect(calls.save).toHaveBeenCalledTimes(1);
  });

  it("cancelled: silent, the sheet stays, and the pending save is dropped", async () => {
    const { signInWithProvider, held } = heldSignIn();
    const calls = await renderPrompt(signInWithProvider);
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Apple" }));
    await act(async () => held[0]?.result.resolve("cancelled"));
    expect(promptOpen()).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(queued()).toEqual([]);
    // Signing in some other way later doesn't save it.
    await act(async () => setAuth(SIGNED_IN));
    await waitFor(() => expect(calls.savedIds).toHaveBeenCalledTimes(1));
    expect(calls.save).not.toHaveBeenCalled();
  });

  it("failed: the error in the sheet, Sign in and Create an account still there, and the pending save dropped", async () => {
    const { signInWithProvider, held } = heldSignIn();
    const calls = await renderPrompt(signInWithProvider);
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    await act(async () => held[0]?.result.reject(new AuthApiError("Banned", 403, "user_banned")));
    expect(promptOpen()).toBe(true);
    expect(screen.getByRole("alert")).toHaveTextContent("This account can’t sign in. Contact Sheltüh support.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create an account" })).toBeTruthy();
    await act(async () => setAuth(SIGNED_IN));
    await waitFor(() => expect(calls.savedIds).toHaveBeenCalledTimes(1));
    expect(calls.save).not.toHaveBeenCalled();
  });

  it("closed while it signs in: the sign-in completes and is said, but the save isn't done", async () => {
    const { signInWithProvider, held } = heldSignIn();
    const calls = await renderPrompt(signInWithProvider);
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    await act(async () => held[0]?.options?.onToken?.());
    const closes = screen.getAllByRole("button", { name: "Close" });
    await fireEvent.press(closes[closes.length - 1]!);
    await waitFor(() => expect(promptOpen()).toBe(false));
    await act(async () => {
      setAuth(SIGNED_IN);
      held[0]?.result.resolve("signed-in");
    });
    await waitFor(() => expect(calls.savedIds).toHaveBeenCalledTimes(1));
    expect(queued()).toContain("You’re signed in.");
    expect(calls.save).not.toHaveBeenCalled();
  });

  it("a new tap after a cancel records the save again", async () => {
    const { signInWithProvider, held } = heldSignIn();
    const calls = await renderPrompt(signInWithProvider);
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    await act(async () => held[0]?.result.resolve("cancelled"));
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    await act(async () => {
      setAuth(SIGNED_IN);
      held[1]?.result.resolve("signed-in");
    });
    await waitFor(() => expect(calls.save).toHaveBeenCalledTimes(1));
  });
});
