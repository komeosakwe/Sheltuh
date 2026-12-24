import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AuthApiError } from "@supabase/supabase-js";
import * as AppleAuthentication from "expo-apple-authentication";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Alert, Platform, Pressable, StyleSheet, Text, type HostInstance } from "react-native";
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
jest.mock("expo-apple-authentication", () => jest.requireActual<typeof import("./social-mocks")>("./social-mocks").appleAuthenticationMock());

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
const SIGNED_IN: AuthState = { status: "signed-in", userId: "fan-1", email: "fan@example.com", isAdmin: false, emailConfirmed: true, providers: ["google"] };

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
/** What was said queued (announceQueued), in order. */
const queued = () => jest.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mock.calls.map(([message]) => message);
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

describe("Apple's button is never shorter than Google's (HIG)", () => {
  const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 358, height } } });

  it("grows with Google's title when it wraps at large text sizes, and never shrinks below its own height", async () => {
    mockLargeText = true;
    await renderBlock(fakeAuth(SIGNED_OUT));
    const google = screen.getByRole("button", { name: "Continue with Google" });
    await act(async () => fireEvent(google, "layout", layout(89)));
    expect(flat(screen.getByTestId("apple-button").props.style)).toMatchObject({ width: "100%", height: 89 });
    await act(async () => fireEvent(google, "layout", layout(56)));
    expect(flat(screen.getByTestId("apple-button").props.style)).toMatchObject({ height: 56 });
  });

  it("stays 48 while Google is 48", async () => {
    await renderBlock(fakeAuth(SIGNED_OUT));
    await act(async () => fireEvent(screen.getByRole("button", { name: "Continue with Google" }), "layout", layout(48)));
    expect(flat(screen.getByTestId("apple-button").props.style)).toMatchObject({ height: 48 });
  });
});

describe("Google's keyboard focus", () => {
  it("draws the house ring on Android, where the system draws none, and takes it away on blur", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    await renderBlock(fakeAuth(SIGNED_OUT));
    const google = screen.getByRole("button", { name: "Continue with Google" });
    expect(screen.queryByTestId("google-focus-ring", { includeHiddenElements: true })).toBeNull();
    await act(async () => fireEvent(google, "focus"));
    const ring = screen.getByTestId("google-focus-ring", { includeHiddenElements: true });
    expect(flat(ring.props.style)).toMatchObject({ borderWidth: 2, borderColor: dark.foreground, position: "absolute", top: -5, left: -5 });
    expect(ring.props.pointerEvents).toBe("none");
    await act(async () => fireEvent(google, "blur"));
    expect(screen.queryByTestId("google-focus-ring", { includeHiddenElements: true })).toBeNull();
  });

  it("leaves iOS's Full Keyboard Access to draw its own", async () => {
    await renderBlock(fakeAuth(SIGNED_OUT));
    await act(async () => fireEvent(screen.getByRole("button", { name: "Continue with Google" }), "focus"));
    expect(screen.queryByTestId("google-focus-ring", { includeHiddenElements: true })).toBeNull();
  });
});

describe("the words name only what's offered", () => {
  it.each([
    [["apple", "google"], "ios", true, "Apple or Google", "Signed up with Apple or Google? Use the button above."],
    [["apple"], "ios", true, "Apple", "Signed up with Apple? Use the button above."],
    [["google"], "ios", false, "Google", "Signed up with Google? Use the button above."],
    [["google"], "android", true, "Google", "Signed up with Google? Use the button above. With Apple? Tap “Forgot password?” to set one."],
    [["google"], "android", false, "Google", "Signed up with Google? Use the button above."],
  ] as const)("%j on %s (flag lists Apple: %s)", (offered, platform, listsApple, names, help) => {
    expect(providerNote(offered)).toBe(`${names} signs you in, or creates your account if you’re new.`);
    expect(providerLegalLead(offered)).toBe(`${names} signs you in, or creates your account if you’re new. By continuing you agree to Sheltüh’s`);
    expect(providerPasswordHelp(offered, platform, listsApple)).toBe(help);
    expect(wrongPasswordWithProviders(offered)).toBe(`That email and password don’t match. If you signed up with ${names}, use that button above.`);
    expect(doorProviderPointer(offered)).toBe(
      `Signed up with ${names}? On a shared phone, set a password with “Forgot password?” and sign in with email here.`,
    );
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
    // Queued: these land as the provider's sheet comes and goes, while VoiceOver is saying where its focus is.
    expect(queued()).toContain("Opening Google…");
    expect(screen.getByRole("button", { name: "Continue with Google", busy: true })).toBeTruthy();
    expect(screen.getByTestId("apple-button").props.accessibilityState).toEqual({ busy: true });

    await fireEvent.press(screen.getByRole("button", { name: "Continue with Apple" }));
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    expect(signInWithProvider).toHaveBeenCalledTimes(1);

    await act(async () => held[0]?.options?.onToken?.());
    expect(screen.getByText("Signing in…")).toBeTruthy();
    expect(screen.queryByText("Opening Google…")).toBeNull();
    expect(queued()).toContain("Signing in…");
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

  it("cancelled: silent. Busy ends, no error, nothing said; iOS gives focus back to the button itself", async () => {
    const { signInWithProvider, held } = heldSignIn();
    await renderBlock(fakeAuth(SIGNED_OUT, { signInWithProvider }));
    const google = screen.getByRole("button", { name: "Continue with Google" });
    await fireEvent.press(google);
    announce.mockClear();
    jest.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mockClear();
    await act(async () => held[0]?.result.resolve("cancelled"));
    expect(screen.queryByText("Opening Google…")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(announce).not.toHaveBeenCalled();
    expect(queued()).toEqual([]);
    expect(screen.getByRole("button", { name: "Continue with Google", busy: false })).toBeTruthy();
    await act(async () => undefined);
    expect(focus).not.toHaveBeenCalled();
    // A new tap starts again.
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    expect(signInWithProvider).toHaveBeenCalledTimes(2);
  });

  it("failed, but said by the caller (a closed sheet's alert): no error line and nothing said here, so never twice", async () => {
    const { signInWithProvider, held } = heldSignIn();
    const onSettled = jest.fn(() => true);
    await renderBlock(
      fakeAuth(SIGNED_OUT, { signInWithProvider }),
      dark,
      <ProviderButtons providers={["apple", "google"]} placement="sheet" onSettled={onSettled} />,
    );
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    await act(async () => held[0]?.result.reject(new SocialSignInError("google", "failed")));
    expect(onSettled).toHaveBeenCalledWith({ provider: "google" }, "failed", "Couldn’t sign in with Google. Try again, or use email.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(queued()).not.toContain("Couldn’t sign in with Google. Try again, or use email.");
  });

  it("cancelled on Android: focus goes back to Google (its picker doesn't give it back)", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    const { signInWithProvider, held } = heldSignIn();
    await renderBlock(fakeAuth(SIGNED_OUT, { signInWithProvider }));
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    await act(async () => held[0]?.result.resolve("cancelled"));
    await waitFor(() => expect(focus).toHaveBeenCalledWith(expect.anything(), "focus"));
  });

  it.each([
    [new AuthApiError("Unverified", 422, "provider_email_needs_verification"), "google", "Your Google account’s email isn’t verified yet. Verify it with Google, then try again, or use email."],
    [new SocialSignInError("apple", "no-email"), "apple", "Apple didn’t share an email for this account. Use Continue with Google instead."],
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
    expect(queued().filter((said) => said === message)).toHaveLength(1);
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
    expect(screen.getByText("Signed up with Google? Use the button above. With Apple? Tap “Forgot password?” to set one.")).toBeTruthy();
    expect(await screen.findByRole("alert")).toHaveTextContent("That email and password don’t match. If you signed up with Google, use that button above.");
  });

  it("on Android without Apple in the flag, Google only", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    flag("google");
    await renderForm(["google"]);
    expect(screen.getByText("Signed up with Google? Use the button above.")).toBeTruthy();
  });

  it("submitting the email form clears the provider's error line", async () => {
    const { signInWithProvider, held } = heldSignIn();
    function SignInScreen() {
      const [formSubmits, setFormSubmits] = useState(0);
      return (
        <>
          <ProviderButtons providers={["apple", "google"]} placement="screen" formSubmits={formSubmits} />
          <SignInForm providers={["apple", "google"]} onForgotPassword={jest.fn()} onSubmit={() => setFormSubmits((count) => count + 1)} />
        </>
      );
    }
    await renderBlock(fakeAuth(SIGNED_OUT, { signInWithProvider, signIn: jest.fn(wrong) }), dark, <SignInScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    await act(async () => held[0]?.result.reject(new SocialSignInError("google", "failed")));
    expect(screen.getByText("Couldn’t sign in with Google. Try again, or use email.")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(/^Email/), "fan@example.com");
    await fireEvent.changeText(screen.getByLabelText(/^Password/), "wrong");
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.queryByText("Couldn’t sign in with Google. Try again, or use email.")).toBeNull();
    // Only the email form's own error shows now.
    expect(await screen.findByRole("alert")).toHaveTextContent(/^That email and password don’t match\./);

    // A provider failure that lands after a submit made while it signed in is shown, and said.
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    await act(async () => held[1]?.result.reject(new SocialSignInError("google", "failed")));
    expect(screen.getByText("Couldn’t sign in with Google. Try again, or use email.")).toBeTruthy();
    expect(queued().filter((said) => said === "Couldn’t sign in with Google. Try again, or use email.")).toHaveLength(2);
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
  // Another screen's action asked for signed out (a waitlist join): run once signed in from the prompt.
  const join = jest.fn();
  beforeEach(() => join.mockReset());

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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Join waitlist"
          onPress={() => {
            if (member.requireMember("waitlist", ref, join)) join();
          }}
        />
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

  /**
   * The fan side, signed out; the test's signInWithProvider signs in (sets the state) when it's told to. The prompt is
   * opened from Save, or from `from` (its button and the prompt's title).
   */
  async function renderPrompt(
    signInWithProvider: AuthContextValue["signInWithProvider"],
    from: { button: string; title: string } = { button: "Save", title: "Sign in to save events" },
  ) {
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
    await fireEvent.press(screen.getByRole("button", { name: from.button }));
    await screen.findByRole("header", { name: from.title });
    return calls;
  }

  const promptOpen = () => screen.queryByRole("header", { name: "Sign in to save events" }) !== null;

  it("offers Apple and Google above Sign in and Create an account, with the sheet's privacy line, in App v8's dark sheet", async () => {
    await renderPrompt(jest.fn(async () => "cancelled" as const));
    const names = buttonNames();
    const order = ["Continue with Apple", "Continue with Google", "Sign in", "Create an account"].map((name) => names.indexOf(name));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(screen.getByText("Apple or Google signs you in, or creates your account if you’re new. By continuing you agree to Sheltüh’s")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toBeTruthy();
    // On the dark sheet, Apple's white button (Apple's rule: contrast with what's behind it).
    expect(screen.getByTestId("apple-button").props.buttonStyle).toBe(AppleAuthentication.AppleAuthenticationButtonStyle.WHITE);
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
    // "Opening Apple…" is said as the tap lands; the cancel itself says nothing.
    expect(queued()).toEqual(["Opening Apple…"]);
    await act(async () => held[0]?.result.resolve("cancelled"));
    expect(promptOpen()).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(queued()).toEqual(["Opening Apple…"]);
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

  it("closed while it signs in, then failed: the failure is said in an alert, as the sheet's error line has gone", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const { signInWithProvider, held } = heldSignIn();
    await renderPrompt(signInWithProvider);
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    await act(async () => held[0]?.options?.onToken?.());
    const closes = screen.getAllByRole("button", { name: "Close" });
    await fireEvent.press(closes[closes.length - 1]!);
    await waitFor(() => expect(promptOpen()).toBe(false));
    await act(async () => held[0]?.result.reject(new AuthApiError("Banned", 403, "user_banned")));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith("Couldn’t sign in", "This account can’t sign in. Contact Sheltüh support.", expect.anything(), expect.anything());
    // Said once: not in the fading sheet's error line too (iOS keeps a closing Modal's content mounted).
    expect(screen.queryByText("This account can’t sign in. Contact Sheltüh support.", { includeHiddenElements: true })).toBeNull();
    expect(queued()).not.toContain("This account can’t sign in. Contact Sheltüh support.");
  });

  /** Taps Google in the prompt, closes it, opens it again from Save and taps Google again (refused: one at a time). */
  async function closeReopenTapAgain(signInWithProvider: AuthContextValue["signInWithProvider"]) {
    const calls = await renderPrompt(signInWithProvider);
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    const closes = screen.getAllByRole("button", { name: "Close" });
    await fireEvent.press(closes[closes.length - 1]!);
    await waitFor(() => expect(promptOpen()).toBe(false));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(promptOpen()).toBe(true));
    await fireEvent.press(screen.getAllByRole("button", { name: "Continue with Google" }).at(-1)!);
    return calls;
  }

  it("closed, opened again and tapped again while the first still signs in: its success still closes the sheet and is said", async () => {
    const first = deferred<ProviderSignInResult>();
    const signInWithProvider = jest
      .fn<Promise<ProviderSignInResult>, [OAuthProvider, ProviderSignInOptions?]>()
      .mockImplementationOnce(() => first.promise)
      // One sign-in at a time: AuthProvider refuses the second as cancelled.
      .mockImplementationOnce(async () => "cancelled");
    await closeReopenTapAgain(signInWithProvider);
    expect(signInWithProvider).toHaveBeenCalledTimes(2);
    expect(promptOpen()).toBe(true);
    await act(async () => {
      setAuth(SIGNED_IN);
      first.resolve("signed-in");
    });
    await waitFor(() => expect(promptOpen()).toBe(false));
    expect(queued().filter((message) => message === "You’re signed in.")).toHaveLength(1);
  });

  it("closed, opened again and tapped again while the first still signs in: its failure is still said", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const first = deferred<ProviderSignInResult>();
    const signInWithProvider = jest
      .fn<Promise<ProviderSignInResult>, [OAuthProvider, ProviderSignInOptions?]>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(async () => "cancelled");
    await closeReopenTapAgain(signInWithProvider);
    await act(async () => first.reject(new AuthApiError("Banned", 403, "user_banned")));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith("Couldn’t sign in", "This account can’t sign in. Contact Sheltüh support.", expect.anything(), expect.anything());
    expect(promptOpen()).toBe(true);
  });

  it("open, then failed: the sheet's error line says it, and there's no alert as well", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const { signInWithProvider, held } = heldSignIn();
    await renderPrompt(signInWithProvider);
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    await act(async () => held[0]?.result.reject(new AuthApiError("Banned", 403, "user_banned")));
    expect(screen.getByRole("alert")).toHaveTextContent("This account can’t sign in. Contact Sheltüh support.");
    expect(alert).not.toHaveBeenCalled();
  });

  it("left for Sign in while a provider is busy: its outcome no longer drops the save the sign-in screen will do", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const { signInWithProvider, held } = heldSignIn();
    const calls = await renderPrompt(signInWithProvider);
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(promptOpen()).toBe(false));
    await act(async () => held[0]?.result.reject(new SocialSignInError("google", "failed")));
    expect(alert).not.toHaveBeenCalled();
    expect(queued()).not.toContain("You’re signed in.");
    // Signed in from the sign-in screen: the save is done once.
    await act(async () => setAuth(SIGNED_IN));
    await waitFor(() => expect(calls.save).toHaveBeenCalledTimes(1));
  });

  const WAITLIST = { button: "Join waitlist", title: "Sign in to join the waitlist" };

  it("from a waitlist join: signed in with Google, the join runs once (another screen's pending action)", async () => {
    const { signInWithProvider, held } = heldSignIn();
    const calls = await renderPrompt(signInWithProvider, WAITLIST);
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    expect(join).not.toHaveBeenCalled();
    await act(async () => {
      setAuth(SIGNED_IN);
      held[0]?.result.resolve("signed-in");
    });
    await waitFor(() => expect(join).toHaveBeenCalledTimes(1));
    expect(calls.save).not.toHaveBeenCalled();
    // Once: a later sign-in runs it no more.
    await act(async () => setAuth(SIGNED_OUT));
    await act(async () => setAuth(SIGNED_IN));
    await waitFor(() => expect(calls.savedIds).toHaveBeenCalledTimes(2));
    expect(join).toHaveBeenCalledTimes(1);
  });

  it("from a waitlist join: cancelled, the join is dropped", async () => {
    const { signInWithProvider, held } = heldSignIn();
    const calls = await renderPrompt(signInWithProvider, WAITLIST);
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    await act(async () => held[0]?.result.resolve("cancelled"));
    await act(async () => setAuth(SIGNED_IN));
    await waitFor(() => expect(calls.savedIds).toHaveBeenCalledTimes(1));
    expect(join).not.toHaveBeenCalled();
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
