import { AuthApiError } from "@supabase/supabase-js";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Alert, BackHandler, Linking, Platform, StyleSheet, type AlertButton } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import DeleteAccountRoute from "~/app/(fan)/delete-account";
import { ApiError, OFFLINE_MESSAGE, type ApiClient, type RequestOptions } from "~/api/client";
import { AuthContext, CleanupFailedError, ReauthError, type AuthContextValue, type AuthState, type Reauthentication } from "~/auth/AuthProvider";
import { SocialSignInError, type OAuthProvider } from "~/auth/social-sign-in";
import {
  ADMIN_HEADING,
  CONFIRMED_ANNOUNCEMENT,
  DELETED_ANNOUNCEMENT,
  DELETED_APPLE,
  DELETED_TITLE,
  HOST_REFUSED,
  MAYBE_DELETED,
  NOT_DELETED,
  NOT_DELETED_OFFLINE,
  SIGNED_OUT_BY_SERVER,
} from "~/fan/delete-account/words";
import { deletedWithAccount, DELETED_WITH_ACCOUNT, KEPT_AFTER_DELETION, keptAfterDeletion, type AccountDeletionState } from "~/shared";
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
const signedIn = (providers?: string[]): AuthState => ({ status: "signed-in", userId: "u", email: EMAIL, isAdmin: false, ...(providers ? { providers } : {}) });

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

/** The API: GET answers `preview` (a function per call), DELETE answers `onDelete`. */
function api(preview: AccountDeletionState | (() => unknown), onDelete: Route = () => undefined) {
  const client = fakeApi((path, options) => {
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
      expect(openURL).toHaveBeenCalledWith("mailto:support@sheltuh.com.au");
      expect(screen.queryByText(SIGNED_OUT_BY_SERVER)).toBeNull();
    });

    it("without auth set up (a build with no Supabase), shows the lists but no Sign in", async () => {
      await renderScreen({ status: "unconfigured", problems: [] });
      expect(screen.getByText(DELETED_WITH_ACCOUNT[0] ?? "")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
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

  it("with a stored session it can't refresh, says so and tries the session again", async () => {
    const handle = await renderScreen({ status: "offline" });
    expect(screen.getByText(OFFLINE_MESSAGE)).toBeTruthy();
    await press("Try again");
    expect(handle.auth.retrySession).toHaveBeenCalled();
  });

  describe("delete mode", () => {
    it("names the account, leads with upcoming tickets, words the lists for an unconfirmed email, and links the privacy policy", async () => {
      const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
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
      expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/\/privacy$/));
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
      expect(deletes(client)[0]?.options).toMatchObject({ body: { confirm: "DELETE" }, noContent: true });
      expect(deletes(client)[0]?.options.getToken).toBeUndefined();
      expect(handle.auth.signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function) });
      expect(mockDoor.wipe).toHaveBeenCalledTimes(1);
      expect(mockRecent.clear).toHaveBeenCalledTimes(1);
      // Stays Deleted, signed out as it now is.
      expect(screen.getByText("We’ve deleted your Sheltüh account and signed you out on every device.")).toBeTruthy();
      expect(screen.getByText("Tickets you’ve bought still work. Use the QR codes in your emails.")).toBeTruthy();
      expect(screen.queryByText(DELETED_APPLE)).toBeNull();
      expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
      await waitFor(() => expect(announceQueued).toHaveBeenCalledWith(DELETED_ANNOUNCEMENT, { queue: true }));
      expect(focusedWords()).toContain(DELETED_TITLE);
      await press("Back to Scene");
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
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      expect(mockRouter.back).not.toHaveBeenCalled();
      expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });
      expect(backHandler).toHaveBeenCalledWith("hardwareBackPress", expect.any(Function));
      await act(async () => answer.resolve(undefined));
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
    });

    it.each([
      [new ApiError(429, "Too many.", undefined, {}, 150_000), "Too many tries. Try again in 3 minutes."],
      [new ApiError(429, "Too many.", undefined, {}, null), "Too many tries. Wait an hour, then try again."],
      [new ApiError(503, "Busy.", undefined, { code: "try_again" }, 5000), "Your account was busy with something else, so nothing was deleted. Try again in a few seconds."],
      [new ApiError(400, "Type DELETE.", undefined, { code: "confirm_required" }), NOT_DELETED],
      [new ApiError(500, "Boom."), NOT_DELETED],
    ])("says a refused deletion (%s) under the button, and stays", async (error, line) => {
      api(deletionState({ recentSignIn: true }), () => {
        throw error;
      });
      await renderScreen(signedIn());
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByText(line)).toBeTruthy();
      expect(screen.getByTestId("delete-error").props.accessibilityRole).toBe("alert");
      expect(announce).toHaveBeenCalledWith(line);
      expect(screen.getByRole("button", { name: "Delete account" })).toBeTruthy();
    });

    it.each([
      ["signed-in", NOT_DELETED_OFFLINE],
      ["offline", MAYBE_DELETED],
    ] as const)("with no answer, re-checks the session: %s says so", async (check, line) => {
      api(deletionState({ recentSignIn: true }), () => {
        throw new ApiError(0, OFFLINE_MESSAGE);
      });
      const handle = await renderScreen(signedIn(), { recheckSession: jest.fn(async () => check) });
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByText(line)).toBeTruthy();
      expect(handle.auth.recheckSession).toHaveBeenCalledTimes(1);
      expect(handle.auth.signOut).not.toHaveBeenCalled();
    });

    it("with no answer and the session gone, it was deleted: signs out with the wipe and says so", async () => {
      api(deletionState({ recentSignIn: true }), () => {
        throw new ApiError(0, OFFLINE_MESSAGE);
      });
      const handle = await renderScreen(signedIn(), { recheckSession: jest.fn(async () => "signed-out" as const) });
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByRole("header", { name: DELETED_TITLE })).toBeTruthy();
      expect(handle.auth.signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function) });
    });

    it("on a 401 the session's over: signed out, with the line and Sign in", async () => {
      api(deletionState({ recentSignIn: true }), () => {
        throw new ApiError(401, "Signed out.");
      });
      const recheckSession = jest.fn(async () => {
        handle.setState({ status: "signed-out" });
        return "signed-out" as const;
      });
      const handle = await renderScreen(signedIn(), { recheckSession });
      await screen.findByRole("button", { name: "Delete account" });
      await deleteAndConfirm(alert);
      expect(await screen.findByText(SIGNED_OUT_BY_SERVER)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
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
      expect(screen.getByText(/Email support@sheltuh\.com\.au from fan@example\.com/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
      await waitFor(() => expect(focusedWords()).toContain("Your host page: Night Owls"));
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
      await waitFor(() => expect(focusedWords()).toContain(ADMIN_HEADING));
    });
  });

  describe("host and admin modes", () => {
    it("a host is told support closes it, with the lists, and no delete button", async () => {
      const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
      api(deletionState({ mode: "host", host: { name: "Night Owls", requestedAt: null }, upcoming: { bought: 1, received: 0 } }));
      await renderScreen(signedIn());
      expect(await screen.findByRole("header", { name: "Your host page: Night Owls" })).toBeTruthy();
      expect(screen.queryByText(HOST_REFUSED)).toBeNull();
      expect(screen.getByText("Bought: 1 event")).toBeTruthy();
      expect(screen.getByText(DELETED_WITH_ACCOUNT[0] ?? "")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
      await fireEvent.press(screen.getByRole("link", { name: "Email support@sheltuh.com.au" }));
      expect(openURL).toHaveBeenCalledWith("mailto:support@sheltuh.com.au");
    });

    it("an admin is told to email support", async () => {
      api(deletionState({ mode: "admin" }));
      await renderScreen(signedIn());
      expect(await screen.findByRole("header", { name: ADMIN_HEADING })).toBeTruthy();
      expect(screen.getByText(/Admin accounts can’t be deleted here\./)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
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

    it("Forgot password? asks, then signs out with the wipe and opens the reset", async () => {
      api(deletionState());
      const handle = await renderScreen(signedIn());
      await fireEvent.press(await screen.findByRole("link", { name: "Forgot password?" }));
      expect(alert).toHaveBeenCalledWith("Reset your password?", expect.stringContaining("sign in and come back to Me"), expect.any(Array));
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
      expect(announce).toHaveBeenCalledWith(line);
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
      expect(handle.auth.signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function) });
      // Revoked with the code: no "remove it in Settings" line.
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
      [new ReauthError("different-account"), "That Apple ID isn’t the one for this account. Use the Apple ID you signed up with."],
      [new SocialSignInError("apple", "failed"), "Couldn’t open Sign in with Apple. Try again."],
    ])("refuses %s with nothing deleted", async (error, line) => {
      const client = api(deletionState());
      await renderScreen(signedIn(["apple"]), { reauthenticateWithProvider: jest.fn(async () => Promise.reject(error)) });
      await press("Delete account");
      expect(await screen.findByText(line)).toBeTruthy();
      expect(deletes(client)).toHaveLength(0);
      expect(screen.getByRole("button", { name: "Delete account" }).props.accessibilityState).toMatchObject({ busy: false });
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
      const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
      api(deletionState());
      await renderScreen(signedIn(["apple"]));
      expect(await screen.findByText(/Your account uses Sign in with Apple, which isn’t available on Android\./)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
      await fireEvent.press(screen.getByRole("link", { name: "Delete at sheltuh.com.au" }));
      expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/\/account\/delete$/));
      expect(screen.getByRole("link", { name: "Forgot password?" })).toBeTruthy();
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
});
