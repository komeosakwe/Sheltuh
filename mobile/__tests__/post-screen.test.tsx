import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AppState, StyleSheet, type AppStateStatus } from "react-native";
import { ApiError, OFFLINE_MESSAGE } from "~/api/client";
import PostScreen from "~/app/(fan)/(tabs)/post";
import { APPLY_ON_WEB, REJECTED_NO_NOTE } from "~/fan/member/PostTab";
import { LINK_FAILED_MESSAGE } from "~/fan/open-link";
import { siteUrl } from "~/ui/legal";
import type { AuthContextValue } from "~/auth/AuthProvider";
import type { OrganiserRecord } from "~/shared";
import { brand } from "~/theme/tokens";
import { fakeApi } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";
import { FanProviders, SIGNED_IN, SIGNED_OUT } from "./member-harness";

const mockPush = jest.fn();
let mockFocused = true;
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useIsFocused: () => mockFocused,
}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));

let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

// The phone's text size: large (at or past LARGE_TEXT_SCALE) when set.
let mockLargeText = false;
jest.mock("~/fan/large-text", () => ({ ...jest.requireActual<typeof import("~/fan/large-text")>("~/fan/large-text"), useLargeText: () => mockLargeText }));

function host(overrides: Partial<OrganiserRecord> = {}): OrganiserRecord {
  return {
    organiserId: "11111111-1111-4111-8111-111111111111",
    displayName: "Here & Now Collective",
    contactEmail: "hello@example.com",
    description: "",
    categories: ["live-music"],
    status: "approved",
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    ...overrides,
  };
}

/** The API, with GET /organisers/me answered by `me` (throw for an error). */
function api(me: () => unknown) {
  return fakeApi((path) => {
    if (path === "/organisers/me") return me();
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
    throw new Error(`unexpected ${path}`);
  });
}

const meReads = () => mockApi.calls.filter((call) => call.path === "/organisers/me").length;

async function openPost(auth: AuthContextValue = fakeAuth(SIGNED_IN)) {
  const view = await render(
    <FanProviders auth={auth}>
      <PostScreen />
    </FanProviders>,
  );
  return { auth, view };
}

const openBrowser = jest.requireMock<{ openBrowserAsync: jest.Mock }>("expo-web-browser").openBrowserAsync;

describe("Post, the + tab", () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockFocused = true;
    mockLargeText = false;
    openBrowser.mockReset();
    openBrowser.mockResolvedValue({ type: "cancel" });
  });
  afterEach(() => {
    // Only the application form is on the website; nothing else on this tab leaves the app.
    for (const [url] of openBrowser.mock.calls) expect(url).toBe(siteUrl("/organisers/apply"));
  });

  it("signed out: Create an account (it promises no form yet), Sign in signs in, and nothing is read", async () => {
    mockApi = api(() => host());
    await openPost(fakeAuth(SIGNED_OUT));
    expect(screen.getByRole("header", { name: "Post" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Host on Sheltüh" })).toBeTruthy();
    expect(screen.getByText("Post your events, sell tickets and check people in at the door.")).toBeTruthy();
    // App v8 HO2's three reasons, each a heading.
    for (const reason of ["New faces for your room", "Tickets, sorted", "See who’s coming"]) expect(screen.getByRole("header", { name: reason })).toBeTruthy();
    expect(screen.getByText("Sell in the app. Prices always include fees. Payouts go to your bank through Stripe.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Become a host" })).toBeNull();
    const create = screen.getByRole("button", { name: "Create an account" });
    // 189 keeps "Create an account" on one line: the pair stacks on phones.
    expect(StyleSheet.flatten(create.props.style)).toMatchObject({ backgroundColor: brand.signal, flexBasis: 189 });
    await fireEvent.press(create);
    expect(mockPush).toHaveBeenCalledWith("/account/sign-up");
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    expect(mockPush).toHaveBeenCalledWith("/account/sign-in");
    expect(mockApi.calls).toEqual([]);
  });

  it("signed out at large text, stacks Create an account and Sign in full width", async () => {
    mockApi = api(() => host());
    mockLargeText = true;
    await openPost(fakeAuth(SIGNED_OUT));
    for (const name of ["Create an account", "Sign in"]) {
      expect(StyleSheet.flatten(screen.getByRole("button", { name }).props.style)).toMatchObject({ flexGrow: 1, flexBasis: "100%" });
    }
  });

  it("shows placeholders while the account's host is read", async () => {
    // The tab's read and the account's own (for Follow) both wait.
    const answers: ((value: unknown) => void)[] = [];
    mockApi = api(() => new Promise((resolve) => answers.push(resolve)));
    await openPost();
    expect(screen.getByLabelText("Loading your host account").props.accessibilityState).toMatchObject({ busy: true });
    await act(async () => answers.forEach((answer) => answer(host())));
    expect(screen.queryByLabelText("Loading your host account")).toBeNull();
  });

  it("with no application, invites them to become a host: Apply to host opens the form on the website", async () => {
    mockApi = api(() => {
      throw new ApiError(404, "Not found.");
    });
    await openPost();
    expect(await screen.findByRole("header", { name: "Host on Sheltüh" })).toBeTruthy();
    expect(screen.getByText("For anyone who puts on nights in Melbourne: gigs, openings, workshops, pop-ups.")).toBeTruthy();
    expect(screen.getByRole("header", { name: "Tickets, sorted" })).toBeTruthy();
    expect(screen.queryByText(/soon/)).toBeNull();
    expect(screen.getByText(APPLY_ON_WEB)).toBeTruthy();
    const apply = screen.getByRole("button", { name: "Apply to host" });
    expect(apply.props.accessibilityHint).toBe("Opens our website");
    await fireEvent.press(apply);
    expect(openBrowser).toHaveBeenCalledWith(siteUrl("/organisers/apply"));
  });

  it("reads the host again once the form's browser closes, so an application just sent shows", async () => {
    let sent = false;
    mockApi = api(() => {
      if (!sent) throw new ApiError(404, "Not found.");
      return host({ status: "pending" });
    });
    openBrowser.mockImplementation(async () => {
      sent = true;
      return { type: "cancel" };
    });
    await openPost();
    await fireEvent.press(await screen.findByRole("button", { name: "Apply to host" }));
    expect(await screen.findByRole("header", { name: "Your application is being reviewed" })).toBeTruthy();
  });

  it("reads the host again when the app comes back to the front (Android's browser is another screen)", async () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    mockApi = api(() => host({ status: "pending" }));
    await openPost();
    await screen.findByRole("header", { name: "Your application is being reviewed" });
    const reads = meReads();
    await act(async () => listeners.forEach((listener) => listener("background")));
    expect(meReads()).toBe(reads);
    await act(async () => listeners.forEach((listener) => listener("active")));
    expect(meReads()).toBeGreaterThan(reads);
  });

  it("says so when the website can't be opened", async () => {
    openBrowser.mockRejectedValue(new Error("no browser"));
    mockApi = api(() => {
      throw new ApiError(404, "Not found.");
    });
    await openPost();
    await fireEvent.press(await screen.findByRole("button", { name: "Apply to host" }));
    expect(await screen.findByText(LINK_FAILED_MESSAGE)).toBeTruthy();
  });

  it("says a pending application is being reviewed, and the name it was made as", async () => {
    mockApi = api(() => host({ status: "pending" }));
    await openPost();
    expect(await screen.findByRole("header", { name: "Your application is being reviewed" })).toBeTruthy();
    expect(screen.getByText("We’ll let you know once it’s decided.")).toBeTruthy();
    expect(screen.getByText("Applied as Here & Now Collective")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says an application wasn't approved, with the reviewer's note when there is one", async () => {
    mockApi = api(() => host({ status: "rejected", rejectionReason: "Tell us more about your events." }));
    await openPost();
    expect(await screen.findByRole("header", { name: "Application not approved" })).toBeTruthy();
    expect(screen.getByText("Reviewer note: Tell us more about your events.")).toBeTruthy();
    expect(screen.queryByText(REJECTED_NO_NOTE)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Edit and resubmit" }));
    expect(openBrowser).toHaveBeenCalledWith(siteUrl("/organisers/apply"));
  });

  it("without a reviewer note, a rejected application says how to ask (the site's support address)", async () => {
    mockApi = api(() => host({ status: "rejected", rejectionReason: "  " }));
    await openPost();
    expect(await screen.findByRole("header", { name: "Application not approved" })).toBeTruthy();
    expect(screen.queryByText(/^Reviewer note/)).toBeNull();
    expect(screen.getByText("Email support@sheltuh.com.au if you’d like to know more or apply again.").props.selectable).toBe(true);
  });

  it("an approved host gets their name and Door check-in, and no posting entry until the native poster ships", async () => {
    mockApi = api(() => host());
    await openPost();
    expect(await screen.findByRole("header", { name: "You’re a host" })).toBeTruthy();
    expect(screen.getByText("Here & Now Collective")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create an event" })).toBeNull();
    expect(screen.queryByRole("link", { name: /^Your events/ })).toBeNull();
    await fireEvent.press(screen.getByRole("link", { name: "Door check-in, For hosts and their door staff" }));
    expect(mockPush).toHaveBeenCalledWith("/door");
  });

  it("asks to confirm the email on a 403, with Send code", async () => {
    mockApi = api(() => {
      throw new ApiError(403, "Confirm your email first.");
    });
    const { auth } = await openPost();
    expect(await screen.findByRole("header", { name: "Confirm your email" })).toBeTruthy();
    expect(screen.getByText("Confirm fan@example.com to apply.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
    expect(auth.resendSignUpCode).toHaveBeenCalledWith("fan@example.com");
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/account/verify-email", params: { email: "fan@example.com", confirming: "1" } });
  });

  it("says why it couldn't load, and Try again reads it", async () => {
    let fail = true;
    mockApi = api(() => {
      if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
      return host({ status: "pending" });
    });
    await openPost();
    expect(await screen.findByRole("header", { name: "Couldn’t load your host account" })).toBeTruthy();
    expect(screen.getByText(OFFLINE_MESSAGE)).toBeTruthy();
    // App v8's empty state: centred, the one next step hugging its label.
    expect(screen.getByRole("button", { name: "Try again" })).toHaveStyle({ alignSelf: "center" });
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("header", { name: "Your application is being reviewed" })).toBeTruthy();
  });

  it("reads the host again each time the tab is opened: a decision made meanwhile shows", async () => {
    let record = host({ status: "pending" });
    mockApi = api(() => record);
    const { view } = await openPost();
    expect(await screen.findByRole("header", { name: "Your application is being reviewed" })).toBeTruthy();
    const reads = meReads();
    mockFocused = false;
    await view.rerender(
      <FanProviders auth={fakeAuth(SIGNED_IN)}>
        <PostScreen />
      </FanProviders>,
    );
    record = host();
    mockFocused = true;
    await view.rerender(
      <FanProviders auth={fakeAuth(SIGNED_IN)}>
        <PostScreen />
      </FanProviders>,
    );
    expect(await screen.findByRole("header", { name: "You’re a host" })).toBeTruthy();
    expect(meReads()).toBe(reads + 1);
  });

  it("keeps what's shown when a read again fails", async () => {
    let fail = false;
    mockApi = api(() => {
      if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
      return host({ status: "pending" });
    });
    const { view } = await openPost();
    expect(await screen.findByRole("header", { name: "Your application is being reviewed" })).toBeTruthy();
    fail = true;
    const refresh = screen.getByTestId("post-screen").props.refreshControl;
    await act(async () => refresh.props.onRefresh());
    await waitFor(() => expect(meReads()).toBeGreaterThanOrEqual(2));
    expect(screen.getByRole("header", { name: "Your application is being reviewed" })).toBeTruthy();
    view.unmount();
  });
});
