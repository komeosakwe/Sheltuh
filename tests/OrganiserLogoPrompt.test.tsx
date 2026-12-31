// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrganiserProfileView from "@/components/organisers/OrganiserProfileView";
import type { OrganiserRecord, PublicOrganiserProfile } from "@/lib/api/types";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

const ORG = "org-1";

let apiConfigured = true;
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  get isApiConfigured() {
    return apiConfigured;
  },
}));
vi.mock("@/lib/api/follows", () => ({
  getFollowStatus: vi.fn().mockResolvedValue({ following: false, notifyNewEvents: false }),
  followOrganiser: vi.fn(),
  unfollowOrganiser: vi.fn(),
}));
let mine: Pick<OrganiserRecord, "organiserId" | "status" | "logoUrl"> | null = null;
vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ loading: false, organiser: mine, error: null, refetch: vi.fn() }),
}));

beforeEach(() => {
  apiConfigured = true;
  mine = { organiserId: ORG, status: "approved" };
});
afterEach(cleanup);

function profile(overrides: Partial<PublicOrganiserProfile> = {}): PublicOrganiserProfile {
  return {
    organiserId: ORG,
    displayName: "Northside Noise",
    description: "Loud nights.",
    categories: [],
    socialLinks: {},
    memberSince: "2026-03",
    upcomingEvents: [],
    recentEvents: [],
    ...overrides,
  };
}

function view(p: PublicOrganiserProfile, auth: AuthContextValue = fakeAuthValue()) {
  return render(
    <FakeAuthProvider value={auth}>
      <OrganiserProfileView profile={p} upcoming={[]} past={[]} />
    </FakeAuthProvider>,
  );
}

describe("organiser profile: Add logo for its own organiser", () => {
  it("links to the Profile page's logo field when the viewer is this organiser and there's no logo", () => {
    view(profile());
    expect(screen.getByRole("link", { name: "Add logo" })).toHaveAttribute("href", "/dashboard/profile#logo");
  });

  it("is hidden once they have a logo", () => {
    mine = { organiserId: ORG, status: "approved", logoUrl: "/api/organisers/org-1/logo?v=1" };
    view(profile({ logoUrl: "/api/organisers/org-1/logo?v=1" }));
    expect(screen.queryByRole("link", { name: "Add logo" })).toBeNull();
  });

  it("is hidden for anyone else, signed out, and in the demo", () => {
    mine = { organiserId: "someone-else", status: "approved" };
    view(profile());
    expect(screen.queryByRole("link", { name: "Add logo" })).toBeNull();
    cleanup();
    mine = { organiserId: ORG, status: "approved" };
    view(profile(), fakeAuthValue({ status: "signed-out" }));
    expect(screen.queryByRole("link", { name: "Add logo" })).toBeNull();
    cleanup();
    apiConfigured = false;
    view(profile());
    expect(screen.queryByRole("link", { name: "Add logo" })).toBeNull();
  });
});

describe("organiser profile: where Add logo sits", () => {
  const slot = (container: HTMLElement) => container.querySelector("[data-organiser-logo-slot]");

  it.each([
    ["with a cover", { coverUrl: "/api/organisers/org-1/cover?v=1" }],
    ["without one", {}],
  ])("%s: in the picture's place over the cover's edge, its size, filled so the cover doesn't show through", (_, overrides) => {
    const { container } = view(profile(overrides));
    const link = screen.getByRole("link", { name: "Add logo" });
    expect(link).toHaveClass("bg-background", "size-20", "md:size-32", "xl:size-40");
    expect(slot(container)).toContainElement(link);
    expect(slot(container)).toHaveClass("-mt-7", "ring-2", "ring-background");
  });

  it("anyone else sees the organiser's initials there, the same size", () => {
    mine = { organiserId: "someone-else", status: "approved" };
    const { container } = view(profile());
    expect(screen.queryByRole("link", { name: "Add logo" })).toBeNull();
    expect(slot(container)).toHaveTextContent("NN");
    expect(screen.getByText("NN")).toHaveClass("size-20", "md:size-32", "xl:size-40");
  });

  it("the links column starts level with the strap (the same padding), whatever the picture's place holds", () => {
    const { container } = view(profile({ websiteUrl: "https://northside.example" }));
    expect(screen.getByRole("region", { name: "Links" }).parentElement).toHaveClass("lg:pt-3", "lg:mt-0", "lg:col-start-9");
    expect(container.querySelector("[data-organiser-identity]")).toHaveClass("md:pt-3");
  });
});

describe("organiser profile: Follow and Share", () => {
  it("holds Follow's place while the session loads, and lets Share wrap under it at large text", () => {
    const { container } = view(profile(), fakeAuthValue({ status: "loading" }));
    const size = ["min-h-11", "min-w-0", "grow", "basis-40", "px-4"];
    const placeholder = container.querySelector("[data-follow-placeholder]");
    expect(placeholder).toHaveClass(...size);
    expect(placeholder?.parentElement).toHaveClass("flex-wrap", "sm:max-w-md");
    cleanup();
    view(profile(), fakeAuthValue({ status: "signed-out" }));
    expect(screen.getByRole("link", { name: "Sign in to follow" })).toHaveClass(...size);
  });
});

describe("organiser profile: event count", () => {
  it("is shown from one event", () => {
    view(profile({ eventCount: 3 }));
    expect(screen.getByText("3 events")).toBeInTheDocument();
  });

  it("is hidden at 0 (and when not sent)", () => {
    view(profile({ eventCount: 0 }));
    expect(screen.queryByText(/\d events?$/)).toBeNull();
    cleanup();
    view(profile());
    expect(screen.queryByText(/\d events?$/)).toBeNull();
  });
});
