// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrganiserCoverField from "@/components/dashboard/OrganiserCoverField";
import { ApiError } from "@/lib/api/client";
import type { LibraryCover } from "@/lib/api/cover-library";
import type { OrganiserRecord } from "@/lib/api/types";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

const uploadOrganiserCover = vi.fn();
const deleteOrganiserCover = vi.fn();
vi.mock("@/lib/api/organisers", () => ({
  uploadOrganiserCover: (...args: unknown[]) => uploadOrganiserCover(...args),
  deleteOrganiserCover: (...args: unknown[]) => deleteOrganiserCover(...args),
}));
const getMyCoverChoices = vi.fn();
const pickLibraryCover = vi.fn();
vi.mock("@/lib/api/cover-library", () => ({
  getMyCoverChoices: (...args: unknown[]) => getMyCoverChoices(...args),
  pickLibraryCover: (...args: unknown[]) => pickLibraryCover(...args),
}));
const prepareCoverImage = vi.fn();
vi.mock("@/lib/image", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/image")>()),
  prepareCoverImage: (...args: unknown[]) => prepareCoverImage(...args),
}));

const RECORD: OrganiserRecord = {
  ownerUserId: "user-1",
  organiserId: "org-1",
  displayName: "Northside Noise",
  contactEmail: "org@example.com",
  description: "Loud nights in small rooms.",
  categories: ["live-music"],
  status: "approved",
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
};
const banner = (id: string, name: string): LibraryCover => ({
  id,
  name,
  altText: `${name}, described`,
  imageUrl: `/api/cover-library/${id}/image?v=1`,
  smallUrl: `/api/cover-library/${id}/image?size=small&v=1`,
});
const ORANGE = banner("b-1", "Orange haze");
const NIGHT = banner("b-2", "Night crowd");
const withCover = (id: string): OrganiserRecord => ({
  ...RECORD,
  coverUrl: `/api/organisers/org-1/cover?v=${id}`,
  coverSmallUrl: `/api/organisers/org-1/cover?size=small&v=${id}`,
});

beforeEach(() => {
  for (const fn of [uploadOrganiserCover, deleteOrganiserCover, getMyCoverChoices, pickLibraryCover, prepareCoverImage]) {
    fn.mockReset();
  }
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:1"), revokeObjectURL: vi.fn() });
});
afterEach(cleanup);

function renderField(record: OrganiserRecord = RECORD) {
  return render(
    <FakeAuthProvider value={fakeAuthValue({ status: "signed-in", userId: "user-1", email: "org@example.com" })}>
      <OrganiserCoverField organiser={record} />
    </FakeAuthProvider>,
  );
}

describe("the banner picker in the host's cover field", () => {
  it("isn't shown when the library is empty, or can't be read", async () => {
    getMyCoverChoices.mockResolvedValue({ items: [], chosenId: null });
    const { container } = renderField();
    await waitFor(() => expect(getMyCoverChoices).toHaveBeenCalled());
    expect(container.querySelector("[data-cover-library]")).toBeNull();
    cleanup();

    getMyCoverChoices.mockRejectedValue(new ApiError(503, "Banners aren’t set up yet."));
    const again = renderField();
    await waitFor(() => expect(getMyCoverChoices).toHaveBeenCalledTimes(2));
    expect(again.container.querySelector("[data-cover-library]")).toBeNull();
  });

  it("lists the banners with their alt text and names, and says which one is theirs", async () => {
    getMyCoverChoices.mockResolvedValue({ items: [ORANGE, NIGHT], chosenId: "b-2" });
    renderField(withCover("2"));
    const section = await screen.findByRole("region", { name: "Or choose one of our banners" });
    expect(section).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Orange haze, described" })).toHaveAttribute("src", ORANGE.smallUrl);
    expect(screen.getByRole("button", { name: "Use this banner" })).toHaveAccessibleDescription("Orange haze");
    expect(screen.getByText("Your banner now")).toBeInTheDocument();
    // One button: the chosen one has none.
    expect(screen.getAllByRole("button", { name: "Use this banner" })).toHaveLength(1);
  });

  it("picking one saves it at once, shows it as their cover and marks it chosen", async () => {
    getMyCoverChoices.mockResolvedValue({ items: [ORANGE, NIGHT], chosenId: null });
    pickLibraryCover.mockResolvedValue(withCover("9"));
    renderField();
    const [first] = await screen.findAllByRole("button", { name: "Use this banner" });
    fireEvent.click(first);
    await waitFor(() => expect(pickLibraryCover).toHaveBeenCalledWith("b-1", expect.any(Function)));
    expect(await screen.findByText("Your banner now")).toHaveFocus();
    expect(screen.getByRole("img", { name: "Your cover photo" })).toHaveAttribute(
      "src",
      "/api/organisers/org-1/cover?size=small&v=9",
    );
    expect(screen.getAllByRole("status").map((s) => s.textContent).join(" ")).toContain("“Orange haze” is your banner now.");
  });

  it("a banner taken out of the library meanwhile is dropped from the list, with the API's words", async () => {
    getMyCoverChoices.mockResolvedValue({ items: [ORANGE, NIGHT], chosenId: null });
    pickLibraryCover.mockRejectedValue(new ApiError(404, "That banner isn’t available any more."));
    renderField();
    const [first] = await screen.findAllByRole("button", { name: "Use this banner" });
    fireEvent.click(first);
    expect(await screen.findByRole("alert")).toHaveTextContent("That banner isn’t available any more.");
    expect(screen.queryByRole("img", { name: "Orange haze, described" })).toBeNull();
    expect(screen.getByRole("img", { name: "Night crowd, described" })).toBeInTheDocument();
  });

  it("their own upload afterwards means no banner is marked chosen", async () => {
    getMyCoverChoices.mockResolvedValue({ items: [ORANGE], chosenId: "b-1" });
    prepareCoverImage.mockResolvedValue({ image: new Blob(["x"]), width: 2800 });
    uploadOrganiserCover.mockResolvedValue(withCover("10"));
    renderField(withCover("1"));
    await screen.findByText("Your banner now");
    fireEvent.change(screen.getByLabelText(/Cover photo \(optional\)/), {
      target: { files: [new File(["x"], "c.jpg", { type: "image/jpeg" })] },
    });
    await waitFor(() => expect(uploadOrganiserCover).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Your banner now")).toBeNull());
    expect(screen.getByRole("button", { name: "Use this banner" })).toBeInTheDocument();
  });
});
