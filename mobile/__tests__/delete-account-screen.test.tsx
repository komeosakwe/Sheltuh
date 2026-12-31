import * as WebBrowser from "expo-web-browser";
import { AuthApiError } from "@supabase/supabase-js";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Alert, AppState, BackHandler, Linking, Platform, StyleSheet, type AlertButton, type AppStateStatus } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import DeleteAccountRoute from "~/app/(fan)/delete-account";
import { ApiError, OFFLINE_MESSAGE, type ApiClient, type RequestOptions } from "~/api/client";
import { AuthContext, CleanupFailedError, ReauthError, type AccountCheck, type AuthContextValue, type AuthState, type Reauthentication } from "~/auth/AuthProvider";
import { SocialSignInError, type OAuthProvider } from "~/auth/social-sign-in";
import {
  ADMIN_HEADING,
  ADMIN_REFUSED,
  SUPPORT_BODY,
  SUPPORT_HEADING,
  CANCEL_FAILED,
  CANCEL_TRY_AGAIN,
  CONFIRM_REFUSED,
  CONFIRMED_ANNOUNCEMENT,
  DELETED_ANNOUNCEMENT,
  DELETED_APPLE,
  DELETED_APPLE_ASKED,
  DELETED_TITLE,
  HOST_NO_LONGER,
  HOST_REFUSED,
  SUPPORT_DELETES,
  LEFT_APP_LINE,
  BY_EMAIL_BODY,
  BY_EMAIL_TITLE,
  DELETION_UNAVAILABLE,
  SUPPORT_LINK,
  SUPPORT_MAILTO,
  LOAD_SERVER_FAILED,
  MAYBE_DELETED,
  NO_MAIL_APP,
  NOT_DELETED,
  OPEN_REQUEST_HEADING,
  OPEN_REQUEST_NOTE,
  REQUEST_CANCELLED,
  REQUEST_FAILED,
  REQUEST_SENT,
  REQUEST_TOO_MANY,
  REQUEST_TRY_AGAIN,
  REQUEST_UNAVAILABLE,
  SIGNED_OUT_BY_SERVER,
  UNCONFIGURED_LINE,
  UNSURE_CONFIRM,
  UNSURE_DELETED,
} from "~/fan/delete-account/words";
import {
  deletedWithAccount,
  deletedWithHostAccount,
  DELETED_WITH_ACCOUNT,
  HOST_KEPT_ITEM,
  KEPT_AFTER_DELETION,
  keptAfterDeletion,
  ORGANISER_APPLICATION_ITEM,
  type AccountDeletionState,
} from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { fakeAuth, fakeReauth } from "./fake-auth";
import { fakeApi } from "./fan-fixtures";

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) };
const mockNavigation = { setOptions: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useNavigation: () => mockNavigation }));

let mockApi: ApiClient | null = null;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

let mockOffered: readonly OAuthProvider[] = [];
jest.mock("~/auth/useOfferedProviders", () => ({ useOfferedProviders: () => mockOffered }));

// The phone's Offline door store and recent searches (SQLite, the keychain and files aren't in Jest).
const mockDoor = { pendingCount: jest.fn(async () => 0), wipe: jest.fn(async () => undefined) };
jest.mock("~/door/offline/device", () => ({ deviceDoorStore: () => mockDoor }));
const mockRecent = { clear: jest.fn(async () => undefined) };
jest.mock("~/fan/recent-searches-file", () => ({ deviceRecentSearches: () => mockRecent }));

const EMAIL = "fan@example.com";
const MAILTO = "mailto:support@sheltuh.com.au?subject=Delete%20my%20account";
const signedIn = (providers?: string[]): AuthState => ({ status: "signed-in", userId: "u", email: EMAIL, isAdmin: false, emailConfirmed: true, ...(providers ? { providers } : {}) });

function deletionState(overrides: Partial<AccountDeletionState> = {}): AccountDeletionState {
  return { mode: "delete", recentSignIn: false, withdrawsBuyerDetails: true, upcoming: { bought: 0, received: 0 }, ...overrides };
}

/** A promise and its resolve and reject, for an answer that waits until the test says. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Route = (path: string, options: RequestOptions) => unknown;

/**
 * The API: GET answers `preview` (a function per call), DELETE answers `onDelete`, a host's request and its cancel
 * (POST) answer `onRequest`.
 */
function api(preview: AccountDeletionState | (() => unknown), onDelete: Route = () => undefined, onRequest: Route = () => undefined) {
  const client = fakeApi((path, options) => {
    if (path.startsWith("/me/account-deletion") && options.method === "POST") return onRequest(path, options);
    if (path === "/me/account-deletion") return typeof preview === "function" ? preview() : preview;
    if (path === "/me" && options.method === "DELETE") return onDelete(path, options);
    throw new Error(`unexpected ${options.method ?? "GET"} ${path}`);
  });
  mockApi = client;
  return client;
}

const deletes = (client: ReturnType<typeof api>) => client.calls.filter((call) => call.options.method === "DELETE");

/**
 * Renders the screen with an auth whose state is React state: signOut signs out (and runs its alsoWipe, as the real
 * one does once the session is gone), unless `overrides` says otherwise.
 */
async function renderScreen(initial: AuthState, overrides: Partial<AuthContextValue> = {}) {
  const handle: { auth: AuthContextValue; setState: (state: AuthState) => void; unmount: () => void } = {
    auth: fakeAuth(initial),
    setState: () => undefined,
    unmount: () => undefined,
  };
  const signOut = jest.fn(async (options?: { alsoWipe?: () => Promise<void> }) => {
    handle.setState({ status: "signed-out" });
    await options?.alsoWipe?.();
  });
  function Harness() {
    const [state, setState] = useState<AuthState>(initial);
    useEffect(() => {
      handle.setState = setState;
    }, []);
    const value = fakeAuth(state, { signOut, ...overrides });
    handle.auth = value;
    return (
      <AuthContext.Provider value={value}>
        <PaletteScope palette={dark}>
          <DeleteAccountRoute />
        </PaletteScope>
      </AuthContext.Provider>
    );
  }
  const view = await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <Harness />
    </SafeAreaProvider>,
  );
  handle.unmount = view.unmount;
  return handle;
}

/** Whether an element sits in a view with the list role. */
function listOf(element: { parent: unknown }): boolean {
  let node: unknown = element.parent;
  while (node && typeof node === "object") {
    const props = "props" in node ? (node.props as { accessibilityRole?: string }) : undefined;
    if (props?.accessibilityRole === "list") return true;
    node = "parent" in node ? node.parent : null;
  }
  return false;
}

/** The Alert's buttons, from its last call. */
function alertButtons(alert: jest.SpyInstance): AlertButton[] {
  const calls = alert.mock.calls;
  return (calls[calls.length - 1]?.[2] as AlertButton[] | undefined) ?? [];
}

async function press(name: string) {
  await fireEvent.press(await screen.findByRole("button", { name }));
}

/** Taps Delete account, then the Alert's Delete. */
async function deleteAndConfirm(alert: jest.SpyInstance) {
  await press("Delete account");
  await act(async () => alertButtons(alert).find((button) => button.text === "Delete")?.onPress?.());
}

describe("Delete account", () => {
  let alert: jest.SpyInstance;
  let announce: jest.SpyInstance;
  let announceQueued: jest.SpyInstance;
  let focus: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    mockOffered = [];
    mockApi = null;
    jest.replaceProperty(Platform, "OS", "ios");
    alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    announceQueued = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined);
    focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  /** The words of the elements focus was sent to, in order. */
  const focusedWords = () =>
    focus.mock.calls.map(([target]: [unknown]) =>
      target && typeof target === "object" && "props" in target ? (target.props as { accessibilityLabel?: string; children?: unknown }).accessibilityLabel ?? (target.props as { children?: unknown }).children : undefined,
    );

  describe("signed out", () => {
    it("says what happens, offers Sign in, and the support email", async () => {
      const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
      await renderScreen({ status: "signed-out" });
      expect(screen.getByRole("header", { name: "Delete account" })).toBeTruthy();
      expect(screen.getByText("Sign in to delete your Sheltüh account. Here’s what happens when you do.")).toBeTruthy();
      for (const item of [...DELETED_WITH_ACCOUNT, ...KEPT_AFTER_DELETION]) expect(screen.getByText(item)).toBeTruthy();
      // Each list is said as one (role list), its squares hidden.
      for (const item of [DELETED_WITH_ACCOUNT[0] ?? "", KEPT_AFTER_DELETION[0] ?? ""]) expect(listOf(screen.getByText(item))).toBe(true);
      await press("Sign in");
      expect(mockRouter.push).toHaveBeenCalledWith("/account/sign-in");
      await fireEvent.press(screen.getByRole("link", { name: "Email support@sheltuh.com.au" }));
      expect(openURL).toHaveBeenCalledWith(MAILTO);
      expect(screen.queryByText(SIGNED_OUT_BY_SERVER)).toBeNull();
    });

    it("without auth set up (a build with no Supabase), says so, points at the web, and shows the lists but no Sign in", async () => {
      await renderScreen({ status: "unconfigured", problems: [] });
      expect(screen.getByText(UNCONFIGURED_LINE)).toBeTruthy();
      expect(screen.getByRole("link", { name: "Delete at sheltuh.com.au" })).toBeTruthy();
      expect(screen.queryByText("Sign in to delete your Sheltüh account. Here’s what happens when you do.")).toBeNull();
      expect(screen.getByText(DELETED_WITH_ACCOUNT[0] ?? "")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    });

    it("gives the address in an Alert when no email app opens", async () => {
      jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no handler"));
      await renderScreen({ status: "signed-out" });
      await fireEvent.press(screen.getByRole("link", { name: "Email support@sheltuh.com.au" }));
      await waitFor(() => expect(alert).toHaveBeenCalledWith(NO_MAIL_APP.title, NO_MAIL_APP.message));
      expect(NO_MAIL_APP.message).toBe("Email support@sheltuh.com.au with the subject “Delete my account”.");
    });
  });

  it("while it loads, shows a busy placeholder", async () => {
    const answer = deferred<AccountDeletionState>();
    api(() => answer.promise);
    await renderScreen(signedIn());
    expect(screen.getByLabelText("Loading your account").props.accessibilityState).toMatchObject({ busy: true });
    await act(async () => answer.resolve(deletionState()));
    expect(await screen.findByText("Signed in as")).toBeTruthy();
  });

  it("says when it couldn't load, and Try again loads it", async () => {
    let fail = true;
    api(() => {
      if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
      return deletionState({ recentSignIn: true });
    });
    await renderScreen(signedIn());
    expect(await screen.findByRole("header", { name: "Couldn’t load your account" })).toBeTruthy();
    expect(screen.getByText(OFFLINE_MESSAGE)).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(`Couldn’t load your account. ${OFFLINE_MESSAGE}`);
    fail = false;
    await press("Try again");
    expect(await screen.findByRole("button", { name: "Delete account" })).toBeTruthy();
  });

  it("on a 401 while loading, re-checks the session: over, it's the signed-out state with its line, not Try again", async () => {
    const answer = deferred<AccountDeletionState>();
    api(() => answer.promise);
    const recheckSession = jest.fn(async () => {
      handle.setState({ status: "signed-out" });
      return "signed-out" as const;
    });
    const handle = await renderScreen(signedIn(), { recheckSession });
    await act(async () => answer.reject(new ApiError(401, "Signed out.")));
    expect(await screen.findByText(SIGNED_OUT_BY_SERVER)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(recheckSession).toHaveBeenCalledTimes(1);
  });

  it("on a 401 while loading with the session still good, says it couldn't load, with Try again", async () => {
    api(() => {
      throw new ApiError(401, "Signed out.");
    });
    await renderScreen(signedIn());
    expect(await screen.findByRole("header", { name: "Couldn’t load your account" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it.each([
    [new ApiError(502, "Request failed (502)."), LOAD_SERVER_FAILED],
    [new ApiError(500, "Internal error."), LOAD_SERVER_FAILED],
    [new ApiError(429, "Too many.", undefined, {}, 60_000), "Too many tries. Try again in 1 minute."],
  ])("words a failed load (%s) for people", async (error, line) => {
    api(() => {
      throw error;
    });
    await renderScreen(signedIn());
    expect(await screen.findByText(line)).toBeTruthy();
  });

  it("once loaded, moves focus to the title, once", async () => {
    api(deletionState());
    await renderScreen(signedIn());
    await screen.findByRole("header", { name: "Confirm it’s you" });
    await waitFor(() => expect(focusedWords()).toEqual(["Delete account"]));
    expect(focus.mock.calls[0]?.[1]).toBe("focus");
  });

  it("with no email to name, says “your Sheltüh account”", async () => {
    api(deletionState({ upcoming: { bought: 1, received: 0 } }));
    await renderScreen({ status: "signed-in", userId: "u", email: undefined, isAdmin: false, emailConfirmed: true });
    expect(await screen.findByText("your Sheltüh account")).toBeTruthy();
    expect(screen.getByText(/Their QR codes were emailed to you\./)).toBeTruthy();
  });

  it("with a stored session it can't refresh, says so and tries the session again", async () => {
    const handle = await renderScreen({ status: "offline" });
    expect(screen.getByText(OFFLINE_MESSAGE)).toBeTruthy();
    await press("Try again");
    expect(handle.auth.retrySession).toHaveBeenCalled();
  });

  describe("delete mode", () => {
    it("names the account, leads with upcoming tickets, words the lists for an unconfirmed email, and links the privacy policy", async () => {
      const openBrowser = jest.spyOn(WebBrowser, "openBrowserAsync").mockResolvedValue({ type: WebBrowser.WebBrowserResultType.DISMISS });
      api(deletionState({ upcoming: { bought: 2, received: 1 }, withdrawsBuyerDetails: false }));
      await renderScreen(signedIn());
      expect(await screen.findByText(EMAIL)).toBeTruthy();
      expect(screen.getByText(EMAIL).props.selectable).toBe(true);
      expect(screen.getByText("You have tickets for upcoming events")).toBeTruthy();
      expect(screen.getByText("Bought: 2 events")).toBeTruthy();
      expect(screen.getByText("Sent to you: 1 event")).toBeTruthy();
      expect(screen.getByText(/Their QR codes were emailed to fan@example\.com\./)).toBeTruthy();
      for (const item of [...deletedWithAccount(false), ...keptAfterDeletion(false)]) expect(screen.getByText(item)).toBeTruthy();
      await fireEvent.press(screen.getByRole("link", { name: "Privacy policy" }));
      expect(openBrowser).toHaveBeenCalledWith(expect.stringMatching(/\/privacy$/));
    });

    it("shows no tickets block when there are none", async () => {
      api(deletionState());
      await renderScreen(signedIn());
      await screen.findByText("Signed in as");
      expect(screen.queryByText("You have tickets for upcoming events")).toBeNull();
    });

    it("signed in recently: a red Delete account that asks first, and Cancel does nothing", async () => {
      const client = api(deletionState({ recentSignIn: true }));
      await renderScreen(signedIn());
      const button = await screen.findByRole("button", { name: "Delete account" });
      // The danger look: a red stroke and label, no fill.
      expect(StyleSheet.flatten(button.props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: dark.danger, borderWidth: 1.5 });
      expect(screen.queryByLabelText(/Password/)).toBeNull();
      await press("Delete account");
      expect(alert).toHaveBeenCalledWith(
        "Delete your account?",
        "This can’t be undone. You’ll be signed out on every device. Tickets you’ve bought still work from your emails.",
        expect.any(Array),
        { cancelable: true },
      );
      expect(alertButtons(alert).map((b) => [b.text, b.style])).toEqual([
        ["Cancel", "cancel"],
        ["Delete", "destructive"],
      ]);
      await act(async () => alertButtons(alert).find((b) => b.text === "Cancel")?.onPress?.());
      expect(deletes(client)).toHaveLength(0);
    });

    it("deletes with the app's session, signs out wiping the door and recent searches, and says it's deleted", async () => {
      const client = api(deletionState({ recentSignIn: true }));
      const handle = await renderScreen(signedIn());
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(deletes(client)).toHaveLength(1);
      expect(deletes(client)[0]?.options).toMatchObject({ body: { confirm: "DELETE" }, noContent: true, successStatus: 204 });
      expect(deletes(client)[0]?.options.getToken).toBeUndefined();
      expect(handle.auth.signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function), accountDeleted: true });
      expect(mockDoor.wipe).toHaveBeenCalledTimes(1);
      expect(mockRecent.clear).toHaveBeenCalledTimes(1);
      // Stays Deleted, signed out as it now is.
      expect(screen.getByText("We’ve deleted your Sheltüh account and signed you out on every device.")).toBeTruthy();
      expect(screen.getByText("Tickets you’ve bought still work. Use the QR codes in your emails.")).toBeTruthy();
      expect(screen.queryByText(DELETED_APPLE)).toBeNull();
      expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
      await waitFor(() => expect(announceQueued).toHaveBeenCalledWith(DELETED_ANNOUNCEMENT, { queue: true }));
      expect(focusedWords()).toContain(DELETED_TITLE);
      await press("Done");
      expect(mockRouter.replace).toHaveBeenCalledWith("/");
    });

    it("still says it's deleted when this phone couldn't clear its saved data", async () => {
      api(deletionState({ recentSignIn: true }));
      await renderScreen(signedIn(), { signOut: jest.fn(async () => Promise.reject(new CleanupFailedError())) });
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(await screen.findByText(/couldn’t clear its saved data/)).toBeTruthy();
    });

    it("keeps Back from leaving while it deletes", async () => {
      const answer = deferred<undefined>();
      api(deletionState({ recentSignIn: true }), () => answer.promise);
      const backHandler = jest.spyOn(BackHandler, "addEventListener");
      await renderScreen(signedIn());
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(screen.getByRole("button", { name: "Deleting…" }).props.accessibilityState).toMatchObject({ busy: true });
      // Shown dimmed, and said so.
      expect(screen.getByRole("button", { name: "Back" }).props.accessibilityState).toMatchObject({ disabled: true });
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      expect(mockRouter.back).not.toHaveBeenCalled();
      expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });
      expect(backHandler).toHaveBeenCalledWith("hardwareBackPress", expect.any(Function));
      await act(async () => answer.resolve(undefined));
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
      expect(screen.getByRole("button", { name: "Back" }).props.accessibilityState).toMatchObject({ disabled: false });
    });

    it.each([
      [new ApiError(429, "Too many.", undefined, {}, 150_000), "Too many tries. Try again in 3 minutes."],
      [new ApiError(429, "Too many.", undefined, {}, null), "Too many tries. Wait an hour, then try again."],
      [new ApiError(503, "Busy.", undefined, { code: "try_again" }, 5000), "Your account was busy with something else, so nothing was deleted. Try again in a few seconds."],
      [new ApiError(400, "Type DELETE.", undefined, { code: "confirm_required" }), NOT_DELETED],
      [new ApiError(503, "Not yet.", undefined, { code: "account_deletion_unavailable" }), DELETION_UNAVAILABLE],
    ])("says a refused deletion (%s) under the button, and stays", async (error, line) => {
      api(deletionState({ recentSignIn: true }), () => {
        throw error;
      });
      await renderScreen(signedIn());
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByText(line)).toBeTruthy();
      expect(screen.getByTestId("delete-error").props.accessibilityRole).toBe("alert");
      // Queued: the line lands as the delete Alert closes, while VoiceOver says where focus went back to.
      expect(announceQueued).toHaveBeenCalledWith(line, { queue: true });
      expect(screen.getByRole("button", { name: "Delete account" })).toBeTruthy();
    });

    it.each([
      ["exists", MAYBE_DELETED],
      ["unknown", MAYBE_DELETED],
    ] as const)("with no answer, asks Supabase Auth about the account: %s is never “not deleted”", async (check, line) => {
      api(deletionState({ recentSignIn: true }), () => {
        throw new ApiError(0, OFFLINE_MESSAGE);
      });
      const handle = await renderScreen(signedIn(), { checkAccount: jest.fn(async (): Promise<AccountCheck> => check) });
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByText(line)).toBeTruthy();
      expect(handle.auth.checkAccount).toHaveBeenCalledTimes(1);
      // A token refresh says nothing of a deletion: never asked.
      expect(handle.auth.recheckSession).not.toHaveBeenCalled();
      expect(handle.auth.signOut).not.toHaveBeenCalled();
      expect(screen.queryByText(/wasn’t deleted/)).toBeNull();
    });

    it("with no answer and Supabase Auth saying there's no such user, it was deleted: signs out with the wipe", async () => {
      api(deletionState({ recentSignIn: true }), () => {
        throw new ApiError(0, OFFLINE_MESSAGE);
      });
      const handle = await renderScreen(signedIn(), { checkAccount: jest.fn(async (): Promise<AccountCheck> => "deleted") });
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(handle.auth.signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function), accountDeleted: true });
      expect(mockDoor.wipe).toHaveBeenCalledTimes(1);
    });

    it("after a deletion, a sign-out that fails some other way still shows Deleted, never the account", async () => {
      api(deletionState({ recentSignIn: true }));
      await renderScreen(signedIn(), { signOut: jest.fn(async () => Promise.reject(new Error("still there"))) });
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(screen.queryByText(/couldn’t clear its saved data/)).toBeNull();
    });

    it("on a 401 with the session refused: signed out, with the line, focus on the title, and Sign in", async () => {
      api(deletionState({ recentSignIn: true }), () => {
        throw new ApiError(401, "Signed out.");
      });
      const checkAccount = jest.fn(async (): Promise<AccountCheck> => {
        handle.setState({ status: "signed-out" });
        return "signed-out";
      });
      const handle = await renderScreen(signedIn(), { checkAccount });
      await screen.findByRole("button", { name: "Delete account" });
      focus.mockClear();
      await deleteAndConfirm(alert);
      expect(await screen.findByText(SIGNED_OUT_BY_SERVER)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
      await waitFor(() => expect(focusedWords()).toContain("Delete account"));
      expect(announceQueued).toHaveBeenCalledWith(SIGNED_OUT_BY_SERVER, { queue: true });
      expect(handle.auth.signOut).not.toHaveBeenCalled();
    });

    it("on a 401 and no such user: deleted after all (a try that got no answer went through), with the wipe", async () => {
      api(deletionState({ recentSignIn: true }), () => {
        throw new ApiError(401, "Signed out.");
      });
      const handle = await renderScreen(signedIn(), { checkAccount: jest.fn(async (): Promise<AccountCheck> => "deleted") });
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(handle.auth.signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function), accountDeleted: true });
    });

    it("on a 401 while the session is good: Confirm it's you again, saying why", async () => {
      api(deletionState({ recentSignIn: true }), () => {
        throw new ApiError(401, "Signed out.");
      });
      await renderScreen(signedIn());
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByText(CONFIRM_REFUSED)).toBeTruthy();
      expect(screen.getByRole("header", { name: "Confirm it’s you" })).toBeTruthy();
      await waitFor(() => expect(announceQueued).toHaveBeenCalledWith(CONFIRM_REFUSED, { queue: true }));
      expect(focusedWords()).toContain("Confirm it’s you");
    });

    it("on a 409 host_account, shows host mode and why, with focus on its heading", async () => {
      let preview = deletionState({ recentSignIn: true });
      api(
        () => preview,
        () => {
          preview = deletionState({ mode: "host", recentSignIn: true, host: { name: "Night Owls", requestedAt: null } });
          throw new ApiError(409, "Host.", undefined, { code: "host_account" });
        },
      );
      await renderScreen(signedIn());
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: "Your host page: Night Owls" })).toBeTruthy();
      expect(screen.getByText(HOST_REFUSED)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Request deletion" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
      // Focus to the heading, then why.
      await waitFor(() => expect(announceQueued).toHaveBeenCalledWith(HOST_REFUSED, { queue: true }));
      expect(focusedWords()).toContain("Your host page: Night Owls");
    });

    it("on a 409 host_account for an account that isn't a host's, says support deletes it, with a way to email them", async () => {
      api(deletionState({ recentSignIn: true }), () => {
        throw new ApiError(409, "Host.", undefined, { code: "host_account" });
      });
      await renderScreen(signedIn());
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByText(SUPPORT_DELETES)).toBeTruthy();
      expect(screen.queryByText(HOST_REFUSED)).toBeNull();
      await waitFor(() => expect(announceQueued).toHaveBeenCalledWith(SUPPORT_DELETES, { queue: true }));
      expect(focusedWords()).toContain(SUPPORT_DELETES);
    });

    it("on a 409 admin_account, shows admin mode", async () => {
      let preview = deletionState({ recentSignIn: true });
      api(
        () => preview,
        () => {
          preview = deletionState({ mode: "admin", recentSignIn: true });
          throw new ApiError(409, "Admin.", undefined, { code: "admin_account" });
        },
      );
      await renderScreen(signedIn());
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: ADMIN_HEADING })).toBeTruthy();
      expect(screen.queryByText(HOST_REFUSED)).toBeNull();
      await waitFor(() => expect(announceQueued).toHaveBeenCalledWith(ADMIN_REFUSED, { queue: true }));
      expect(focusedWords()).toContain(ADMIN_HEADING);
    });
  });

  describe("support mode", () => {
    it("our support team closes it: the one neutral line, a way to email them, the lists, and no button", async () => {
      api(deletionState({ mode: "support" }));
      await renderScreen(signedIn());
      expect(await screen.findByRole("header", { name: SUPPORT_HEADING })).toBeTruthy();
      expect(screen.getByText(SUPPORT_BODY)).toBeTruthy();
      expect(screen.getByText(DELETED_WITH_ACCOUNT[0] ?? "")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Request deletion" })).toBeNull();
    });

    it("on a 409 needs_support, shows support mode and says its line", async () => {
      let preview = deletionState({ recentSignIn: true });
      api(
        () => preview,
        () => {
          preview = deletionState({ mode: "support", recentSignIn: true });
          throw new ApiError(409, SUPPORT_BODY, undefined, { code: "needs_support" });
        },
      );
      await renderScreen(signedIn());
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: SUPPORT_HEADING })).toBeTruthy();
      await waitFor(() => expect(announceQueued).toHaveBeenCalledWith(SUPPORT_BODY, { queue: true }));
      expect(focusedWords()).toContain(SUPPORT_HEADING);
    });
  });

  describe("host and admin modes", () => {
    it("a host is told we reply within the days, with what goes and what's kept, and no delete button", async () => {
      const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
      api(deletionState({ mode: "host", host: { name: "Night Owls", requestedAt: null }, upcoming: { bought: 1, received: 0 } }));
      await renderScreen(signedIn());
      expect(await screen.findByRole("header", { name: "Your host page: Night Owls" })).toBeTruthy();
      expect(screen.queryByText(HOST_REFUSED)).toBeNull();
      expect(screen.getByText("Bought: 1 event")).toBeTruthy();
      expect(
        screen.getByText(
          "We’ll reply to fan@example.com within 30 days of your request about closing Night Owls and your account. Some records of sales must be kept by law. If you have upcoming events with tickets sold, we’ll ask you about them first.",
        ),
      ).toBeTruthy();
      expect(screen.getByRole("header", { name: "What goes when your account is closed" })).toBeTruthy();
      expect(screen.queryByRole("header", { name: "What’s deleted straight away" })).toBeNull();
      for (const item of deletedWithHostAccount(true)) expect(screen.getByText(item)).toBeTruthy();
      expect(screen.queryByText(ORGANISER_APPLICATION_ITEM)).toBeNull();
      for (const item of [...keptAfterDeletion(true), HOST_KEPT_ITEM]) expect(screen.getByText(item)).toBeTruthy();
      expect(screen.getByText("You can cancel the request until we start.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Request deletion" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
      await fireEvent.press(screen.getByRole("link", { name: "Email support@sheltuh.com.au" }));
      expect(openURL).toHaveBeenCalledWith(MAILTO);
    });

    it("Request deletion sends the request, shows when we'll reply by, and Cancel request takes it back", async () => {
      const requestedAt = "2026-12-09T03:00:00.000Z";
      const client = api(deletionState({ mode: "host", host: { name: "Night Owls", requestedAt: null } }), undefined, (path) => ({
        requestedAt: path.endsWith("/cancel") ? null : requestedAt,
      }));
      await renderScreen(signedIn());
      await press("Request deletion");
      expect(await screen.findByText("Deletion requested on 9 December 2026")).toBeTruthy();
      expect(screen.getByText("We’ll reply by 8 January 2027. Until then your account and host page work as normal.")).toBeTruthy();
      expect(client.calls.filter((call) => call.options.method === "POST").map((call) => call.path)).toEqual(["/me/account-deletion"]);
      await waitFor(() => expect(announceQueued).toHaveBeenCalledWith(REQUEST_SENT, { queue: true }));
      expect(focus.mock.calls.length).toBeGreaterThan(0);
      expect(screen.queryByRole("button", { name: "Request deletion" })).toBeNull();

      await press("Cancel request");
      expect(await screen.findByRole("button", { name: "Request deletion" })).toBeTruthy();
      expect(client.calls.filter((call) => call.options.method === "POST").map((call) => call.path)).toEqual([
        "/me/account-deletion",
        "/me/account-deletion/cancel",
      ]);
      await waitFor(() => expect(announceQueued).toHaveBeenCalledWith(REQUEST_CANCELLED, { queue: true }));
      expect(focusedWords()).toContain("Request deletion");
    });

    it("shows an open request from the server, with Cancel request", async () => {
      api(deletionState({ mode: "host", host: { name: "Night Owls", requestedAt: "2026-11-30T23:30:00.000Z" } }));
      await renderScreen(signedIn());
      // Melbourne's day, not UTC's.
      expect(await screen.findByText("Deletion requested on 1 December 2026")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Cancel request" })).toBeTruthy();
    });

    it.each([
      [new ApiError(429, "Too many.", undefined, {}, 120_000), REQUEST_TOO_MANY],
      [new ApiError(503, "Not yet.", undefined, { code: "account_deletion_unavailable" }), REQUEST_UNAVAILABLE],
      [new ApiError(503, "Busy.", undefined, { code: "try_again" }, 5000), REQUEST_TRY_AGAIN],
      [new ApiError(0, OFFLINE_MESSAGE), REQUEST_FAILED],
      [new ApiError(500, "Boom."), REQUEST_FAILED],
    ])("says a failed request (%s) under the button", async (error, line) => {
      api(deletionState({ mode: "host", host: { name: "Night Owls", requestedAt: null } }), undefined, () => {
        throw error;
      });
      await renderScreen(signedIn());
      await press("Request deletion");
      expect(await screen.findByText(line)).toBeTruthy();
      expect(screen.getByTestId("host-error").props.accessibilityRole).toBe("alert");
      expect(announceQueued).toHaveBeenCalledWith(line, { queue: true });
      expect(screen.getByRole("button", { name: "Request deletion" })).toBeTruthy();
    });

    it.each([
      [new ApiError(503, "Busy.", undefined, { code: "try_again" }, 5000), CANCEL_TRY_AGAIN],
      [new ApiError(500, "Boom."), CANCEL_FAILED],
    ])("says a failed cancel (%s) under its button", async (error, line) => {
      api(deletionState({ mode: "host", host: { name: "Night Owls", requestedAt: "2026-12-09T03:00:00.000Z" } }), undefined, () => {
        throw error;
      });
      await renderScreen(signedIn());
      await press("Cancel request");
      expect(await screen.findByText(line)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Cancel request" })).toBeTruthy();
    });

    it("in delete mode with a request still open (the host page closed), shows it above the deletion, and cancels it", async () => {
      const requestedAt = "2026-12-09T03:00:00.000Z";
      const client = api(deletionState({ requestedAt }), undefined, () => ({ requestedAt: null }));
      await renderScreen(signedIn());
      expect(await screen.findByRole("header", { name: OPEN_REQUEST_HEADING })).toBeTruthy();
      expect(screen.getByText(OPEN_REQUEST_NOTE)).toBeTruthy();
      expect(screen.getByText("Deletion requested on 9 December 2026")).toBeTruthy();
      expect(screen.getByText("We’ll reply by 8 January 2027. Until then your account works as normal.")).toBeTruthy();
      // The usual deletion is there too, below it.
      expect(screen.getByRole("header", { name: "Confirm it’s you" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Request deletion" })).toBeNull();
      focus.mockClear();
      await press("Cancel request");
      await waitFor(() => expect(screen.queryByRole("header", { name: OPEN_REQUEST_HEADING })).toBeNull());
      expect(client.calls.filter((call) => call.options.method === "POST").map((call) => call.path)).toEqual(["/me/account-deletion/cancel"]);
      await waitFor(() => expect(announceQueued).toHaveBeenCalledWith(REQUEST_CANCELLED, { queue: true }));
      expect(focusedWords()).toContain("Delete account");
      expect(screen.getByRole("header", { name: "Confirm it’s you" })).toBeTruthy();
    });

    it("in delete mode, a cancel that gets a 503 says try again in a few seconds, and the request stays", async () => {
      api(deletionState({ requestedAt: "2026-12-09T03:00:00.000Z" }), undefined, () => {
        throw new ApiError(503, "Busy.", undefined, { code: "try_again" }, 5000);
      });
      await renderScreen(signedIn());
      await press("Cancel request");
      expect(await screen.findByText(CANCEL_TRY_AGAIN)).toBeTruthy();
      expect(screen.getByTestId("open-request-error").props.accessibilityRole).toBe("alert");
      expect(announceQueued).toHaveBeenCalledWith(CANCEL_TRY_AGAIN, { queue: true });
      expect(screen.getByRole("header", { name: OPEN_REQUEST_HEADING })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Cancel request" })).toBeTruthy();
    });

    it("shows no request block in delete mode when none is open", async () => {
      api(deletionState({ requestedAt: null }));
      await renderScreen(signedIn());
      await screen.findByRole("header", { name: "Confirm it’s you" });
      expect(screen.queryByRole("header", { name: OPEN_REQUEST_HEADING })).toBeNull();
    });

    it("a request refused because the account no longer hosts reads it again: delete mode, saying so", async () => {
      let preview = deletionState({ mode: "host", host: { name: "Night Owls", requestedAt: null } });
      api(
        () => preview,
        undefined,
        () => {
          preview = deletionState({ recentSignIn: true });
          throw new ApiError(409, "Delete it.", undefined, { code: "delete_instead" });
        },
      );
      await renderScreen(signedIn());
      await press("Request deletion");
      expect(await screen.findByText(HOST_NO_LONGER)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Delete account" })).toBeTruthy();
      await waitFor(() => expect(focusedWords()).toContain(HOST_NO_LONGER));
    });

    it("a request refused with a 401 and the session over: the signed-out state", async () => {
      api(deletionState({ mode: "host", host: { name: "Night Owls", requestedAt: null } }), undefined, () => {
        throw new ApiError(401, "Signed out.");
      });
      const recheckSession = jest.fn(async () => {
        handle.setState({ status: "signed-out" });
        return "signed-out" as const;
      });
      const handle = await renderScreen(signedIn(), { recheckSession });
      await press("Request deletion");
      expect(await screen.findByText(SIGNED_OUT_BY_SERVER)).toBeTruthy();
    });

    it("an admin is told to email support, with the lists for reference", async () => {
      api(deletionState({ mode: "admin" }));
      await renderScreen(signedIn());
      expect(await screen.findByRole("header", { name: ADMIN_HEADING })).toBeTruthy();
      expect(screen.getByText(/Admin accounts can’t be deleted here\./)).toBeTruthy();
      expect(screen.getByText(DELETED_WITH_ACCOUNT[0] ?? "")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Request deletion" })).toBeNull();
    });
  });

  describe("confirm it's you with the password", () => {
    it("asks for the password; empty, wrong and another account are each said on the field", async () => {
      const reauthenticate = jest.fn(async (_password: string): Promise<Reauthentication> => {
        throw new AuthApiError("Invalid login credentials", 400, "invalid_credentials");
      });
      api(deletionState());
      await renderScreen(signedIn(), { reauthenticate });
      expect(await screen.findByRole("header", { name: "Confirm it’s you" })).toBeTruthy();
      expect(screen.getByText("Enter your password to delete your account. You’ll then have 10 minutes.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();

      await press("Confirm");
      expect(reauthenticate).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Password. Enter your password")).toBeTruthy();
      expect(announce).toHaveBeenCalledWith("Enter your password");

      await fireEvent.changeText(screen.getByLabelText(/^Password/), "wrong");
      await press("Confirm");
      expect(reauthenticate).toHaveBeenCalledWith("wrong");
      expect(await screen.findByLabelText("Password. That password isn’t right. Try again, or reset it.")).toBeTruthy();

      reauthenticate.mockRejectedValueOnce(new ReauthError("different-account"));
      await press("Confirm");
      expect(await screen.findByLabelText(`Password. That’s a different account. Use the password for ${EMAIL}.`)).toBeTruthy();
      reauthenticate.mockRejectedValueOnce(new AuthApiError("Too many", 429, "over_request_rate_limit"));
      await press("Confirm");
      expect(await screen.findByLabelText("Password. Too many tries. Wait a few minutes, then try again.")).toBeTruthy();
    });

    it("once confirmed, moves to Delete account, says so, and deletes with the confirmed session's token", async () => {
      const reauth = fakeReauth("fresh-token");
      const client = api(deletionState(), async (_path, options) => {
        expect(await options.getToken?.()).toBe("fresh-token");
        return undefined;
      });
      const handle = await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
      await fireEvent.changeText(await screen.findByLabelText(/^Password/), "Secret123");
      await fireEvent(screen.getByLabelText(/^Password/), "submitEditing");
      expect(handle.auth.reauthenticate).toHaveBeenCalledWith("Secret123");
      expect(await screen.findByRole("button", { name: "Delete account" })).toBeTruthy();
      expect(screen.queryByLabelText(/^Password/)).toBeNull();
      await waitFor(() => expect(announceQueued).toHaveBeenCalledWith(CONFIRMED_ANNOUNCEMENT, { queue: true }));
      expect(focusedWords()).toContain("Delete account");

      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(deletes(client)).toHaveLength(1);
      expect(deletes(client)[0]?.options.body).toEqual({ confirm: "DELETE" });
      // Used, not ended: the account (and every session of it) is gone.
      expect(reauth.end).not.toHaveBeenCalled();
    });

    it("keeps the confirmation for a retry after a 503, and ends it on leaving", async () => {
      const reauth = fakeReauth("fresh-token");
      let calls = 0;
      const client = api(deletionState(), () => {
        calls += 1;
        throw new ApiError(503, "Busy.", undefined, { code: "try_again" });
      });
      const handle = await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
      await fireEvent.changeText(await screen.findByLabelText(/^Password/), "Secret123");
      await press("Confirm");
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      await screen.findByText(/Your account was busy/);
      await deleteAndConfirm(alert);
      await waitFor(() => expect(calls).toBe(2));
      expect(deletes(client).every((call) => call.options.getToken !== undefined)).toBe(true);
      expect(reauth.end).not.toHaveBeenCalled();
      await act(async () => handle.unmount());
      expect(reauth.end).toHaveBeenCalledTimes(1);
    });

    it("on a 403, goes back to Confirm it's you with the 10-minute line, focus on its heading, the confirmation ended", async () => {
      const reauth = fakeReauth();
      api(deletionState(), () => {
        throw new ApiError(403, "Sign in again.", undefined, { code: "recent_sign_in_required" });
      });
      await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
      await fireEvent.changeText(await screen.findByLabelText(/^Password/), "Secret123");
      await press("Confirm");
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByText("It’s been more than 10 minutes since you confirmed. Enter your password again.")).toBeTruthy();
      expect(screen.getByRole("header", { name: "Confirm it’s you" })).toBeTruthy();
      expect(reauth.end).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(focusedWords()).toContain("Confirm it’s you"));
    });

    it("says the 10-minute line after focus moves to the heading (a 403)", async () => {
      api(deletionState(), () => {
        throw new ApiError(403, "Sign in again.", undefined, { code: "recent_sign_in_required" });
      });
      await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => fakeReauth()) });
      await fireEvent.changeText(await screen.findByLabelText(/^Password/), "Secret123");
      await press("Confirm");
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      const line = "It’s been more than 10 minutes since you confirmed. Enter your password again.";
      await waitFor(() => expect(announceQueued).toHaveBeenCalledWith(line, { queue: true }));
    });

    it("after no answer, asks about the account with the confirmed session's token, not the app's", async () => {
      const reauth = fakeReauth("fresh-token", { checkAccount: jest.fn(async (): Promise<AccountCheck> => "deleted") });
      api(deletionState(), () => {
        throw new ApiError(0, OFFLINE_MESSAGE);
      });
      const handle = await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
      await fireEvent.changeText(await screen.findByLabelText(/^Password/), "Secret123");
      await press("Confirm");
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(reauth.checkAccount).toHaveBeenCalledTimes(1);
      expect(handle.auth.checkAccount).not.toHaveBeenCalled();
      // Asked before the confirmation could be ended (its token would be useless), and it isn't ended after: gone.
      expect(reauth.end).not.toHaveBeenCalled();
    });

    it.each([
      ["signed-in", "confirm again"],
      ["signed-out", "signed out"],
    ] as const)("on a 401 with the confirmed session refused, checks the app's own: %s is %s", async (session, outcome) => {
      const reauth = fakeReauth("fresh-token", { checkAccount: jest.fn(async (): Promise<AccountCheck> => "signed-out") });
      api(deletionState(), () => {
        throw new ApiError(401, "Signed out.");
      });
      const recheckSession = jest.fn(async () => {
        if (session === "signed-out") handle.setState({ status: "signed-out" });
        return session;
      });
      const handle = await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth), recheckSession });
      await fireEvent.changeText(await screen.findByLabelText(/^Password/), "Secret123");
      await press("Confirm");
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      if (outcome === "signed out") expect(await screen.findByText(SIGNED_OUT_BY_SERVER)).toBeTruthy();
      else expect(await screen.findByText(CONFIRM_REFUSED)).toBeTruthy();
      expect(reauth.end).toHaveBeenCalledTimes(1);
      expect(handle.auth.signOut).not.toHaveBeenCalled();
    });

    it("on a 500 with the confirmed session refused, asks to confirm again without saying nothing was deleted", async () => {
      const reauth = fakeReauth("fresh-token", { checkAccount: jest.fn(async (): Promise<AccountCheck> => "signed-out") });
      api(deletionState(), () => {
        throw new ApiError(500, "Boom.");
      });
      const recheckSession = jest.fn(async () => "signed-in" as const);
      await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth), recheckSession });
      await fireEvent.changeText(await screen.findByLabelText(/^Password/), "Secret123");
      await press("Confirm");
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByText(UNSURE_CONFIRM)).toBeTruthy();
      expect(screen.queryByText(CONFIRM_REFUSED)).toBeNull();
      expect(screen.queryByText(/nothing was deleted/i)).toBeNull();
    });

    it("sends nothing when the account changed while the Alert was open, ending the old confirmation", async () => {
      const reauth = fakeReauth("fresh-token");
      const client = api(deletionState());
      const handle = await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
      await fireEvent.changeText(await screen.findByLabelText(/^Password/), "Secret123");
      await press("Confirm");
      await press("Delete account");
      await act(async () => handle.setState({ status: "signed-in", userId: "someone-else", email: "else@example.com", isAdmin: false, emailConfirmed: true }));
      await act(async () => alertButtons(alert).find((button) => button.text === "Delete")?.onPress?.());
      expect(deletes(client)).toHaveLength(0);
      expect(reauth.end).toHaveBeenCalledTimes(1);
      expect(await screen.findByRole("header", { name: "Confirm it’s you" })).toBeTruthy();
    });

    it("never holds a confirmation of another account: it's ended, and step 5 stays", async () => {
      const reauth = fakeReauth("fresh-token", { userId: "someone-else" });
      const client = api(deletionState());
      await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
      await fireEvent.changeText(await screen.findByLabelText(/^Password/), "Secret123");
      await press("Confirm");
      await waitFor(() => expect(reauth.end).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
      expect(deletes(client)).toHaveLength(0);
    });

    it("ends the confirmation when the app goes to the background, and asks again, saying why", async () => {
      const listeners: ((state: AppStateStatus) => void)[] = [];
      jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
        listeners.push(listener as (state: AppStateStatus) => void);
        return { remove: jest.fn() };
      });
      const reauth = fakeReauth("fresh-token");
      api(deletionState());
      await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
      await fireEvent.changeText(await screen.findByLabelText(/^Password/), "Secret123");
      await press("Confirm");
      await screen.findByRole("button", { name: "Delete account" });
      await act(async () => listeners.forEach((listener) => listener("inactive")));
      expect(reauth.end).not.toHaveBeenCalled();
      await act(async () => listeners.forEach((listener) => listener("background")));
      expect(reauth.end).toHaveBeenCalledTimes(1);
      expect(await screen.findByText(LEFT_APP_LINE)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
    });

    it("ends the confirmation once its 10 minutes are up", async () => {
      const timeouts = jest.spyOn(global, "setTimeout");
      const reauth = fakeReauth("fresh-token");
      api(deletionState());
      await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
      await fireEvent.changeText(await screen.findByLabelText(/^Password/), "Secret123");
      await press("Confirm");
      await screen.findByRole("button", { name: "Delete account" });
      const expiry = timeouts.mock.calls.find((call) => call[1] === 10 * 60_000);
      expect(expiry).toBeDefined();
      await act(async () => (expiry?.[0] as () => void)());
      expect(reauth.end).toHaveBeenCalledTimes(1);
      expect(await screen.findByText("It’s been more than 10 minutes since you confirmed. Enter your password again.")).toBeTruthy();
    });

    it("Forgot password? asks, then signs out with the wipe and opens the reset", async () => {
      api(deletionState());
      const handle = await renderScreen(signedIn());
      const forgot = await screen.findByRole("button", { name: "Forgot password?" });
      expect(forgot.props.accessibilityHint).toBe("Signs you out to reset your password");
      await fireEvent.press(forgot);
      expect(alert).toHaveBeenCalledWith(
        "Reset your password?",
        "We’ll sign you out on this phone and email you a code. Setting a new password signs you out on your other devices too. Then sign in again, and you’ll be back here.",
        expect.any(Array),
      );
      await act(async () => alertButtons(alert).find((b) => b.text === "Sign out and reset")?.onPress?.());
      await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/account/reset-password"));
      expect(handle.auth.signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function) });
    });
  });

  describe("confirm it's you with Google", () => {
    beforeEach(() => {
      mockOffered = ["google"];
    });

    it("a Google-only account is offered Google, not a password; confirming moves to Delete account", async () => {
      const reauth = fakeReauth("google-token");
      const client = api(deletionState(), async (_path, options) => {
        expect(await options.getToken?.()).toBe("google-token");
      });
      const reauthenticateWithProvider = jest.fn(async (_provider: OAuthProvider, options?: { onToken?: () => void }) => {
        options?.onToken?.();
        return reauth;
      });
      await renderScreen(signedIn(["google"]), { reauthenticateWithProvider });
      expect(await screen.findByText("Sign in with Google again to delete your account. You’ll then have 10 minutes.")).toBeTruthy();
      expect(screen.queryByLabelText(/^Password/)).toBeNull();
      expect(screen.queryByText("or")).toBeNull();
      await press("Continue with Google");
      expect(reauthenticateWithProvider).toHaveBeenCalledWith("google", expect.objectContaining({ onToken: expect.any(Function) }));
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(deletes(client)[0]?.options.body).toEqual({ confirm: "DELETE" });
    });

    it("with a password too: Google first, then or, then the password", async () => {
      api(deletionState());
      await renderScreen(signedIn(["email", "google"]));
      expect(await screen.findByText("Sign in with Google or your password to delete your account. You’ll then have 10 minutes.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
      expect(screen.getByText("or")).toBeTruthy();
      expect(screen.getByLabelText(/^Password/)).toBeTruthy();
    });

    it("says nothing when the chooser is closed", async () => {
      api(deletionState());
      await renderScreen(signedIn(["google"]), { reauthenticateWithProvider: jest.fn(async () => "cancelled" as const) });
      await press("Continue with Google");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
    });

    it.each([
      [new ReauthError("different-account"), `That’s a different Google account. Choose the one for ${EMAIL}.`],
      [new SocialSignInError("google", "play-services"), "Google sign-in needs Google Play services. Update it, then try again."],
      [new ReauthError("offline"), "You’re offline. Connect, then try again."],
      [new SocialSignInError("google", "failed"), "Couldn’t confirm with Google. Try again."],
    ])("says %s under the Google button", async (error, line) => {
      api(deletionState());
      await renderScreen(signedIn(["google"]), { reauthenticateWithProvider: jest.fn(async () => Promise.reject(error)) });
      await press("Continue with Google");
      expect(await screen.findByText(line)).toBeTruthy();
      expect(announceQueued).toHaveBeenCalledWith(line, { queue: true });
    });

    it("points a Play services failure at the password when there is one", async () => {
      api(deletionState());
      await renderScreen(signedIn(["email", "google"]), {
        reauthenticateWithProvider: jest.fn(async () => Promise.reject(new SocialSignInError("google", "play-services"))),
      });
      await press("Continue with Google");
      expect(await screen.findByText("Google sign-in needs Google Play services. Update it, or use your password.")).toBeTruthy();
    });
  });

  describe("Apple (iOS)", () => {
    beforeEach(() => {
      mockOffered = ["apple", "google"];
    });

    it("needs no Confirm it's you: Apple's sheet confirms, then it deletes with Apple's session and code, no Alert", async () => {
      const reauth = fakeReauth("apple-token", { appleAuthorizationCode: "apple-code" });
      const client = api(deletionState({ recentSignIn: false }), async (_path, options) => {
        expect(await options.getToken?.()).toBe("apple-token");
      });
      const reauthenticateWithProvider = jest.fn(async (_provider: OAuthProvider, options?: { onToken?: () => void }) => {
        options?.onToken?.();
        return reauth;
      });
      // Apple wins even with a password and Google too: only this path revokes Apple's token.
      const handle = await renderScreen(signedIn(["apple", "email", "google"]), { reauthenticateWithProvider });
      expect(await screen.findByText("To confirm, sign in with Apple. Your account is deleted as soon as you do.")).toBeTruthy();
      expect(screen.queryByRole("header", { name: "Confirm it’s you" })).toBeNull();
      expect(screen.getByRole("button", { name: "Delete account" }).props.accessibilityHint).toBe("Asks you to confirm with Apple");
      await press("Delete account");
      expect(alert).not.toHaveBeenCalled();
      expect(reauthenticateWithProvider).toHaveBeenCalledWith("apple", expect.anything());
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(deletes(client)[0]?.options.body).toEqual({ confirm: "DELETE", appleAuthorizationCode: "apple-code" });
      expect(handle.auth.signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function), accountDeleted: true });
      // Apple was asked to revoke with the code, after the API answered: whether it did can't be told, so the softer line.
      expect(screen.getByText(DELETED_APPLE_ASKED)).toBeTruthy();
      expect(screen.queryByText(DELETED_APPLE)).toBeNull();
    });

    it("does nothing, and says nothing, when Apple's sheet is closed", async () => {
      const client = api(deletionState());
      await renderScreen(signedIn(["apple"]), { reauthenticateWithProvider: jest.fn(async () => "cancelled" as const) });
      await press("Delete account");
      expect(deletes(client)).toHaveLength(0);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("button", { name: "Delete account" }).props.accessibilityState).toMatchObject({ busy: false });
    });

    it.each([
      [new ReauthError("different-account"), "That Apple ID isn’t the one for this account, so nothing was deleted. Use the Apple ID you signed up with."],
      [new SocialSignInError("apple", "failed"), "Couldn’t open Sign in with Apple, so nothing was deleted. Try again."],
    ])("refuses %s with nothing deleted, offering support when there's no password", async (error, line) => {
      const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
      const client = api(deletionState());
      await renderScreen(signedIn(["apple"]), { reauthenticateWithProvider: jest.fn(async () => Promise.reject(error)) });
      await press("Delete account");
      expect(await screen.findByText(line)).toBeTruthy();
      expect(deletes(client)).toHaveLength(0);
      expect(screen.getByRole("button", { name: "Delete account" }).props.accessibilityState).toMatchObject({ busy: false });
      expect(screen.queryByRole("button", { name: "Use your password instead" })).toBeNull();
      await fireEvent.press(screen.getByRole("link", { name: "Email support@sheltuh.com.au" }));
      expect(openURL).toHaveBeenCalledWith(MAILTO);
    });

    it("when Apple fails and the account has a password, offers it instead; that deletion says where to remove Sheltüh", async () => {
      const reauth = fakeReauth("password-token");
      const client = api(deletionState());
      await renderScreen(signedIn(["apple", "email"]), {
        reauthenticateWithProvider: jest.fn(async () => Promise.reject(new SocialSignInError("apple", "failed"))),
        reauthenticate: jest.fn(async () => reauth),
      });
      await press("Delete account");
      await press("Use your password instead");
      expect(await screen.findByRole("header", { name: "Confirm it’s you" })).toBeTruthy();
      await waitFor(() => expect(focusedWords()).toContain("Confirm it’s you"));
      await fireEvent.changeText(screen.getByLabelText(/^Password/), "Secret123");
      await press("Confirm");
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(deletes(client)[0]?.options.body).toEqual({ confirm: "DELETE" });
      expect(screen.getByText(DELETED_APPLE)).toBeTruthy();
    });

    it("ends Apple's session after a refused deletion, so the next try asks Apple again", async () => {
      const first = fakeReauth("apple-1", { appleAuthorizationCode: "code-1" });
      const second = fakeReauth("apple-2", { appleAuthorizationCode: "code-2" });
      const reauthenticateWithProvider = jest.fn<Promise<Reauthentication | "cancelled">, [OAuthProvider]>().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
      let fail = true;
      const client = api(deletionState(), () => {
        if (fail) throw new ApiError(503, "Busy.", undefined, { code: "try_again" });
      });
      await renderScreen(signedIn(["apple"]), { reauthenticateWithProvider });
      await press("Delete account");
      expect(await screen.findByText(/Your account was busy/)).toBeTruthy();
      expect(first.end).toHaveBeenCalledTimes(1);
      fail = false;
      await press("Delete account");
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(reauthenticateWithProvider).toHaveBeenCalledTimes(2);
      expect(deletes(client).map((call) => call.options.body)).toEqual([
        { confirm: "DELETE", appleAuthorizationCode: "code-1" },
        { confirm: "DELETE", appleAuthorizationCode: "code-2" },
      ]);
    });
  });

  describe("Apple accounts away from Apple's sheet", () => {
    it("on Android, an Apple-only account is told it can't confirm here, with the web and Forgot password?", async () => {
      jest.replaceProperty(Platform, "OS", "android");
      mockOffered = ["google"];
      const openBrowser = jest.spyOn(WebBrowser, "openBrowserAsync").mockResolvedValue({ type: WebBrowser.WebBrowserResultType.DISMISS });
      api(deletionState());
      await renderScreen(signedIn(["apple"]));
      expect(await screen.findByText(/Your account uses Sign in with Apple, which isn’t available on Android\./)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
      await fireEvent.press(screen.getByRole("link", { name: "Delete at sheltuh.com.au" }));
      expect(openBrowser).toHaveBeenCalledWith(expect.stringMatching(/\/account\/delete$/));
      expect(screen.getByRole("button", { name: "Forgot password?" })).toBeTruthy();
    });

    it("an Apple account deleted with its password (no Apple code) is told where to remove Sheltüh", async () => {
      jest.replaceProperty(Platform, "OS", "android");
      api(deletionState({ recentSignIn: true }));
      await renderScreen(signedIn(["apple", "email"]));
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByText(DELETED_APPLE)).toBeTruthy();
    });
  });

  describe("the deletion's edges", () => {
    /** Confirms with the password (the test's reauthenticate hands its confirmation over), to Delete account. */
    async function confirmWithPassword() {
      await fireEvent.changeText(await screen.findByLabelText(/^Password/), "Secret123");
      await press("Confirm");
      await screen.findByRole("button", { name: "Delete account" });
    }

    /** Captures AppState's change listeners, to send the app to the background. */
    function appStateListeners() {
      const listeners: ((state: AppStateStatus) => void)[] = [];
      jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
        listeners.push(listener as (state: AppStateStatus) => void);
        return { remove: jest.fn() };
      });
      return (state: AppStateStatus) => act(async () => listeners.forEach((listener) => listener(state)));
    }

    it("isn't left busy when the 409's reload ends in a 401: signed out, and Back works", async () => {
      let refused = false;
      api(
        () => {
          if (refused) throw new ApiError(401, "Signed out.");
          return deletionState({ recentSignIn: true });
        },
        () => {
          refused = true;
          throw new ApiError(409, "Host.", undefined, { code: "host_account" });
        },
      );
      const recheckSession = jest.fn(async () => {
        handle.setState({ status: "signed-out" });
        return "signed-out" as const;
      });
      const handle = await renderScreen(signedIn(), { recheckSession });
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByText(SIGNED_OUT_BY_SERVER)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Deleting…" })).toBeNull();
      expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
      expect(screen.getByRole("button", { name: "Back" }).props.accessibilityState).toMatchObject({ disabled: false });
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      expect(mockRouter.back).toHaveBeenCalled();
    });

    it.each([
      [500, false],
      [503, false],
      [502, true],
      [504, true],
      [524, true],
    ])("asks Supabase Auth after a %i (a gateway's: %s), never saying nothing was deleted, with a way to email support", async (status, gateway) => {
      api(deletionState({ recentSignIn: true }), () => {
        throw new ApiError(status, `Request failed (${status}).`, undefined, undefined, null, gateway);
      });
      const handle = await renderScreen(signedIn());
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByText(UNSURE_DELETED)).toBeTruthy();
      expect(handle.auth.checkAccount).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/nothing was deleted/i)).toBeNull();
      expect(screen.getByRole("link", { name: SUPPORT_LINK })).toBeTruthy();
    });

    it("after a 500 and Supabase Auth saying there's no such user, it was deleted", async () => {
      api(deletionState({ recentSignIn: true }), () => {
        throw new ApiError(500, "Boom.");
      });
      const handle = await renderScreen(signedIn(), { checkAccount: jest.fn(async (): Promise<AccountCheck> => "deleted") });
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(handle.auth.signOut).toHaveBeenCalledTimes(1);
    });

    it("on a server that says it can't delete accounts yet, says to email support, for a host too", async () => {
      const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
      api(() => {
        throw new ApiError(503, "You can't delete your account here yet.", undefined, { code: "account_deletion_unavailable" });
      });
      await renderScreen(signedIn());
      expect(await screen.findByRole("header", { name: BY_EMAIL_TITLE })).toBeTruthy();
      expect(screen.getByText(BY_EMAIL_BODY)).toBeTruthy();
      expect(BY_EMAIL_BODY).not.toMatch(/we’ll delete/);
      await fireEvent.press(screen.getByRole("button", { name: SUPPORT_LINK }));
      expect(openURL).toHaveBeenCalledWith(SUPPORT_MAILTO);
    });

    it("says a load that wasn't the API's answer in plain words", async () => {
      api(() => {
        throw new ApiError(500, "An error page.", undefined, undefined, null, true);
      });
      await renderScreen(signedIn());
      expect(await screen.findByText(LOAD_SERVER_FAILED)).toBeTruthy();
      expect(screen.queryByText("An error page.")).toBeNull();
    });

    it("on a server that can't delete accounts yet (no such route), says to email support, and Try again reads it again (a page in the way looks the same)", async () => {
      const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
      let missing = true;
      api(() => {
        if (!missing) return deletionState();
        throw new ApiError(404, "No such page.", undefined, undefined, null, true);
      });
      await renderScreen(signedIn());
      expect(await screen.findByRole("header", { name: BY_EMAIL_TITLE })).toBeTruthy();
      expect(screen.queryByText("No such page.")).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: SUPPORT_LINK }));
      expect(openURL).toHaveBeenCalledWith(SUPPORT_MAILTO);
      missing = false;
      await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(screen.queryByRole("header", { name: BY_EMAIL_TITLE })).toBeNull());
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    });

    it("ends the confirmation once a deletion the app was sent to the background during is refused", async () => {
      const background = appStateListeners();
      const answer = deferred<undefined>();
      const reauth = fakeReauth("fresh-token");
      api(deletionState(), () => answer.promise);
      await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
      await confirmWithPassword();
      await deleteAndConfirm(alert);
      await background("background");
      // Still in use by the deletion.
      expect(reauth.end).not.toHaveBeenCalled();
      await act(async () => answer.reject(new ApiError(503, "Busy.", undefined, { code: "try_again" })));
      expect(await screen.findByText(LEFT_APP_LINE)).toBeTruthy();
      expect(reauth.end).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
    });

    it("doesn't end a confirmation the deletion used, when it went through", async () => {
      const background = appStateListeners();
      const answer = deferred<undefined>();
      const reauth = fakeReauth("fresh-token");
      api(deletionState(), () => answer.promise);
      const handle = await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
      await confirmWithPassword();
      await deleteAndConfirm(alert);
      await background("background");
      await act(async () => answer.resolve(undefined));
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(reauth.end).not.toHaveBeenCalled();
      expect(handle.auth.signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function), accountDeleted: true });
    });

    it.each(["background", "timer"] as const)("sends nothing when the %s ends the confirmation while the Alert is open", async (cause) => {
      const background = appStateListeners();
      const timeouts = jest.spyOn(global, "setTimeout");
      const reauth = fakeReauth("fresh-token");
      const client = api(deletionState());
      await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
      await confirmWithPassword();
      await press("Delete account");
      if (cause === "background") await background("background");
      else await act(async () => (timeouts.mock.calls.find((call) => call[1] === 10 * 60_000)?.[0] as () => void)());
      await act(async () => alertButtons(alert).find((button) => button.text === "Delete")?.onPress?.());
      expect(deletes(client)).toHaveLength(0);
      expect(reauth.end).toHaveBeenCalledTimes(1);
      expect(await screen.findByRole("header", { name: "Confirm it’s you" })).toBeTruthy();
    });

    it("coming back to an account after another never finds it confirmed (its confirmation was ended)", async () => {
      const reauth = fakeReauth("fresh-token");
      const client = api(deletionState());
      const handle = await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
      await confirmWithPassword();
      await act(async () => handle.setState({ status: "signed-in", userId: "someone-else", email: "else@example.com", isAdmin: false, emailConfirmed: true }));
      expect(reauth.end).toHaveBeenCalledTimes(1);
      await act(async () => handle.setState(signedIn()));
      expect(await screen.findByRole("header", { name: "Confirm it’s you" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
      expect(deletes(client)).toHaveLength(0);
    });

    it.each(["leaves the screen", "changes account"] as const)(
      "when the person %s mid-deletion, the confirmation isn't ended and the 204's wipe still runs",
      async (what) => {
        const answer = deferred<undefined>();
        const reauth = fakeReauth("fresh-token");
        api(deletionState(), () => answer.promise);
        const handle = await renderScreen(signedIn(), { reauthenticate: jest.fn(async () => reauth) });
        const signOut = handle.auth.signOut;
        await confirmWithPassword();
        await deleteAndConfirm(alert);
        if (what === "leaves the screen") await act(async () => handle.unmount());
        else await act(async () => handle.setState({ status: "signed-in", userId: "someone-else", email: "else@example.com", isAdmin: false, emailConfirmed: true }));
        expect(reauth.end).not.toHaveBeenCalled();
        await act(async () => answer.resolve(undefined));
        await waitFor(() => expect(signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function), accountDeleted: true }));
        expect(reauth.end).not.toHaveBeenCalled();
      },
    );

    it("ends Apple's session, sending nothing, when the screen goes during Apple's exchange", async () => {
      mockOffered = ["apple"];
      const exchange = deferred<Reauthentication>();
      const reauth = fakeReauth("apple-token", { appleAuthorizationCode: "apple-code" });
      const client = api(deletionState());
      const handle = await renderScreen(signedIn(["apple"]), { reauthenticateWithProvider: jest.fn(() => exchange.promise) });
      await press("Delete account");
      await act(async () => handle.unmount());
      await act(async () => exchange.resolve(reauth));
      expect(reauth.end).toHaveBeenCalledTimes(1);
      expect(deletes(client)).toHaveLength(0);
    });

    describe("after a deletion that may have happened, a provider's sheet waits for Supabase Auth", () => {
      beforeEach(() => {
        mockOffered = ["apple", "google"];
      });

      /** The Apple path, its deletion unanswered and the account still there just after: the maybe line. */
      async function appleMaybeDeleted(checkAccount: jest.Mock) {
        const first = fakeReauth("apple-1", { appleAuthorizationCode: "code-1" });
        const reauthenticateWithProvider = jest.fn(async () => first);
        const client = api(deletionState(), () => {
          throw new ApiError(0, OFFLINE_MESSAGE);
        });
        const handle = await renderScreen(signedIn(["apple"]), { reauthenticateWithProvider, checkAccount });
        await press("Delete account");
        expect(await screen.findByText(MAYBE_DELETED)).toBeTruthy();
        expect(first.checkAccount).toHaveBeenCalledTimes(1);
        return { reauthenticateWithProvider, client, handle };
      }

      it("gone: Deleted, without opening Apple's sheet again (Apple was asked, with the first code)", async () => {
        const checkAccount = jest.fn(async (): Promise<AccountCheck> => "deleted");
        const { reauthenticateWithProvider, handle } = await appleMaybeDeleted(checkAccount);
        await press("Delete account");
        expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
        expect(reauthenticateWithProvider).toHaveBeenCalledTimes(1);
        expect(screen.getByText(DELETED_APPLE_ASKED)).toBeTruthy();
        expect(handle.auth.signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function), accountDeleted: true });
      });

      it("no answer: the sheet stays shut, and the line stays", async () => {
        const checkAccount = jest.fn(async (): Promise<AccountCheck> => "unknown");
        const { reauthenticateWithProvider } = await appleMaybeDeleted(checkAccount);
        await press("Delete account");
        await waitFor(() => expect(checkAccount).toHaveBeenCalledTimes(1));
        expect(reauthenticateWithProvider).toHaveBeenCalledTimes(1);
        expect(screen.getByText(MAYBE_DELETED)).toBeTruthy();
      });

      it("still there: Apple's sheet opens again", async () => {
        const checkAccount = jest.fn(async (): Promise<AccountCheck> => "exists");
        const { reauthenticateWithProvider } = await appleMaybeDeleted(checkAccount);
        await press("Delete account");
        await waitFor(() => expect(reauthenticateWithProvider).toHaveBeenCalledTimes(2));
        expect(checkAccount).toHaveBeenCalledTimes(1);
      });

      it("Google's too: gone means Deleted, not another sign-in", async () => {
        mockOffered = ["google"];
        const background = appStateListeners();
        const reauth = fakeReauth("google-token");
        const reauthenticateWithProvider = jest.fn(async () => reauth);
        const checkAccount = jest.fn(async (): Promise<AccountCheck> => "deleted");
        api(deletionState(), () => {
          throw new ApiError(0, OFFLINE_MESSAGE);
        });
        await renderScreen(signedIn(["google"]), { reauthenticateWithProvider, checkAccount });
        await press("Continue with Google");
        await deleteAndConfirm(alert);
        expect(await screen.findByText(MAYBE_DELETED)).toBeTruthy();
        // The app goes to the background: the confirmation ends, and step 5 (Google) is back.
        await background("background");
        await press("Continue with Google");
        expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
        expect(reauthenticateWithProvider).toHaveBeenCalledTimes(1);
      });
    });
  });
});
