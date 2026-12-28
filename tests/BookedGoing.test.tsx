// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import CheckoutConfirmation from "@/components/CheckoutConfirmation";
import { ApiError } from "@/lib/api/client";
import type { PublicEvent } from "@/lib/api/public-events";
import type { CustomerOrder, MyGoingStatus, ProfileRecord } from "@/lib/api/types";
import { SessionExpiredError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { MY_TICKETS_HREF } from "@/lib/my-tickets-href";
import { rememberSharePrompt } from "@/lib/share-prompt";
import { callsTokenFirst, FakeAuthProvider, fakeAuthValue, switchableSession } from "./test-utils/fakeAuth";

/** Who's Going straight after buying (components/whos-going/BookedGoing.tsx), on the ticket page. */

let orders = 0;
let ORD = "";
const params: Record<string, string> = {};
const router = { push: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(params), useRouter: () => router }));
vi.mock("@/lib/api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api/client")>()), isApiConfigured: true }));
const getOrderBySession = vi.fn();
vi.mock("@/lib/api/orders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/orders")>()),
  getOrderBySession: (...args: unknown[]) => getOrderBySession(...args),
}));
const getPublicEventBySlug = vi.fn();
vi.mock("@/lib/api/public-events", () => ({ getPublicEventBySlug: (...args: unknown[]) => getPublicEventBySlug(...args) }));
const api = { getGoingSummary: vi.fn(), getMyGoingStatus: vi.fn(), listGoingAttendees: vi.fn(), setGoing: vi.fn(), unsetGoing: vi.fn() };
vi.mock("@/lib/api/going", () => ({
  getGoingSummary: (...args: unknown[]) => api.getGoingSummary(...args),
  getMyGoingStatus: (...args: unknown[]) => api.getMyGoingStatus(...args),
  listGoingAttendees: (...args: unknown[]) => api.listGoingAttendees(...args),
  setGoing: (...args: unknown[]) => api.setGoing(...args),
  unsetGoing: (...args: unknown[]) => api.unsetGoing(...args),
}));
const profiles = { getMyProfile: vi.fn(), saveMyProfile: vi.fn() };
vi.mock("@/lib/api/profiles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/profiles")>()),
  getMyProfile: (...args: unknown[]) => profiles.getMyProfile(...args),
  saveMyProfile: (...args: unknown[]) => profiles.saveMyProfile(...args),
}));

const HOUR = 3_600_000;
const start = Math.ceil(Date.now() / HOUR) * HOUR + 7 * 24 * HOUR;
const startsAt = new Date(start).toISOString();
const endsAt = new Date(start + 4 * HOUR).toISOString();
const ORDER: CustomerOrder = {
  status: "paid",
  reference: "#7C1F2E0A",
  eventTitle: "Neon Static",
  eventSlug: "neon-static",
  eventListed: true,
  eventStartsAt: startsAt,
  eventEndsAt: endsAt,
  venueName: "The Tote",
  suburb: "Collingwood",
  maskedEmail: "a***@example.com",
  buyerName: "Alex Doe",
  subtotalCents: 0,
  buyerFeeCents: 0,
  totalCents: 0,
  tickets: [{ ticketCode: "7KQM-2HXD", ticketTypeName: "General admission", checkedInAt: null }],
};
const EVENT: PublicEvent = {
  organiserId: "org-1",
  eventId: "evt-1",
  slug: "neon-static",
  title: "Neon Static",
  description: "Live electronics.",
  category: "live-music",
  venueName: "The Tote",
  venueAddress: "67 Johnston Street",
  suburb: "Collingwood",
  startsAt,
  endsAt,
  organiserName: "Neon",
  imageUrl: "/events/street-market.jpg",
  ticketTypes: [],
  ticketingMode: "sheltuh",
  externalFree: false,
  externalProvider: null,
};
const profile = (displayName: string, fields: Partial<ProfileRecord> = {}): ProfileRecord => ({ displayName, suspended: false, createdAt: startsAt, updatedAt: startsAt, ...fields });
const me = (fields: Partial<MyGoingStatus> = {}): MyGoingStatus => ({ going: false, eligible: true, hasProfile: true, ...fields });

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
  Element.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  orders += 1;
  ORD = `ord_${String(orders).padStart(32, "0")}`;
  params.session_id = ORD;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, blob: async () => new Blob(["jpeg"], { type: "image/jpeg" }) })));
  getOrderBySession.mockResolvedValue(ORDER);
  getPublicEventBySlug.mockResolvedValue(EVENT);
  api.getGoingSummary.mockResolvedValue({ count: 0, closed: false, countHidden: true });
  api.getMyGoingStatus.mockResolvedValue(me());
  api.listGoingAttendees.mockResolvedValue({ items: [] });
  api.setGoing.mockResolvedValue(me({ going: true }));
  api.unsetGoing.mockResolvedValue(me());
  profiles.getMyProfile.mockResolvedValue(profile("Mia T."));
  profiles.saveMyProfile.mockImplementation(async ({ displayName }: { displayName: string }) => profile(displayName));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const fn of [getOrderBySession, getPublicEventBySlug, router.push, router.replace, ...Object.values(api), ...Object.values(profiles)]) fn.mockReset();
  for (const key of Object.keys(params)) delete params[key];
  sessionStorage.clear();
});

const SLOW = { timeout: 5_000 };
const noProfile = () => {
  api.getMyGoingStatus.mockResolvedValue(me({ hasProfile: false }));
  profiles.getMyProfile.mockRejectedValue(new ApiError(404, "No profile."));
};

/** The order's page: opened later (the ticket), or in the tab that bought it, past its prompt unless `prompt`. */
async function openPage({ bought = false, prompt = false, auth = fakeAuthValue({ userId: "u1", email: "alex@example.com" }) }: { bought?: boolean; prompt?: boolean; auth?: AuthContextValue } = {}) {
  if (bought) rememberSharePrompt({ orderId: ORD });
  render(
    <FakeAuthProvider value={auth}>
      <CheckoutConfirmation />
    </FakeAuthProvider>,
  );
  if (!bought) return screen.findByRole("img", { name: /^QR code for ticket/ }, SLOW);
  fireEvent.click(await screen.findByRole("dialog", { name: "You’re in." }, SLOW));
  const dialog = screen.getByRole("dialog", { name: "Share that you’re going." });
  if (!prompt) fireEvent.click(within(dialog).getByRole("button", { name: "View your ticket" }));
  return dialog;
}
const signedOut = () => fakeAuthValue({ status: "signed-out", email: undefined, userId: undefined });
const OFFER = { name: "Who’s going" };
const LISTED = "You’re on the list.";
const offer = () => screen.findByRole("region", OFFER, SLOW);
const showMe = () => screen.getByRole("button", { name: "Show me as going" });
/** Once everything asked has been answered, there's no offer, nor room kept for one. */
async function nothingOffered() {
  await waitFor(() => expect(document.querySelector("[data-booked-going]")).toBeNull(), SLOW);
  await act(async () => {});
  expect(document.querySelector("[data-booked-going]")).toBeNull();
}

describe("with a profile", () => {
  it("one tap adds them, says so once, moves focus to it, and Undo takes it back", async () => {
    await openPage();
    const box = await offer();
    expect(box).toHaveTextContent("Signed-in members will see Mia T. on the event page. Others going can ask to message you. Remove it any time.");
    expect(showMe()).toHaveAccessibleDescription(/^Signed-in members will see Mia T\. on the event page/);
    expect(api.setGoing).not.toHaveBeenCalled();
    fireEvent.click(showMe());
    // A second tap while it's going does nothing.
    fireEvent.click(screen.getByRole("button", { name: "Adding you…" }));
    const confirmed = await within(box).findByText(LISTED);
    await waitFor(() => expect(confirmed).toHaveFocus());
    expect(api.setGoing).toHaveBeenCalledTimes(1);
    expect(api.setGoing).toHaveBeenCalledWith("evt-1", expect.any(Function));
    expect(box).toHaveTextContent("Signed-in members see you as Mia T.");
    expect(within(box).getByRole("status")).toHaveTextContent("You're now shown as going as Mia T.");
    fireEvent.click(within(box).getByRole("button", { name: "Undo" }));
    // Not the button that's back: Enter held on Undo would press it.
    await waitFor(() => expect(within(box).getByRole("heading", OFFER)).toHaveFocus());
    expect(api.unsetGoing).toHaveBeenCalledTimes(1);
    expect(within(box).getByRole("status")).toHaveTextContent("You're no longer shown as going.");
  });

  it("What people see opens the full wording", async () => {
    await openPage();
    await offer();
    const more = screen.getByRole("button", { name: "What people see" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/We never show your email or ticket details/)).toHaveTextContent("remove yourself from this event at any time on the event’s page");
    expect(screen.getByRole("link", { name: "How we handle your information" })).toHaveAttribute("href", "/privacy#whos-going");
  });

  it("a failure is said and can be tried again", async () => {
    api.setGoing.mockRejectedValueOnce(new ApiError(500, "boom"));
    await openPage();
    const box = await offer();
    fireEvent.click(showMe());
    expect(await within(box).findByRole("alert")).toHaveTextContent("Couldn't update that. Try again.");
    fireEvent.click(showMe());
    await within(box).findByText(LISTED);
    expect(within(box).queryByRole("alert")).toBeNull();
    api.unsetGoing.mockRejectedValueOnce(new ApiError(500, "boom"));
    fireEvent.click(within(box).getByRole("button", { name: "Undo" }));
    expect(await within(box).findByRole("alert")).toBeInTheDocument();
    expect(within(box).getByText(LISTED)).toBeInTheDocument();
  });

  it("an expired session: signing in comes back to this order, whose id isn't in the link", async () => {
    api.setGoing.mockRejectedValueOnce(new SessionExpiredError());
    await openPage();
    await offer();
    fireEvent.click(showMe());
    const link = await screen.findByRole("link", { name: "Sign in" });
    expect(link).toHaveAttribute("href", "/login?next=%2Fcheckout%2Fsuccess%3Fgoing%3D1");
    fireEvent.click(link);
    expect(sessionStorage.getItem("sheltuh:return-order")).toBe(ORD);
  });

  it("a profile deleted in another tab: back to the name and 18+", async () => {
    api.setGoing.mockRejectedValueOnce(new ApiError(409, "Create a profile before you show that you're going."));
    await openPage();
    await offer();
    fireEvent.click(showMe());
    expect(await screen.findByLabelText("Display name")).toBeInTheDocument();
    // Focus moves in an effect after the form shows.
    await waitFor(() => expect(screen.getByRole("heading", OFFER)).toHaveFocus());
    expect(screen.getByRole("alert")).toHaveTextContent("Create a profile before you show that you're going.");
  });
});

describe("without a profile", () => {
  it("starts from the order's name; 18+ is never ticked and is asked for; then profile and opt-in together", async () => {
    noProfile();
    await openPage();
    await offer();
    const name = screen.getByLabelText("Display name");
    const adult = screen.getByRole("checkbox", { name: "I’m 18 or older" });
    expect(name).toHaveValue("Alex Doe");
    expect(adult).not.toBeChecked();
    // Opening the page doesn't take focus to the form.
    expect(name).not.toHaveFocus();
    // The whole wording is there before the button, not behind another.
    expect(showMe()).toHaveAccessibleDescription(/^People signed in to Sheltüh will see your display name and initials.*You can remove yourself from this event at any time on the event’s page/);
    expect(screen.getByRole("link", { name: "How we handle your information" })).toHaveAttribute("href", "/privacy#whos-going");
    expect(screen.queryByRole("button", { name: "What people see" })).toBeNull();
    fireEvent.click(showMe());
    expect(adult).toHaveFocus();
    expect(adult).toHaveAccessibleDescription("Confirm you're 18 or older to be shown.");
    expect(profiles.saveMyProfile).not.toHaveBeenCalled();
    fireEvent.change(name, { target: { value: "Lex" } });
    fireEvent.click(adult);
    fireEvent.click(showMe());
    await screen.findByText(LISTED);
    expect(profiles.saveMyProfile).toHaveBeenCalledWith({ displayName: "Lex", adultConfirmed: true }, expect.any(Function));
    expect(api.setGoing).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Signed-in members see you as Lex.")).toBeInTheDocument();
  });

  it("shows the API's own reason for refusing a name", async () => {
    noProfile();
    profiles.saveMyProfile.mockRejectedValueOnce(new ApiError(400, "Check the form.", { displayName: "Choose another name." }));
    await openPage();
    await offer();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(showMe());
    await waitFor(() => expect(screen.getByLabelText("Display name")).toHaveAccessibleDescription(/Choose another name\./));
    expect(api.setGoing).not.toHaveBeenCalled();
  });

  it("profile made but the opt-in failed: one tap is all that's left", async () => {
    noProfile();
    api.setGoing.mockRejectedValueOnce(new ApiError(500, "boom"));
    await openPage();
    await offer();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(showMe());
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't update that. Try again.");
    expect(screen.queryByLabelText("Display name")).toBeNull();
    expect(showMe()).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", OFFER)).toHaveFocus());
  });

  it("leaves the name empty when the order's is too long for one", async () => {
    noProfile();
    getOrderBySession.mockResolvedValue({ ...ORDER, buyerName: "A".repeat(41) });
    await openPage();
    await offer();
    expect(screen.getByLabelText("Display name")).toHaveValue("");
  });
});

describe("signed out", () => {
  it("signs in and back; nothing of the member's is asked for", async () => {
    await openPage({ auth: signedOut() });
    const box = await offer();
    expect(box).toHaveTextContent("Signed-in members can see who’s going.");
    // Any account will do: no ticket is needed.
    expect(box).not.toHaveTextContent("Use an account with");
    const link = within(box).getByRole("link", { name: "Sign in to show you’re going" });
    expect(link).toHaveAttribute("href", "/login?next=%2Fcheckout%2Fsuccess%3Fgoing%3D1");
    fireEvent.click(link);
    expect(sessionStorage.getItem("sheltuh:return-order")).toBe(ORD);
    expect(api.getMyGoingStatus).not.toHaveBeenCalled();
    expect(profiles.getMyProfile).not.toHaveBeenCalled();
  });

  it("back from signing in (?going=1): the same order, its id from this tab, and the offer in focus; nobody is added", async () => {
    await backFromSignIn();
    expect(router.replace).toHaveBeenCalledWith(`/checkout/success?session_id=${ORD}`);
    await waitFor(async () => expect(await offer()).toHaveFocus(), SLOW);
    expect(api.setGoing).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("sheltuh:return-order")).toBeNull();
  });
});

/** The way back from signing in for this, as `email`: ?going=1 with the order's id kept in the tab. */
async function backFromSignIn(email = "alex@example.com") {
  delete params.session_id;
  params.going = "1";
  sessionStorage.setItem("sheltuh:return-order", ORD);
  router.replace.mockImplementation((to: string) => {
    for (const key of Object.keys(params)) delete params[key];
    Object.assign(params, Object.fromEntries(new URL(to, "https://x.test").searchParams));
  });
  const auth = fakeAuthValue({ userId: "u1", email });
  const page = () => (
    <FakeAuthProvider value={auth}>
      <CheckoutConfirmation />
    </FakeAuthProvider>
  );
  const view = render(page());
  await act(async () => {});
  view.rerender(page());
  await screen.findByRole("img", { name: /^QR code for ticket/ }, SLOW);
  return auth;
}

describe("back from signing in, in a tab that didn't keep the order (the link opened in a new one)", () => {
  const arrive = () => {
    delete params.session_id;
    render(
      <FakeAuthProvider value={fakeAuthValue({ userId: "u1", email: "alex@example.com" })}>
        <CheckoutConfirmation />
      </FakeAuthProvider>,
    );
  };

  it("says where to open the ticket", async () => {
    params.going = "1";
    arrive();
    const heading = await screen.findByRole("heading", { name: "Open your ticket to show you’re going" }, SLOW);
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByText("You’ll find it in your ticket email or in My tickets.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My tickets" })).toHaveAttribute("href", MY_TICKETS_HREF);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a page with no order at all still says so", async () => {
    arrive();
    expect(await screen.findByRole("alert")).toHaveTextContent("No order reference was given.");
  });
});

it("signed out while a ticket is needed: says which account", async () => {
  api.getGoingSummary.mockResolvedValue({ count: 0, closed: false, countHidden: true, needsTicket: true });
  await openPage({ auth: signedOut() });
  expect(await offer()).toHaveTextContent("Signed-in members can see who’s going. Use an account with a***@example.com.");
});

describe("signed in for this with another account, while a ticket is needed", () => {
  const WRONG = { name: "You’re signed in with another email" };
  beforeEach(() => {
    api.getGoingSummary.mockResolvedValue({ count: 0, closed: false, countHidden: true, needsTicket: true });
    api.getMyGoingStatus.mockResolvedValue(me({ eligible: false, needs: "ticket" }));
  });

  it("says which email it needs, in focus, and switches account back to here", async () => {
    const auth = await backFromSignIn("sam@work.example");
    const box = await screen.findByRole("region", WRONG, SLOW);
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toHaveAccessibleDescription("Who’s going needs the account with a***@example.com, where your ticket was sent.");
    // Not whose account it is, nor who's going.
    expect(box).not.toHaveTextContent("sam@work.example");
    fireEvent.click(within(box).getByRole("button", { name: "Switch account" }));
    expect(auth.signOut).toHaveBeenCalledWith("local");
    expect(router.push).toHaveBeenCalledWith("/login?next=%2Fcheckout%2Fsuccess%3Fgoing%3D1");
    expect(sessionStorage.getItem("sheltuh:return-order")).toBe(ORD);
    expect(api.setGoing).not.toHaveBeenCalled();
  });

  it("an email that masks the same, when the API says the account isn't the buyer's", async () => {
    getOrderBySession.mockResolvedValue({ ...ORDER, transfers: { canSend: false, reason: "sign_in" } });
    await backFromSignIn("anna@example.com");
    await waitFor(() => expect(screen.getByRole("region", WRONG)).toHaveFocus(), SLOW);
  });

  it("no address on the page: none is named", async () => {
    getOrderBySession.mockResolvedValue({ ...ORDER, maskedEmail: undefined, transfers: { canSend: false, reason: "sign_in" } });
    await backFromSignIn("sam@work.example");
    expect(await screen.findByRole("region", WRONG, SLOW)).toHaveAccessibleDescription("Who’s going needs the account with the email your ticket was sent to.");
  });

  it("another account that's eligible (a ticket of its own, or none needed) is offered it as usual", async () => {
    api.getMyGoingStatus.mockResolvedValue(me());
    await backFromSignIn("sam@work.example");
    await waitFor(() => expect(screen.getByRole("region", OFFER)).toHaveFocus(), SLOW);
  });

  it.each<[string, () => void, string]>([
    ["the buying account itself, not eligible for another reason", () => {}, "alex@example.com"],
    ["an email that isn't verified", () => api.getMyGoingStatus.mockResolvedValue(me({ eligible: false, needs: "verified-email" })), "sam@work.example"],
    ["a suspended member", () => profiles.getMyProfile.mockResolvedValue(profile("Sam", { suspended: true })), "sam@work.example"],
    ["Who's Going closed", () => api.getGoingSummary.mockResolvedValue({ count: 0, closed: true, countHidden: false }), "sam@work.example"],
    ["a failed lookup", () => api.getMyGoingStatus.mockRejectedValue(new ApiError(500, "boom")), "sam@work.example"],
  ])("still nothing for %s", async (_, arrange, email) => {
    arrange();
    await backFromSignIn(email);
    await nothingOffered();
  });

  it("nor on an ordinary visit with another account", async () => {
    await openPage({ auth: fakeAuthValue({ userId: "u2", email: "sam@work.example" }) });
    await nothingOffered();
  });
});

describe("already on the list", () => {
  beforeEach(() => api.getMyGoingStatus.mockResolvedValue(me({ going: true })));

  it("just after buying: says so, with Undo", async () => {
    await openPage({ bought: true });
    const box = await screen.findByRole("region", { name: LISTED }, SLOW);
    expect(within(box).getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("on any other visit to the ticket: nothing to offer", async () => {
    await openPage();
    await nothingOffered();
  });
});

describe("the answer comes back late", () => {
  /** A join still on its way: `answer()` lets it through. */
  async function slowJoin() {
    let answer: (status: MyGoingStatus) => void = () => {};
    api.setGoing.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await openPage();
    await offer();
    fireEvent.click(showMe());
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    return (status = me({ going: true })) => act(async () => answer(status));
  }

  it("focus that has gone elsewhere on the page stays there", async () => {
    const answer = await slowJoin();
    const elsewhere = screen.getByRole("button", { name: "Manage order" });
    elsewhere.focus();
    await answer();
    expect(screen.getByText(LISTED)).toBeInTheDocument();
    expect(elsewhere).toHaveFocus();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it("scrolled away (to the QR code) since: the heading takes focus without the page moving", async () => {
    const answer = await slowJoin();
    vi.stubGlobal("scrollY", 300);
    fireEvent.scroll(window);
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    await answer();
    expect(screen.getByText(LISTED)).toHaveFocus();
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    focus.mockRestore();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it("still there: what replaced the button is kept in view", async () => {
    const answer = await slowJoin();
    // A scroll event for where the page already was.
    fireEvent.scroll(window);
    await answer();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("the server says they're not going after all: that isn't called being on the list", async () => {
    const answer = await slowJoin();
    await answer(me({ eligible: false }));
    expect(screen.queryByText(LISTED)).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't update that. Try again.");
    expect(showMe()).toBeInTheDocument();
  });

  it("nor with a profile just made", async () => {
    noProfile();
    api.setGoing.mockResolvedValue(me({ eligible: false }));
    await openPage();
    await offer();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(showMe());
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't update that. Try again.");
    expect(screen.queryByText(LISTED)).toBeNull();
  });
});

describe("signed in as someone else in another tab", () => {
  it("nobody is added as them", async () => {
    const session = switchableSession({ userId: "u1", email: "alex@example.com" });
    const sent = vi.fn();
    api.setGoing.mockImplementation(async (...args: unknown[]) => {
      sent(await callsTokenFirst(me({ going: true }))(...args));
      return me({ going: true });
    });
    await openPage({ auth: fakeAuthValue({ userId: "u1", email: "alex@example.com", ...session.auth }) });
    await offer();
    session.become({ userId: "u2", email: "sam@work.example" });
    fireEvent.click(showMe());
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session has expired. Sign in again to continue.");
    expect(sent).not.toHaveBeenCalled();
    expect(screen.queryByText(LISTED)).toBeNull();
  });
});

describe("the page changing round it", () => {
  /** A phone that can be turned: `turn(true)` is 768 wide or more. */
  function turnable() {
    let wide = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() {
        return wide && query === "(min-width: 48rem)";
      },
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }));
    return (to: boolean) =>
      act(() => {
        wide = to;
        listeners.forEach((listener) => listener());
      });
  }

  it("turning the phone keeps a half-filled form, and puts it where that width has it", async () => {
    noProfile();
    const turn = turnable();
    await openPage();
    const box = await offer();
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Lex" } });
    fireEvent.click(screen.getByRole("checkbox"));
    const title = () => screen.getByRole("heading", { level: 1, name: "Neon Static" });
    for (const wide of [true, false]) {
      turn(wide);
      // The same box, not another like it.
      expect(await offer()).toBe(box);
      expect(screen.getByLabelText("Display name")).toHaveValue("Lex");
      expect(screen.getByRole("checkbox")).toBeChecked();
      expect(box[wide ? "previousElementSibling" : "nextElementSibling"]).toContainElement(title());
    }
  });

  it("and a join on its way, then Undo", async () => {
    const turn = turnable();
    let answer: (status: MyGoingStatus) => void = () => {};
    api.setGoing.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await openPage();
    await offer();
    fireEvent.click(showMe());
    turn(true);
    expect(screen.getByRole("button", { name: "Adding you…" })).toHaveAttribute("aria-disabled", "true");
    await act(async () => answer(me({ going: true })));
    turn(false);
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("paging to a sent ticket and back keeps Undo", async () => {
    getOrderBySession.mockResolvedValue({
      ...ORDER,
      tickets: [{ ...ORDER.tickets[0], ticketNumber: 1 }],
      transferredTickets: [{ ticketNumber: 2, ticketTypeName: "General admission", holderName: "Sam", acceptedAt: new Date().toISOString() }],
    });
    await openPage();
    await offer();
    fireEvent.click(showMe());
    await screen.findByText(LISTED);
    fireEvent.click(screen.getByRole("button", { name: /next ticket/i }));
    expect(document.querySelector("[data-booked-going]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /previous ticket/i }));
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });
});

describe("room kept while it loads", () => {
  beforeEach(() => api.getMyGoingStatus.mockReturnValue(new Promise(() => {})));
  const room = () => document.querySelector('[data-booked-going="loading"]');

  it("just after buying", async () => {
    await openPage({ bought: true });
    expect(room()).not.toBeNull();
  });
  it("back from signing in for it", async () => {
    await backFromSignIn();
    expect(room()).not.toBeNull();
  });
  it("not on any other visit, where it may come to nothing", async () => {
    await openPage();
    await waitFor(() => expect(api.getMyGoingStatus).toHaveBeenCalled(), SLOW);
    expect(document.querySelector("[data-booked-going]")).toBeNull();
  });
});

describe("who's going so far", () => {
  const people = ["Kai", "Ana", "Jo"].map((displayName, i) => ({ attendeeId: `a${i}`, displayName, isYou: false }));

  it("the count from three, and faces for a member who may see names; both move with them", async () => {
    api.getGoingSummary.mockResolvedValue({ count: 42, closed: false, countHidden: false });
    api.listGoingAttendees.mockResolvedValue({ items: people });
    await openPage();
    const box = await offer();
    expect(within(box).getByText("42 going")).toBeInTheDocument();
    expect(box.querySelectorAll("[data-going-face]")).toHaveLength(3);
    fireEvent.click(showMe());
    expect(await within(box).findByText("43 going")).toBeInTheDocument();
    fireEvent.click(within(box).getByRole("button", { name: "Undo" }));
    expect(await within(box).findByText("42 going")).toBeInTheDocument();
  });

  it("no number while the API withholds it, before or after", async () => {
    await openPage();
    const box = await offer();
    expect(box).not.toHaveTextContent(/\d+ going/);
    fireEvent.click(showMe());
    await within(box).findByText(LISTED);
    expect(box).not.toHaveTextContent(/\d+ going/);
  });

  it("names refused (no profile) or rate-limited: the offer without faces", async () => {
    api.listGoingAttendees.mockRejectedValue(new ApiError(429, "Too many requests."));
    await openPage();
    expect((await offer()).querySelector("[data-going-faces]")).toBeNull();
    expect(showMe()).toBeInTheDocument();
  });
});

describe("where it is", () => {
  it("never in the share prompt; straight after the ticket on a phone, and closing the prompt adds nobody", async () => {
    const dialog = await openPage({ bought: true, prompt: true });
    await screen.findByText("Who’s going", undefined, SLOW);
    expect(dialog.querySelector("[data-booked-going]")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "View your ticket" }));
    const box = await offer();
    expect(document.querySelectorAll("[data-booked-going]")).toHaveLength(1);
    expect(screen.getByRole("region", { name: "Your tickets" }).nextElementSibling?.firstElementChild).toBe(box);
    expect(api.setGoing).not.toHaveBeenCalled();
    expect(api.getMyGoingStatus).toHaveBeenCalledTimes(1);
  });

  it("from 768 beside the ticket, under the event's name", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 48rem)", addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    await openPage();
    const box = await offer();
    expect(box.previousElementSibling).toContainElement(screen.getByRole("heading", { level: 1, name: "Neon Static" }));
  });
});

describe("nothing offered, and the ticket and share as ever", () => {
  const cases: [string, () => void][] = [
    ["an external event", () => getPublicEventBySlug.mockResolvedValue({ ...EVENT, ticketingMode: "external" })],
    ["Who's Going off or closed", () => api.getGoingSummary.mockResolvedValue({ count: 0, closed: true, countHidden: false })],
    ["another email, while a ticket is needed", () => api.getMyGoingStatus.mockResolvedValue(me({ eligible: false, needs: "ticket" }))],
    ["an email that isn't verified", () => api.getMyGoingStatus.mockResolvedValue(me({ eligible: false, needs: "verified-email" }))],
    ["a suspended member, even one who had added themselves", () => {
      api.getMyGoingStatus.mockResolvedValue(me({ going: true, eligible: false }));
      profiles.getMyProfile.mockResolvedValue(profile("Mia", { suspended: true }));
    }],
    ["a failed count", () => api.getGoingSummary.mockRejectedValue(new Error("offline"))],
    ["a failed status", () => api.getMyGoingStatus.mockRejectedValue(new ApiError(500, "boom"))],
    ["a failed profile", () => profiles.getMyProfile.mockRejectedValue(new ApiError(500, "boom"))],
    ["an event page that can't be loaded", () => getPublicEventBySlug.mockRejectedValue(new Error("offline"))],
  ];
  it.each(cases)("%s", async (_, arrange) => {
    arrange();
    const dialog = await openPage({ bought: true, prompt: true });
    await nothingOffered();
    expect(within(dialog).getByRole("button", { name: "Copy event link" })).toBeEnabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "View your ticket" }));
    await nothingOffered();
  });

  it.each([
    ["an event that has ended", { eventStartsAt: "2026-01-10T09:00:00.000Z", eventEndsAt: "2026-01-10T12:00:00.000Z" }],
    ["an event no longer listed", { eventListed: false, eventStartsAt: undefined, eventEndsAt: undefined }],
  ])("%s: not even asked", async (_, fields) => {
    getOrderBySession.mockResolvedValue({ ...ORDER, ...fields });
    await openPage();
    await nothingOffered();
    expect(api.getGoingSummary).not.toHaveBeenCalled();
  });

  it("while the answer is on its way, the share and the ticket don't wait", async () => {
    api.getMyGoingStatus.mockReturnValue(new Promise(() => {}));
    const dialog = await openPage({ bought: true, prompt: true });
    expect(within(dialog).getByRole("button", { name: "Share to story" })).toBeEnabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "View your ticket" }));
    expect(screen.getByRole("img", { name: /^QR code for ticket/ })).toBeInTheDocument();
    expect(screen.queryByRole("region", OFFER)).toBeNull();
  });
});
