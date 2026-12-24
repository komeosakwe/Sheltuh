import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { ApiError, OFFLINE_MESSAGE, type RequestOptions } from "~/api/client";
import SavedScreen from "~/app/(fan)/(tabs)/saved";
import type { AuthContextValue } from "~/auth/AuthProvider";
import { eventCache } from "~/fan/event-cache";
import type { PublicEvent } from "~/shared";
import { brand } from "~/theme/tokens";
import { eventId, fakeApi, publicEvent } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";
import { FanProviders, SIGNED_IN, SIGNED_OUT } from "./member-harness";

const mockPush = jest.fn();
const mockNavigate = jest.fn();
let mockFocused = true;
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: mockNavigate, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useScrollToTop: jest.fn(),
  useIsFocused: () => mockFocused,
}));

let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

// The phone's text size: large (at or past LARGE_TEXT_SCALE) when set.
let mockLargeText = false;
jest.mock("~/fan/large-text", () => ({ ...jest.requireActual<typeof import("~/fan/large-text")>("~/fan/large-text"), useLargeText: () => mockLargeText }));

/** Wed 11 Nov 2026, noon in Melbourne. */
const NOW = Date.parse("2026-11-11T01:00:00.000Z");

const saved = (event: PublicEvent, favouritedAt = "2026-11-10T00:00:00.000Z") => ({ ...event, favouritedAt });

interface Routes {
  favourites?: (path: string) => unknown;
  ids?: string[];
  save?: (options: RequestOptions) => unknown;
  /** GET /me/following (each page), and the followed ids. */
  hosts?: (path: string) => unknown;
  followed?: string[];
}

/** The API: GET /favourites (each page from `favourites`), the ids, and PUT / DELETE /events/{id}/favourite. */
function api({ favourites = () => ({ items: [] }), ids = [], save, hosts = () => ({ items: [] }), followed = [] }: Routes) {
  return fakeApi((path, options) => {
    if (path === "/favourites/ids") return { eventIds: ids };
    if (path === "/me/following/ids") return { organiserIds: followed };
    if (path.startsWith("/me/following")) return hosts(path);
    if (path === "/organisers/me") throw new ApiError(404, "Not found.");
    if (path.startsWith("/favourites")) return favourites(path);
    if (/^\/events\/[^/]+\/favourite$/.test(path)) return save ? save(options) : { favourited: options.method === "PUT" };
    throw new Error(`unexpected ${path}`);
  });
}

async function openSaved(auth: AuthContextValue = fakeAuth(SIGNED_IN)) {
  const view = await render(
    <FanProviders auth={auth}>
      <SavedScreen />
    </FanProviders>,
  );
  return { auth, view };
}

const favouriteReads = () => mockApi.calls.filter((call) => call.path.startsWith("/favourites") && call.path !== "/favourites/ids");

describe("Saved", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    eventCache.clear();
    mockPush.mockClear();
    mockNavigate.mockClear();
    mockFocused = true;
    mockLargeText = false;
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("lists the hosts followed under Hosts, a page at a time, each opening its page", async () => {
    const host = (n: number) => ({ organiserId: eventId(n), displayName: `Host ${n}`, notifyNewEvents: true, followedAt: "2026-11-01T00:00:00.000Z" });
    mockApi = api({
      favourites: () => ({ items: [saved(publicEvent(1, { title: "Here & Now" }))] }),
      followed: [eventId(1), eventId(2)],
      hosts: (path) => (path.includes("cursor=next") ? { items: [host(2)] } : { items: [host(1)], nextCursor: "next" }),
    });
    await openSaved();
    const chip = await screen.findByRole("radio", { name: "Hosts · 2" });
    // Read only once it's chosen.
    expect(mockApi.calls.some((call) => call.path === "/me/following")).toBe(false);
    await fireEvent.press(chip);
    await fireEvent.press(await screen.findByRole("link", { name: "Host 1" }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/organisers/[organiserId]", params: { organiserId: eventId(1) } });
    expect(screen.queryByRole("link", { name: /^Here & Now, / })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("link", { name: "Host 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Following Host 1" })).toBeTruthy();
  });

  it("Hosts: its count is read again with the list, so a host unfollowed on the web isn't still counted over none", async () => {
    const followed = [eventId(1)];
    mockApi = api({ followed });
    await openSaved();
    const chip = await screen.findByRole("radio", { name: "Hosts · 1" });
    followed.length = 0;
    await fireEvent.press(chip);
    expect(await screen.findByRole("header", { name: "No hosts saved" })).toBeTruthy();
    expect(await screen.findByRole("radio", { name: "Hosts" })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "Hosts · 1" })).toBeNull();
  });

  it("Hosts: says so with none followed, and Try again after a failed read", async () => {
    let fail = true;
    mockApi = api({
      hosts: () => {
        if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
        return { items: [] };
      },
    });
    await openSaved();
    await fireEvent.press(await screen.findByRole("radio", { name: "Hosts" }));
    expect(await screen.findByRole("header", { name: "Couldn’t load the hosts you follow" })).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("header", { name: "No hosts saved" })).toBeTruthy();
  });

  it("signed out, asks to sign in, with the orange Sign in and an outline Create an account, and reads nothing", async () => {
    mockApi = api({});
    await openSaved(fakeAuth(SIGNED_OUT));
    expect(screen.getByRole("header", { name: "Saved" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Sign in to see what you’ve saved" })).toBeTruthy();
    expect(screen.getByText("Save events from Scene and they’ll show up here.")).toBeTruthy();
    const signIn = screen.getByRole("button", { name: "Sign in" });
    expect(StyleSheet.flatten(signIn.props.style)).toMatchObject({ backgroundColor: brand.signal, flexGrow: 1, flexBasis: 189 });
    await fireEvent.press(signIn);
    expect(mockPush).toHaveBeenCalledWith("/account/sign-in");
    await fireEvent.press(screen.getByRole("button", { name: "Create an account" }));
    expect(mockPush).toHaveBeenCalledWith("/account/sign-up");
    expect(mockApi.calls).toEqual([]);
  });

  it("signed out at large text, stacks Sign in and Create an account full width", async () => {
    mockApi = api({});
    mockLargeText = true;
    await openSaved(fakeAuth(SIGNED_OUT));
    for (const name of ["Sign in", "Create an account"]) {
      expect(StyleSheet.flatten(screen.getByRole("button", { name }).props.style)).toMatchObject({ flexGrow: 1, flexBasis: "100%" });
    }
  });

  it("shows placeholder rows while the first page loads", async () => {
    let answer: (value: unknown) => void = () => undefined;
    mockApi = api({ favourites: () => new Promise((resolve) => (answer = resolve)) });
    await openSaved();
    expect(screen.getByLabelText("Loading saved events").props.accessibilityState).toMatchObject({ busy: true });
    await act(async () => answer({ items: [saved(publicEvent(1, { title: "Here & Now" }))] }));
    expect(screen.queryByLabelText("Loading saved events")).toBeNull();
    expect(screen.getByRole("link", { name: /^Here & Now, / })).toBeTruthy();
  });

  it("lists saved events as App v8 tiles, each opening its event, with its Save on the photo as a sibling", async () => {
    mockApi = api({ favourites: () => ({ items: [saved(publicEvent(1, { title: "Here & Now" })), saved(publicEvent(2, { title: "Spring" }))] }), ids: [eventId(1), eventId(2)] });
    await openSaved();
    // Title, the date and suburb, the host.
    const row = await screen.findByRole("link", { name: /^Here & Now, Sat 14 Nov · [^,]+, .+$/ });
    const save = await screen.findByRole("button", { name: "Save Here & Now" });
    await waitFor(() => expect(save.props.accessibilityState).toMatchObject({ selected: true, busy: false }));
    // The Save isn't inside the row's link: two controls, side by side.
    expect(within(row).queryByRole("button", { name: "Save Here & Now" })).toBeNull();
    await fireEvent.press(row);
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/events/[slug]", params: { slug: "event-1" } });
    expect(screen.getByText("That’s everything for now.")).toBeTruthy();
  });

  it("unsaving flips the bookmark at once, says so, and keeps the row until the tab is left", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions");
    let items = [saved(publicEvent(1, { title: "Here & Now" })), saved(publicEvent(2, { title: "Spring" }))];
    mockApi = api({ favourites: () => ({ items }), ids: [eventId(1), eventId(2)] });
    const { view } = await openSaved();
    const save = await screen.findByRole("button", { name: "Save Here & Now" });
    await waitFor(() => expect(save.props.accessibilityState).toMatchObject({ selected: true }));

    await fireEvent.press(save);
    expect(screen.getByRole("button", { name: "Save Here & Now" }).props.accessibilityState).toMatchObject({ selected: false });
    await waitFor(() => expect(announce).toHaveBeenCalledWith("Removed from Saved", { queue: true }));
    expect(mockApi.calls.some((call) => call.path === `/events/${eventId(1)}/favourite` && call.options.method === "DELETE")).toBe(true);
    // Still listed: a mis-tap is undone by tapping again.
    expect(screen.getByRole("link", { name: /^Here & Now, / })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Save Here & Now" }));
    await waitFor(() => expect(announce).toHaveBeenCalledWith("Saved", { queue: true }));
    expect(screen.getByRole("button", { name: "Save Here & Now" }).props.accessibilityState).toMatchObject({ selected: true });

    // Unsaved again, then the tab is left and opened again: the list is read again, and the row has gone.
    await fireEvent.press(screen.getByRole("button", { name: "Save Here & Now" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save Here & Now" }).props.accessibilityState).toMatchObject({ selected: false, busy: false }));
    items = [saved(publicEvent(2, { title: "Spring" }))];
    const reads = favouriteReads().length;
    mockFocused = false;
    await view.rerender(
      <FanProviders auth={fakeAuth(SIGNED_IN)}>
        <SavedScreen />
      </FanProviders>,
    );
    expect(favouriteReads()).toHaveLength(reads);
    mockFocused = true;
    await view.rerender(
      <FanProviders auth={fakeAuth(SIGNED_IN)}>
        <SavedScreen />
      </FanProviders>,
    );
    await waitFor(() => expect(screen.queryByRole("link", { name: /^Here & Now, / })).toBeNull());
    expect(favouriteReads()).toHaveLength(reads + 1);
    expect(screen.getByRole("link", { name: /^Spring, / })).toBeTruthy();
  });

  it("shows a listed event as saved even when the saved ids are older: a tap removes it, never saves it again", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockClear();
    // The ids read doesn't have event 1 yet (saved on the web since): the page does.
    mockApi = api({ favourites: () => ({ items: [saved(publicEvent(1, { title: "Here & Now" }))] }), ids: [] });
    await openSaved();
    const save = await screen.findByRole("button", { name: "Save Here & Now" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Save Here & Now" }).props.accessibilityState).toMatchObject({ selected: true, busy: false }));
    await fireEvent.press(save);
    await waitFor(() => expect(announce).toHaveBeenCalledWith("Removed from Saved", { queue: true }));
    const writes = mockApi.calls.filter((call) => call.path === `/events/${eventId(1)}/favourite`);
    expect(writes.map((call) => call.options.method)).toEqual(["DELETE"]);
    expect(announce).not.toHaveBeenCalledWith("Saved", { queue: true });
  });

  it("marks a next page's events as saved too", async () => {
    mockApi = api({
      favourites: (path) =>
        path === "/favourites"
          ? { items: [saved(publicEvent(1, { title: "Here & Now" }))], nextCursor: "next-1" }
          : { items: [saved(publicEvent(2, { title: "Spring" }))], nextCursor: null },
      ids: [eventId(1)],
    });
    await openSaved();
    await screen.findByRole("link", { name: /^Here & Now, / });
    await act(async () => fireEvent(screen.getByTestId("saved-list"), "endReached"));
    await screen.findByRole("link", { name: /^Spring, / });
    expect(screen.getByRole("button", { name: "Save Spring" }).props.accessibilityState).toMatchObject({ selected: true });
  });

  it("reads the saved ids again each time the tab comes into view", async () => {
    mockApi = api({ favourites: () => ({ items: [saved(publicEvent(1, { title: "Here & Now" }))] }), ids: [eventId(1)] });
    const { view } = await openSaved();
    await screen.findByRole("link", { name: /^Here & Now, / });
    const idReads = () => mockApi.calls.filter((call) => call.path === "/favourites/ids").length;
    await waitFor(() => expect(screen.getByRole("button", { name: "Save Here & Now" }).props.accessibilityState).toMatchObject({ busy: false }));
    const before = idReads();
    mockFocused = false;
    await view.rerender(
      <FanProviders auth={fakeAuth(SIGNED_IN)}>
        <SavedScreen />
      </FanProviders>,
    );
    expect(idReads()).toBe(before);
    mockFocused = true;
    await view.rerender(
      <FanProviders auth={fakeAuth(SIGNED_IN)}>
        <SavedScreen />
      </FanProviders>,
    );
    await waitFor(() => expect(idReads()).toBe(before + 1));
  });

  it("reads the next page by its cursor at the list's end", async () => {
    mockApi = api({
      favourites: (path) =>
        path === "/favourites"
          ? { items: [saved(publicEvent(1, { title: "Here & Now" }))], nextCursor: "next-1" }
          : { items: [saved(publicEvent(2, { title: "Spring" }))], nextCursor: null },
    });
    await openSaved();
    await screen.findByRole("link", { name: /^Here & Now, / });
    await act(async () => fireEvent(screen.getByTestId("saved-list"), "endReached"));
    expect(await screen.findByRole("link", { name: /^Spring, / })).toBeTruthy();
    expect(favouriteReads().map((call) => call.path)).toEqual(["/favourites", "/favourites?cursor=next-1"]);
  });

  it("says when nothing is saved, and Browse Scene goes to Scene", async () => {
    mockApi = api({});
    await openSaved();
    expect(await screen.findByRole("header", { name: "Nothing saved yet" })).toBeTruthy();
    expect(screen.getByText("Tap the heart on any event to keep it here. Only you can see this list.")).toBeTruthy();
    // App v8's empty state: centred, its one next step hugging its label.
    expect(screen.getByRole("button", { name: "Explore events" })).toHaveStyle({ alignSelf: "center" });
    await fireEvent.press(screen.getByRole("button", { name: "Explore events" }));
    expect(mockNavigate).toHaveBeenCalledWith("/");
  });

  it("splits the saved events into Coming up and Past, counted once every page is read", async () => {
    const past = publicEvent(2, { title: "Last Month", startsAt: "2026-10-10T06:00:00.000Z", endsAt: "2026-10-10T10:00:00.000Z" });
    mockApi = api({ favourites: () => ({ items: [saved(publicEvent(1, { title: "Here & Now" })), saved(past)] }), ids: [eventId(1), eventId(2)] });
    await openSaved();
    expect(await screen.findByRole("link", { name: /^Here & Now, / })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Last Month, / })).toBeNull();
    expect(screen.getByRole("radio", { name: "Coming up · 1" }).props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByRole("radio", { name: "Past · 1" }));
    expect(await screen.findByRole("link", { name: /^Last Month, / })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Here & Now, / })).toBeNull();
  });

  it("says why it couldn't load, and Try again reads it", async () => {
    let fail = true;
    mockApi = api({
      favourites: () => {
        if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
        return { items: [saved(publicEvent(1, { title: "Here & Now" }))] };
      },
    });
    await openSaved();
    expect(await screen.findByRole("header", { name: "Couldn’t load what you’ve saved" })).toBeTruthy();
    expect(screen.getByText(OFFLINE_MESSAGE)).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /^Here & Now, / })).toBeTruthy();
  });

  it("checks the session when the list is refused with a 401", async () => {
    mockApi = api({
      favourites: () => {
        throw new ApiError(401, "Sign in again.");
      },
    });
    const { auth } = await openSaved();
    await screen.findByRole("header", { name: "Couldn’t load what you’ve saved" });
    expect(auth.recheckSession).toHaveBeenCalled();
  });

  it("asks to confirm the email on a 403, and Send code emails one and opens the code screen", async () => {
    mockApi = api({
      favourites: () => {
        throw new ApiError(403, "Confirm your email first.");
      },
    });
    const { auth } = await openSaved();
    expect(await screen.findByRole("header", { name: "Confirm your email" })).toBeTruthy();
    expect(screen.getByText("Confirm fan@example.com to see your saved events.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
    expect(auth.resendSignUpCode).toHaveBeenCalledWith("fan@example.com");
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/account/verify-email", params: { email: "fan@example.com", confirming: "1" } });
  });

  it("says when the code couldn't be sent, and stays", async () => {
    mockApi = api({
      favourites: () => {
        throw new ApiError(403, "Confirm your email first.");
      },
    });
    await openSaved(fakeAuth(SIGNED_IN, { resendSignUpCode: jest.fn(async () => Promise.reject(new Error("nope"))) }));
    await fireEvent.press(await screen.findByRole("button", { name: "Send code" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("Couldn’t send a new code. Check the email address, then try again.")).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("keeps the list with a notice when a pull to refresh fails, and reads the saved ids again", async () => {
    let fail = false;
    mockApi = api({
      favourites: () => {
        if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
        return { items: [saved(publicEvent(1, { title: "Here & Now" }))] };
      },
    });
    await openSaved();
    await screen.findByRole("link", { name: /^Here & Now, / });
    const idReads = mockApi.calls.filter((call) => call.path === "/favourites/ids").length;
    fail = true;
    const refresh = screen.getByTestId("saved-list").props.refreshControl;
    await act(async () => refresh.props.onRefresh());
    expect(await screen.findByText("Couldn’t refresh.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Here & Now, / })).toBeTruthy();
    expect(mockApi.calls.filter((call) => call.path === "/favourites/ids").length).toBe(idReads + 1);
  });

  it("offline with a stored session: says so, and Try again retries the session", async () => {
    mockApi = api({});
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined).mockClear();
    const { auth } = await openSaved(fakeAuth({ status: "offline" }));
    expect(screen.getByRole("header", { name: "Couldn’t load what you’ve saved" })).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(`Couldn’t load what you’ve saved. ${OFFLINE_MESSAGE}`);
    expect(screen.getByRole("button", { name: "Try again" })).toHaveStyle({ alignSelf: "center" });
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(auth.retrySession).toHaveBeenCalled();
  });
});
