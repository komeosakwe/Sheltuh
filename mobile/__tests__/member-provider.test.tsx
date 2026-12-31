import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Alert, Animated, AppState, Pressable, Text, type AppStateStatus, type HostInstance } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { ApiClient } from "~/api/client";
import { MemberError } from "~/api/member";
import { AuthContext, type AuthContextValue, type AuthState, type SessionCheck } from "~/auth/AuthProvider";
import type { MemberCalls } from "~/fan/member/member-store";
import { REFRESH_AFTER_MS } from "~/fan/member/member-store";
import { CONFIRM_EMAIL_MESSAGE, CONFIRM_EMAIL_TO_FOLLOW, CONFIRM_EMAIL_TO_SAVE, SESSION_ENDED } from "~/fan/member/member-words";
import { MemberProvider, OFFLINE_MESSAGE, OFFLINE_TITLE, useAccountFlow, useMember } from "~/fan/member/MemberProvider";
import { FollowButton } from "~/fan/FollowButton";
import { SaveButton } from "~/fan/SaveButton";
import { PaletteScope } from "~/theme/palette";
import { dark, motion } from "~/theme/tokens";
import { eventId, fakeApi, HOST_ID } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
}));

const mockApi: ApiClient = fakeApi(() => ({}));
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const EVENT = eventId(1);
const OTHER_EVENT = eventId(2);
const HOST = HOST_ID;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Calls that wait for the test to answer them (each call's deferred, in order). */
function heldCalls() {
  const held = {
    save: [] as ReturnType<typeof deferred<boolean>>[],
    unsave: [] as ReturnType<typeof deferred<boolean>>[],
    follow: [] as ReturnType<typeof deferred<boolean>>[],
    unfollow: [] as ReturnType<typeof deferred<void>>[],
  };
  const hold = <T,>(list: ReturnType<typeof deferred<T>>[]) => () => {
    const next = deferred<T>();
    list.push(next);
    return next.promise;
  };
  const calls = {
    save: jest.fn(hold(held.save)),
    unsave: jest.fn(hold(held.unsave)),
    follow: jest.fn(hold(held.follow)),
    unfollow: jest.fn(hold(held.unfollow)),
    savedIds: jest.fn(async () => [OTHER_EVENT]),
    followingIds: jest.fn(async () => [] as string[]),
  } satisfies MemberCalls;
  return { calls, held };
}

const SIGNED_IN: AuthState = { status: "signed-in", userId: "fan-1", email: "fan@example.com", isAdmin: false, emailConfirmed: true };

/** The Probe's Save, as a button's own ref (the prompt's opener). */
let probeOpener: { current: HostInstance | null } = { current: null };

/** An account screen, open while mounted (as src/fan/member/AccountScreen.tsx registers itself). */
function FakeAccountScreen() {
  useAccountFlow();
  return null;
}
let setAccountScreenOpen: (open: boolean) => void = () => undefined;

function Probe() {
  const member = useMember();
  const opener = useRef<HostInstance>(null);
  const [accountScreen, setAccountScreen] = useState(false);
  useEffect(() => {
    probeOpener = opener;
    setAccountScreenOpen = setAccountScreen;
  }, []);
  return (
    <>
      {accountScreen ? <FakeAccountScreen /> : null}
      <Text testID="state">
        {JSON.stringify({
          signedIn: member.signedIn,
          saved: member.isSaved(EVENT),
          otherSaved: member.isSaved(OTHER_EVENT),
          following: member.isFollowing(HOST),
          pending: member.isPending("save", EVENT),
          counts: member.counts,
        })}
      </Text>
      <Pressable ref={opener} accessibilityRole="button" accessibilityLabel="Save" onPress={() => member.toggleSave(EVENT, opener)} />
      <Pressable accessibilityRole="button" accessibilityLabel="Follow" onPress={() => member.toggleFollow(HOST, undefined, "Here & Now Collective")} />
      <Pressable accessibilityRole="button" accessibilityLabel="Mark saved" onPress={() => member.markSaved([EVENT, OTHER_EVENT])} />
    </>
  );
}

let setAuth: (state: AuthState) => void = () => undefined;

async function renderProvider(calls: MemberCalls, initial: AuthState = SIGNED_IN, overrides: Partial<AuthContextValue> = {}, children: ReactNode = <Probe />) {
  const makeCalls = () => calls;
  function Harness() {
    const [state, set] = useState<AuthState>(initial);
    useEffect(() => {
      setAuth = set;
    }, []);
    return (
      <AuthContext.Provider value={fakeAuth(state, overrides)}>
        <PaletteScope palette={dark}>
          <MemberProvider calls={makeCalls}>{children}</MemberProvider>
        </PaletteScope>
      </AuthContext.Provider>
    );
  }
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <Harness />
    </SafeAreaProvider>,
  );
}

/** Taps OK on the last alert shown (the mocked Alert stays up until then). */
async function dismissLastAlert() {
  const buttons = jest.mocked(Alert.alert).mock.lastCall?.[2] ?? [];
  await act(async () => buttons[0]?.onPress?.());
}

const shown = () => JSON.parse(String(screen.getByTestId("state").props.children)) as Record<string, unknown>;

describe("MemberProvider", () => {
  let appStateListener: ((state: AppStateStatus) => void) | undefined;
  let alert: jest.SpyInstance;

  beforeEach(() => {
    mockPush.mockClear();
    appStateListener = undefined;
    jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
      appStateListener = listener as (state: AppStateStatus) => void;
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it("reads the account's saved and followed ids when signed in", async () => {
    const { calls } = heldCalls();
    calls.followingIds.mockResolvedValue([HOST]);
    await renderProvider(calls);
    await waitFor(() => expect(shown()).toMatchObject({ signedIn: true, otherSaved: true, following: true, saved: false }));
    expect(calls.savedIds).toHaveBeenCalledTimes(1);
    expect(calls.followingIds).toHaveBeenCalledTimes(1);
    // Me's profile line counts them (App v8 F1); signed out, there's nothing to count.
    expect(shown().counts).toEqual({ saved: 1, following: 1 });
    await act(async () => setAuth({ status: "signed-out" }));
    expect(shown().counts).toBeNull();
  });

  it("shows a save at once, keeps one request per id, and takes the server's answer", async () => {
    const { calls, held } = heldCalls();
    await renderProvider(calls);
    await waitFor(() => expect(shown().otherSaved).toBe(true));

    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(shown()).toMatchObject({ saved: true, pending: true });
    // A second tap while the first is out is ignored: no second request, no flip back.
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(calls.save).toHaveBeenCalledTimes(1);
    expect(calls.unsave).not.toHaveBeenCalled();
    expect(shown().saved).toBe(true);

    await act(async () => held.save[0]?.resolve(true));
    expect(shown()).toMatchObject({ saved: true, pending: false });

    // Settled: the next tap unsaves.
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(shown().saved).toBe(false);
    await act(async () => held.unsave[0]?.resolve(false));
    expect(shown()).toMatchObject({ saved: false, pending: false });
    expect(alert).not.toHaveBeenCalled();
  });

  it.each([
    ["403", new MemberError("unverified", "Verify your email.", 403), CONFIRM_EMAIL_TO_FOLLOW, CONFIRM_EMAIL_MESSAGE],
    ["409", new MemberError("limit", "You're following 500 organisers, the most there can be. Unfollow some first.", 409), "Couldn’t follow the host", "You're following 500 organisers, the most there can be. Unfollow some first."],
    ["429", new MemberError("rate-limited", "Slow down.", 429), "Couldn’t follow the host", "Too many tries in a few minutes. Wait a little, then try again."],
    ["no answer", new MemberError("failed", "Couldn’t reach Sheltüh. Check your connection, then try again.", 0), "Couldn’t follow the host", "Couldn’t reach Sheltüh. Check your connection, then try again."],
  ])("undoes a follow refused with %s, and says why in an alert", async (_label, error, title, message) => {
    const { calls, held } = heldCalls();
    await renderProvider(calls);
    await waitFor(() => expect(calls.followingIds).toHaveBeenCalled());

    await fireEvent.press(screen.getByRole("button", { name: "Follow" }));
    expect(shown().following).toBe(true);
    await act(async () => held.follow[0]?.reject(error));
    expect(shown().following).toBe(false);
    await waitFor(() => expect(alert).toHaveBeenCalledWith(title, message, expect.any(Array), expect.any(Object)));
    // Undone, the next tap tries again.
    await fireEvent.press(screen.getByRole("button", { name: "Follow" }));
    expect(calls.follow).toHaveBeenCalledTimes(2);
  });

  it("undoes a save refused at the limit (409), with the server's words", async () => {
    const { calls, held } = heldCalls();
    await renderProvider(calls);
    await waitFor(() => expect(shown().otherSaved).toBe(true));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await act(async () => held.save[0]?.reject(new MemberError("limit", "You've saved 500 events, the most you can. Remove some to save more.", 409)));
    expect(shown().saved).toBe(false);
    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith("Couldn’t save the event", "You've saved 500 events, the most you can. Remove some to save more.", expect.any(Array), expect.any(Object)),
    );
  });

  it("undoes an unsave that fails: it's saved again", async () => {
    const { calls, held } = heldCalls();
    calls.savedIds.mockResolvedValue([EVENT]);
    await renderProvider(calls);
    await waitFor(() => expect(shown().saved).toBe(true));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(shown().saved).toBe(false);
    await act(async () => held.unsave[0]?.reject(new MemberError("rate-limited", "Slow down.", 429)));
    expect(shown().saved).toBe(true);
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn’t remove the event", expect.any(String), expect.any(Array), expect.any(Object)));
  });

  it("a 401 undoes it and re-checks the session; it says signed out only when the session is really over", async () => {
    const { calls, held } = heldCalls();
    const recheckSession = jest.fn(async (): Promise<SessionCheck> => "signed-out");
    await renderProvider(calls, SIGNED_IN, { recheckSession });
    await waitFor(() => expect(calls.savedIds).toHaveBeenCalled());
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await act(async () => held.save[0]?.reject(new MemberError("signed-out", "Signed out.", 401)));
    expect(shown().saved).toBe(false);
    expect(recheckSession).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn’t save the event", SESSION_ENDED, expect.any(Array), expect.any(Object)));
    await dismissLastAlert();

    recheckSession.mockResolvedValueOnce("offline");
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await act(async () => held.save[1]?.reject(new MemberError("signed-out", "Signed out.", 401)));
    await waitFor(() =>
      expect(alert).toHaveBeenLastCalledWith("Couldn’t save the event", "Sheltüh couldn’t check your sign-in. Try again.", expect.any(Array), expect.any(Object)),
    );
  });

  it("clears everything on sign-out, and a request from before never lands", async () => {
    const { calls, held } = heldCalls();
    calls.followingIds.mockResolvedValue([HOST]);
    await renderProvider(calls);
    await waitFor(() => expect(shown()).toMatchObject({ otherSaved: true, following: true }));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    // An unfollow, out as the account signs out.
    await fireEvent.press(screen.getByRole("button", { name: "Follow" }));
    expect(shown()).toMatchObject({ saved: true, following: false });

    await act(async () => setAuth({ status: "signed-out" }));
    expect(shown()).toEqual({ signedIn: false, saved: false, otherSaved: false, following: false, pending: false, counts: null });
    await act(async () => held.save[0]?.resolve(true));
    await act(async () => held.unfollow[0]?.reject(new MemberError("rate-limited", "Slow down.", 429)));
    expect(shown()).toEqual({ signedIn: false, saved: false, otherSaved: false, following: false, pending: false, counts: null });
    expect(alert).not.toHaveBeenCalled();
  });

  it("reads afresh for another account, showing nothing of the first", async () => {
    const { calls } = heldCalls();
    await renderProvider(calls);
    await waitFor(() => expect(shown().otherSaved).toBe(true));
    const second = deferred<string[]>();
    calls.savedIds.mockReturnValueOnce(second.promise);
    await act(async () => setAuth({ status: "signed-in", userId: "fan-2", email: "two@example.com", isAdmin: false, emailConfirmed: true }));
    expect(shown()).toMatchObject({ signedIn: true, otherSaved: false });
    await act(async () => second.resolve([EVENT]));
    expect(shown()).toMatchObject({ saved: true, otherSaved: false });
  });

  it("a read that began before a toggle doesn't undo it", async () => {
    const { calls, held } = heldCalls();
    // The store reads the clock it was made with: mocked before it's made.
    const start = Date.now();
    const now = jest.spyOn(Date, "now").mockReturnValue(start);
    await renderProvider(calls);
    await waitFor(() => expect(shown().otherSaved).toBe(true));
    // Coming back to the app later reads again; the answer is held while the fan saves.
    const read = deferred<string[]>();
    calls.savedIds.mockReturnValueOnce(read.promise);
    now.mockReturnValue(start + REFRESH_AFTER_MS + 1);
    await act(async () => appStateListener?.("active"));
    expect(calls.savedIds).toHaveBeenCalledTimes(2);
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await act(async () => held.save[0]?.resolve(true));
    await act(async () => read.resolve([OTHER_EVENT]));
    expect(shown()).toMatchObject({ saved: true, otherSaved: true });
  });

  it("reads again on coming back to the app, at most once a minute", async () => {
    const { calls } = heldCalls();
    const start = Date.now();
    const now = jest.spyOn(Date, "now").mockReturnValue(start);
    await renderProvider(calls);
    await waitFor(() => expect(shown().otherSaved).toBe(true));
    expect(calls.savedIds).toHaveBeenCalledTimes(1);

    now.mockReturnValue(start + 10_000);
    await act(async () => appStateListener?.("active"));
    expect(calls.savedIds).toHaveBeenCalledTimes(1);

    now.mockReturnValue(start + REFRESH_AFTER_MS + 1);
    await act(async () => appStateListener?.("background"));
    expect(calls.savedIds).toHaveBeenCalledTimes(1);
    calls.savedIds.mockResolvedValueOnce([EVENT]);
    await act(async () => appStateListener?.("active"));
    expect(calls.savedIds).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(shown()).toMatchObject({ saved: true, otherSaved: false }));
  });

  it("a read that fails tries again on the next return, without waiting a minute", async () => {
    const { calls } = heldCalls();
    calls.savedIds.mockRejectedValueOnce(new MemberError("failed", "No answer.", 0));
    await renderProvider(calls);
    await waitFor(() => expect(calls.savedIds).toHaveBeenCalledTimes(1));
    await act(async () => appStateListener?.("active"));
    expect(calls.savedIds).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(shown().otherSaved).toBe(true));
  });

  it("a read refused with a 401 re-checks the session", async () => {
    const { calls } = heldCalls();
    calls.followingIds.mockRejectedValueOnce(new MemberError("signed-out", "Signed out.", 401));
    const recheckSession = jest.fn(async (): Promise<SessionCheck> => "signed-in");
    await renderProvider(calls, SIGNED_IN, { recheckSession });
    await waitFor(() => expect(recheckSession).toHaveBeenCalledTimes(1));
    // What could be read is shown; the next return to the app reads again.
    expect(shown().otherSaved).toBe(true);
    expect(alert).not.toHaveBeenCalled();
  });

  it("signed out, Save and Follow open the sign-in prompt instead: Sign in or Create an account; Close dismisses it", async () => {
    const { calls } = heldCalls();
    await renderProvider(calls, { status: "signed-out" });
    expect(shown().signedIn).toBe(false);

    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("header", { name: "Sign in to save events" })).toBeTruthy();
    expect(calls.save).not.toHaveBeenCalled();
    expect(calls.savedIds).not.toHaveBeenCalled();
    // No "Not now": the close button (and the scrim, back, escape) dismiss it.
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
    const closes = screen.getAllByRole("button", { name: "Close" });
    await fireEvent.press(closes[closes.length - 1]!);
    await waitFor(() => expect(screen.queryByRole("header", { name: "Sign in to save events" })).toBeNull());
    expect(mockPush).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("button", { name: "Follow" }));
    expect(await screen.findByRole("header", { name: "Sign in to follow hosts" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    expect(mockPush).toHaveBeenCalledWith("/account/sign-in");
    expect(calls.follow).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    const signUp = await screen.findByRole("button", { name: "Create an account" });
    await fireEvent.press(signUp);
    expect(mockPush).toHaveBeenLastCalledWith("/account/sign-up");
  });

  it("shows one alert at a time: failures while one is up aren't stacked on it", async () => {
    const { calls, held } = heldCalls();
    await renderProvider(calls);
    await waitFor(() => expect(shown().otherSaved).toBe(true));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await fireEvent.press(screen.getByRole("button", { name: "Follow" }));
    await act(async () => held.save[0]?.reject(new MemberError("failed", "No answer.", 0)));
    await act(async () => held.follow[0]?.reject(new MemberError("failed", "No answer.", 0)));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert).toHaveBeenCalledWith("Couldn’t save the event", "No answer.", expect.any(Array), expect.any(Object));

    // Dismissed, the next failure is said.
    await dismissLastAlert();
    await fireEvent.press(screen.getByRole("button", { name: "Follow" }));
    await act(async () => held.follow[1]?.reject(new MemberError("failed", "No answer.", 0)));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
  });

  it("follows then unfollows: each answer settles it (an unfollow's empty answer is not following)", async () => {
    const { calls, held } = heldCalls();
    await renderProvider(calls);
    await waitFor(() => expect(calls.followingIds).toHaveBeenCalled());
    await fireEvent.press(screen.getByRole("button", { name: "Follow" }));
    expect(shown().following).toBe(true);
    await act(async () => held.follow[0]?.resolve(true));
    expect(shown().following).toBe(true);
    await fireEvent.press(screen.getByRole("button", { name: "Follow" }));
    expect(shown().following).toBe(false);
    expect(calls.unfollow).toHaveBeenCalledTimes(1);
    await act(async () => held.unfollow[0]?.resolve());
    expect(shown().following).toBe(false);
    expect(alert).not.toHaveBeenCalled();
  });

  it("a read that starts while a save is out, and answers first, doesn't undo it", async () => {
    const { calls, held } = heldCalls();
    const start = Date.now();
    const now = jest.spyOn(Date, "now").mockReturnValue(start);
    await renderProvider(calls);
    await waitFor(() => expect(shown().otherSaved).toBe(true));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(shown()).toMatchObject({ saved: true, pending: true });
    // Back in the app while the save is out: the read doesn't know of it yet, and answers first.
    calls.savedIds.mockResolvedValueOnce([OTHER_EVENT]);
    now.mockReturnValue(start + REFRESH_AFTER_MS + 1);
    await act(async () => appStateListener?.("active"));
    await waitFor(() => expect(calls.savedIds).toHaveBeenCalledTimes(2));
    expect(shown()).toMatchObject({ saved: true, pending: true });
    await act(async () => held.save[0]?.resolve(true));
    expect(shown()).toMatchObject({ saved: true, pending: false });
  });

  it("with a stored session it can't refresh (offline), says so instead of asking to sign in", async () => {
    const { calls } = heldCalls();
    await renderProvider(calls, { status: "offline" });
    expect(shown().signedIn).toBe(false);
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("header", { name: "Sign in to save events" })).toBeNull();
    expect(alert).toHaveBeenCalledWith(OFFLINE_TITLE, OFFLINE_MESSAGE, expect.any(Array), expect.any(Object));
    // Not stacked on a second tap.
    await fireEvent.press(screen.getByRole("button", { name: "Follow" }));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(calls.save).not.toHaveBeenCalled();
  });

  it("while the session is still loading, ignores the taps: no prompt, no alert", async () => {
    const { calls } = heldCalls();
    await renderProvider(calls, { status: "loading" });
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("header", { name: "Sign in to save events" })).toBeNull();
    expect(alert).not.toHaveBeenCalled();
    expect(calls.save).not.toHaveBeenCalled();
  });

  describe("the save or follow a signed-out fan asked for", () => {
    let announce: jest.SpyInstance;
    beforeEach(() => {
      announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined).mockClear();
    });
    const said = (message: string) => announce.mock.calls.filter(([words]) => words === message).length;

    it("is done once, after the sign-in and the ids are read, and said", async () => {
      const { calls, held } = heldCalls();
      const read = deferred<string[]>();
      calls.savedIds.mockReturnValueOnce(read.promise);
      await renderProvider(calls, { status: "signed-out" });
      await fireEvent.press(screen.getByRole("button", { name: "Save" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
      await act(async () => setAccountScreenOpen(true));

      await act(async () => setAuth(SIGNED_IN));
      // Not before the account's ids are read (it may be saved already).
      expect(calls.save).not.toHaveBeenCalled();
      await act(async () => setAccountScreenOpen(false));
      await act(async () => read.resolve([]));
      expect(calls.save).toHaveBeenCalledTimes(1);
      expect(calls.save).toHaveBeenCalledWith(EVENT, expect.anything());
      expect(shown()).toMatchObject({ saved: true, pending: true });
      await act(async () => held.save[0]?.resolve(true));
      expect(said("Saved")).toBe(1);

      // Once: a later read or sign-in doesn't do it again.
      await act(async () => appStateListener?.("active"));
      expect(calls.save).toHaveBeenCalledTimes(1);
    });

    it("isn't done again when it's so already: it's only said", async () => {
      const { calls } = heldCalls();
      calls.savedIds.mockResolvedValue([EVENT]);
      await renderProvider(calls, { status: "signed-out" });
      await fireEvent.press(screen.getByRole("button", { name: "Save" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
      await act(async () => setAuth(SIGNED_IN));
      await waitFor(() => expect(said("Saved")).toBe(1));
      expect(calls.save).not.toHaveBeenCalled();
      expect(calls.unsave).not.toHaveBeenCalled();
      expect(shown().saved).toBe(true);
    });

    it("follows after Create an account, and says the host's name", async () => {
      const { calls, held } = heldCalls();
      await renderProvider(calls, { status: "signed-out" });
      await fireEvent.press(screen.getByRole("button", { name: "Follow" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Create an account" }));
      expect(mockPush).toHaveBeenCalledWith("/account/sign-up");
      await act(async () => setAccountScreenOpen(true));
      await act(async () => setAuth(SIGNED_IN));
      await waitFor(() => expect(calls.follow).toHaveBeenCalledTimes(1));
      await act(async () => held.follow[0]?.resolve(true));
      expect(said("Following Here & Now Collective")).toBe(1);
    });

    it("is dropped when the fan backs out of the account screens without signing in", async () => {
      const { calls } = heldCalls();
      await renderProvider(calls, { status: "signed-out" });
      await fireEvent.press(screen.getByRole("button", { name: "Save" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
      await act(async () => setAccountScreenOpen(true));
      await act(async () => setAccountScreenOpen(false));
      // Signing in some other way later does nothing of it.
      await act(async () => setAuth(SIGNED_IN));
      await waitFor(() => expect(shown().otherSaved).toBe(true));
      expect(calls.save).not.toHaveBeenCalled();
      expect(said("Saved")).toBe(0);
    });

    it("is dropped on a sign-out, or another account, before it's done", async () => {
      const { calls } = heldCalls();
      const read = deferred<string[]>();
      calls.savedIds.mockReturnValueOnce(read.promise);
      await renderProvider(calls, { status: "signed-out" });
      await fireEvent.press(screen.getByRole("button", { name: "Save" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
      await act(async () => setAccountScreenOpen(true));
      await act(async () => setAuth(SIGNED_IN));
      // Another account signs in while the first's ids are still being read.
      await act(async () => setAuth({ status: "signed-in", userId: "fan-2", email: "two@example.com", isAdmin: false, emailConfirmed: true }));
      await act(async () => read.resolve([]));
      await waitFor(() => expect(calls.savedIds).toHaveBeenCalledTimes(2));
      await act(async () => setAuth({ status: "signed-out" }));
      await act(async () => setAuth(SIGNED_IN));
      await waitFor(() => expect(calls.savedIds).toHaveBeenCalledTimes(3));
      expect(calls.save).not.toHaveBeenCalled();
    });

    it("closes the prompt without handing focus back to its opener (the account screen takes it); Close hands it back", async () => {
      const { calls } = heldCalls();
      const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined).mockClear();
      await renderProvider(calls, { status: "signed-out" });
      await fireEvent.press(screen.getByRole("button", { name: "Save" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(screen.queryByRole("header", { name: "Sign in to save events" })).toBeNull());
      expect(focus.mock.calls.some(([target]) => target === probeOpener.current)).toBe(false);

      await fireEvent.press(screen.getByRole("button", { name: "Save" }));
      await screen.findByRole("header", { name: "Sign in to save events" });
      const closes = screen.getAllByRole("button", { name: "Close" });
      await fireEvent.press(closes[closes.length - 1]!);
      await waitFor(() => expect(focus.mock.calls.some(([target, kind]) => target === probeOpener.current && kind === "focus")).toBe(true));
    });
  });

  describe("settled toggles are said once, whatever's on screen", () => {
    let announce: jest.SpyInstance;
    beforeEach(() => {
      announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined).mockClear();
    });
    const said = (message: string) => announce.mock.calls.filter(([words]) => words === message).length;

    it("two Saves for one event: Saved once, Removed from Saved once", async () => {
      const { calls, held } = heldCalls();
      await renderProvider(
        calls,
        SIGNED_IN,
        {},
        <>
          <SaveButton eventId={EVENT} title="Here & Now" />
          <SaveButton eventId={EVENT} title="Here & Now" />
        </>,
      );
      await waitFor(() => expect(calls.savedIds).toHaveBeenCalled());
      await fireEvent.press(screen.getAllByRole("button", { name: "Save Here & Now" })[0]!);
      await act(async () => held.save[0]?.resolve(true));
      expect(said("Saved")).toBe(1);
      await fireEvent.press(screen.getAllByRole("button", { name: "Save Here & Now" })[1]!);
      await act(async () => held.unsave[0]?.resolve(false));
      expect(said("Removed from Saved")).toBe(1);
    });

    it("two Follows for one host: Following {host} once, Unfollowed {host} once", async () => {
      const { calls, held } = heldCalls();
      await renderProvider(
        calls,
        SIGNED_IN,
        {},
        <>
          <FollowButton organiserId={HOST} hostName="Here & Now Collective" variant="text" />
          <FollowButton organiserId={HOST} hostName="Here & Now Collective" variant="button" />
        </>,
      );
      await waitFor(() => expect(calls.followingIds).toHaveBeenCalled());
      await fireEvent.press(screen.getAllByRole("button", { name: "Follow Here & Now Collective" })[0]!);
      await act(async () => held.follow[0]?.resolve(true));
      expect(said("Following Here & Now Collective")).toBe(1);
      await fireEvent.press(screen.getAllByRole("button", { name: "Following Here & Now Collective" })[1]!);
      await act(async () => held.unfollow[0]?.resolve());
      expect(said("Unfollowed Here & Now Collective")).toBe(1);
    });

    it("an undone toggle says nothing here (its alert does)", async () => {
      const { calls, held } = heldCalls();
      await renderProvider(calls, SIGNED_IN, {}, <SaveButton eventId={EVENT} title="Here & Now" />);
      await waitFor(() => expect(calls.savedIds).toHaveBeenCalled());
      await fireEvent.press(screen.getByRole("button", { name: "Save Here & Now" }));
      await act(async () => held.save[0]?.reject(new MemberError("failed", "No answer.", 0)));
      expect(announce).not.toHaveBeenCalled();
    });
  });

  it("Save's fill settles in only on a tap that saves (02 B): never as the saved ids load, and unsaving is instant", async () => {
    const { calls, held } = heldCalls();
    const settles = jest.spyOn(Animated, "timing");
    const grown = () => settles.mock.calls.filter((call) => (call[1] as Animated.TimingAnimationConfig).duration === motion.quick);
    try {
      await renderProvider(
        calls,
        SIGNED_IN,
        {},
        <>
          <SaveButton eventId={EVENT} title="Here & Now" />
          <SaveButton eventId={OTHER_EVENT} title="Somewhere Else" />
        </>,
      );
      // The other event is saved already: it's drawn filled, still.
      await waitFor(() => expect(screen.getByRole("button", { name: "Save Somewhere Else" }).props.accessibilityState).toMatchObject({ selected: true }));
      expect(grown()).toHaveLength(0);
      await fireEvent.press(screen.getByRole("button", { name: "Save Here & Now" }));
      expect(screen.getByRole("button", { name: "Save Here & Now" }).props.accessibilityState).toMatchObject({ selected: true });
      expect(grown()).toEqual([[expect.anything(), expect.objectContaining({ toValue: 1, useNativeDriver: true })]]);
      await act(async () => held.save[0]?.resolve(true));
      await fireEvent.press(screen.getByRole("button", { name: "Save Here & Now" }));
      await act(async () => held.unsave[0]?.resolve(false));
      expect(screen.getByRole("button", { name: "Save Here & Now" }).props.accessibilityState).toMatchObject({ selected: false });
      expect(grown()).toHaveLength(1);
    } finally {
      settles.mockRestore();
    }
  });

  it("Save and Follow stop showing busy once the ids read has failed (their taps still work)", async () => {
    const { calls } = heldCalls();
    calls.savedIds.mockRejectedValueOnce(new MemberError("failed", "No answer.", 0));
    await renderProvider(
      calls,
      SIGNED_IN,
      {},
      <>
        <SaveButton eventId={EVENT} title="Here & Now" />
        <FollowButton organiserId={HOST} hostName="Here & Now Collective" variant="button" />
      </>,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Save Here & Now" }).props.accessibilityState).toMatchObject({ busy: false }));
    expect(screen.getByRole("button", { name: "Follow Here & Now Collective" }).props.accessibilityState).toMatchObject({ busy: false });
  });

  it("marks events from a Saved page as saved, leaving one with a toggle since alone", async () => {
    const { calls, held } = heldCalls();
    calls.savedIds.mockResolvedValue([]);
    await renderProvider(calls);
    await waitFor(() => expect(calls.savedIds).toHaveBeenCalled());
    // EVENT was unsaved here (the server said so): a page read before that can't put it back.
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await act(async () => held.save[0]?.resolve(false));
    await fireEvent.press(screen.getByRole("button", { name: "Mark saved" }));
    expect(shown()).toMatchObject({ saved: false, otherSaved: true });
  });

  describe("a refused Save or Follow offers the way on", () => {
    const lastButtons = () => jest.mocked(Alert.alert).mock.lastCall?.[2] ?? [];

    it("a 403 offers Send code: it emails a code and opens the code screen", async () => {
      const { calls, held } = heldCalls();
      const resendSignUpCode = jest.fn(async () => undefined);
      await renderProvider(calls, SIGNED_IN, { resendSignUpCode });
      await waitFor(() => expect(calls.savedIds).toHaveBeenCalled());
      await fireEvent.press(screen.getByRole("button", { name: "Save" }));
      await act(async () => held.save[0]?.reject(new MemberError("unverified", "Verify your email.", 403)));
      await waitFor(() => expect(alert).toHaveBeenCalledWith(CONFIRM_EMAIL_TO_SAVE, CONFIRM_EMAIL_MESSAGE, expect.any(Array), expect.any(Object)));
      expect(lastButtons().map((button) => button.text)).toEqual(["Cancel", "Send code"]);
      await act(async () => lastButtons()[1]?.onPress?.());
      expect(resendSignUpCode).toHaveBeenCalledWith("fan@example.com");
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/account/verify-email", params: { email: "fan@example.com", confirming: "1" } });
    });

    it("says when the code couldn't be sent, and stays", async () => {
      const { calls, held } = heldCalls();
      const resendSignUpCode = jest.fn(async () => Promise.reject(new Error("nope")));
      await renderProvider(calls, SIGNED_IN, { resendSignUpCode });
      await waitFor(() => expect(calls.followingIds).toHaveBeenCalled());
      await fireEvent.press(screen.getByRole("button", { name: "Follow" }));
      await act(async () => held.follow[0]?.reject(new MemberError("unverified", "Verify your email.", 403)));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
      await act(async () => lastButtons()[1]?.onPress?.());
      await waitFor(() => expect(alert).toHaveBeenLastCalledWith("Couldn’t send the code", expect.any(String), expect.any(Array), expect.any(Object)));
      expect(mockPush).not.toHaveBeenCalled();
    });

    it("a 401 whose session is over offers Sign in, and the save is done once signed in again", async () => {
      const { calls, held } = heldCalls();
      const recheckSession = jest.fn(async (): Promise<SessionCheck> => {
        setAuth({ status: "signed-out" });
        return "signed-out";
      });
      await renderProvider(calls, SIGNED_IN, { recheckSession });
      await waitFor(() => expect(calls.savedIds).toHaveBeenCalled());
      await fireEvent.press(screen.getByRole("button", { name: "Save" }));
      await act(async () => held.save[0]?.reject(new MemberError("signed-out", "Signed out.", 401)));
      await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn’t save the event", SESSION_ENDED, expect.any(Array), expect.any(Object)));
      expect(lastButtons().map((button) => button.text)).toEqual(["Cancel", "Sign in"]);
      await act(async () => lastButtons()[1]?.onPress?.());
      expect(mockPush).toHaveBeenCalledWith("/account/sign-in");
      await act(async () => setAccountScreenOpen(true));
      await act(async () => setAuth(SIGNED_IN));
      await waitFor(() => expect(calls.save).toHaveBeenCalledTimes(2));
    });

    it("a 401 it can't confirm (offline) is OK only", async () => {
      const { calls, held } = heldCalls();
      const recheckSession = jest.fn(async (): Promise<SessionCheck> => "offline");
      await renderProvider(calls, SIGNED_IN, { recheckSession });
      await waitFor(() => expect(calls.savedIds).toHaveBeenCalled());
      await fireEvent.press(screen.getByRole("button", { name: "Save" }));
      await act(async () => held.save[0]?.reject(new MemberError("signed-out", "Signed out.", 401)));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
      expect(lastButtons().map((button) => button.text)).toEqual(["OK"]);
    });
  });
});
