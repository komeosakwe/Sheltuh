// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminCoverLibrary, { usedByText } from "@/components/admin/AdminCoverLibrary";
import AdminOrganiserBanner from "@/components/admin/AdminOrganiserBanner";
import type { RecordActionLock } from "@/components/admin/OrganiserItem";
import type { AdminLibrary, AdminLibraryCover } from "@/lib/api/cover-library";
import type { AdminOrganiserRecord } from "@/lib/api/types";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

const api = {
  adminGetCoverLibrary: vi.fn(),
  adminAddLibraryCover: vi.fn(),
  adminUpdateLibraryCover: vi.fn(),
  adminMoveLibraryCover: vi.fn(),
  adminDeleteLibraryCover: vi.fn(),
  adminGetOrganiserCoverChoices: vi.fn(),
  adminSetOrganiserLibraryCover: vi.fn(),
  adminUploadOrganiserCover: vi.fn(),
};
vi.mock("@/lib/api/cover-library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/cover-library")>()),
  adminGetCoverLibrary: (...a: unknown[]) => api.adminGetCoverLibrary(...a),
  adminAddLibraryCover: (...a: unknown[]) => api.adminAddLibraryCover(...a),
  adminUpdateLibraryCover: (...a: unknown[]) => api.adminUpdateLibraryCover(...a),
  adminMoveLibraryCover: (...a: unknown[]) => api.adminMoveLibraryCover(...a),
  adminDeleteLibraryCover: (...a: unknown[]) => api.adminDeleteLibraryCover(...a),
  adminGetOrganiserCoverChoices: (...a: unknown[]) => api.adminGetOrganiserCoverChoices(...a),
  adminSetOrganiserLibraryCover: (...a: unknown[]) => api.adminSetOrganiserLibraryCover(...a),
  adminUploadOrganiserCover: (...a: unknown[]) => api.adminUploadOrganiserCover(...a),
}));
vi.mock("@/lib/api/organisers", () => ({
  fetchLibraryCover: () => Promise.resolve(new Blob(["x"], { type: "image/webp" })),
}));
const prepareCoverImage = vi.fn();
vi.mock("@/lib/image", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/image")>()),
  prepareCoverImage: (...a: unknown[]) => prepareCoverImage(...a),
}));

const item = (id: string, name: string, extra: Partial<AdminLibraryCover> = {}): AdminLibraryCover => ({
  id,
  name,
  altText: `${name}, described`,
  imageUrl: `/api/cover-library/${id}/image?v=1`,
  smallUrl: `/api/cover-library/${id}/image?size=small&v=1`,
  hidden: false,
  usedBy: 0,
  ...extra,
});
const A = item("a", "Orange haze", { usedBy: 2 });
const B = item("b", "Night crowd", { hidden: true });
const lib = (...items: AdminLibraryCover[]): AdminLibrary => ({ setUp: true, items });

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  prepareCoverImage.mockReset();
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:1"), revokeObjectURL: vi.fn() });
});
afterEach(cleanup);

function renderLibrary() {
  return render(
    <FakeAuthProvider value={fakeAuthValue({ isAdmin: true })}>
      <AdminCoverLibrary />
    </FakeAuthProvider>,
  );
}

describe("AdminCoverLibrary", () => {
  it("says the library isn't set up before the database update, with nothing to add", async () => {
    api.adminGetCoverLibrary.mockResolvedValue({ setUp: false, items: [] });
    renderLibrary();
    expect(await screen.findByText(/Banners aren’t set up yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add banner" })).toBeNull();
  });

  it("an empty library: the form and an empty state", async () => {
    api.adminGetCoverLibrary.mockResolvedValue(lib());
    renderLibrary();
    expect(await screen.findByText("No banners yet")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Add a banner" })).toBeInTheDocument();
  });

  it("requires an image, a name and alt text before sending anything, focusing the first missing", async () => {
    api.adminGetCoverLibrary.mockResolvedValue(lib());
    renderLibrary();
    fireEvent.click(await screen.findByRole("button", { name: "Add banner" }));
    expect(screen.getByText("Choose an image.")).toBeInTheDocument();
    expect(screen.getByText("Enter a name.")).toBeInTheDocument();
    expect(screen.getByText("Enter alt text.")).toBeInTheDocument();
    expect(screen.getByLabelText("Choose an image")).toHaveFocus();
    expect(screen.getByLabelText("Alt text")).toHaveAttribute("aria-invalid", "true");
    expect(api.adminAddLibraryCover).not.toHaveBeenCalled();
  });

  it("adds a banner with its name and alt text, then announces it", async () => {
    api.adminGetCoverLibrary.mockResolvedValue(lib());
    const prepared = new Blob(["cropped"]);
    prepareCoverImage.mockResolvedValue({ image: prepared, width: 2800 });
    api.adminAddLibraryCover.mockResolvedValue(lib(A));
    renderLibrary();
    fireEvent.change(await screen.findByLabelText("Choose an image"), {
      target: { files: [new File(["x"], "a.png", { type: "image/png" })] },
    });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: " Orange haze " } });
    fireEvent.change(screen.getByLabelText("Alt text"), { target: { value: "An orange haze over a crowd" } });
    fireEvent.click(screen.getByRole("button", { name: "Add banner" }));
    await waitFor(() =>
      expect(api.adminAddLibraryCover).toHaveBeenCalledWith(prepared, "Orange haze", "An orange haze over a crowd", expect.any(Function)),
    );
    expect(await screen.findByRole("heading", { name: "Orange haze" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Added “Orange haze”.");
  });

  it("lists banners with their state, and moves, hides, shows and deletes them", async () => {
    api.adminGetCoverLibrary.mockResolvedValue(lib(A, B));
    renderLibrary();
    const first = (await screen.findByRole("heading", { name: "Orange haze" })).closest("li")!;
    const second = screen.getByRole("heading", { name: "Night crowd" }).closest("li")!;
    expect(within(first).getByText("Used by 2 hosts")).toBeInTheDocument();
    expect(within(second).getByText("Hidden from hosts")).toBeInTheDocument();
    expect(await within(first).findByRole("img", { name: "Orange haze, described" })).toBeInTheDocument();
    // The ends can't move further; nothing is sent.
    const up = within(first).getByRole("button", { name: "Move up" });
    expect(up).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(up);
    expect(api.adminMoveLibraryCover).not.toHaveBeenCalled();

    api.adminMoveLibraryCover.mockResolvedValue(lib(B, A));
    fireEvent.click(within(first).getByRole("button", { name: "Move down" }));
    await waitFor(() => expect(api.adminMoveLibraryCover).toHaveBeenCalledWith("a", "down", expect.any(Function)));
    await waitFor(() => expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Night crowd", "Orange haze"]));
    await waitFor(() => expect(document.getElementById("banner-a-down")).toHaveFocus());

    api.adminUpdateLibraryCover.mockResolvedValue(lib({ ...B, hidden: false }, A));
    fireEvent.click(screen.getByRole("button", { name: "Show to hosts" }));
    await waitFor(() =>
      expect(api.adminUpdateLibraryCover).toHaveBeenCalledWith("b", { name: "Night crowd", altText: B.altText, hidden: false }, expect.any(Function)),
    );

    const orange = screen.getByRole("heading", { name: "Orange haze" }).closest("li")!;
    fireEvent.click(within(orange).getByRole("button", { name: "Delete…" }));
    expect(within(orange).getByText("Used by 2 hosts. They keep it on their page; nobody else can pick it.")).toBeInTheDocument();
    expect(within(orange).getByRole("button", { name: "Delete banner" })).toHaveFocus();
    api.adminDeleteLibraryCover.mockResolvedValue(lib({ ...B, hidden: false }));
    fireEvent.click(within(orange).getByRole("button", { name: "Delete banner" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Orange haze" })).toBeNull());
    expect(api.adminDeleteLibraryCover).toHaveBeenCalledWith("a", expect.any(Function));
  });

  it("counts hosts in words", () => {
    expect([usedByText(0), usedByText(1), usedByText(12)]).toEqual(["Not used yet", "Used by 1 host", "Used by 12 hosts"]);
  });
});

describe("AdminOrganiserBanner", () => {
  const ORG = {
    organiserId: "org-1",
    displayName: "Northside Noise",
    status: "approved",
  } as AdminOrganiserRecord;

  function lock(): RecordActionLock {
    let inFlight: RecordActionLock["inFlight"] = null;
    return {
      get inFlight() {
        return inFlight;
      },
      claim: (action) => {
        if (inFlight) return false;
        inFlight = action;
        return true;
      },
      release: () => {
        inFlight = null;
      },
    };
  }

  it("sets a library banner (hidden ones marked) and reports the new record", async () => {
    api.adminGetOrganiserCoverChoices.mockResolvedValue({ items: [A, B], chosenId: "a" });
    const updated = { ...ORG, coverUrl: "/api/organisers/org-1/cover?v=2" } as AdminOrganiserRecord;
    api.adminSetOrganiserLibraryCover.mockResolvedValue(updated);
    const onUpdated = vi.fn();
    render(<AdminOrganiserBanner item={ORG} getToken={async () => "t"} onUpdated={onUpdated} lock={lock()} />);
    fireEvent.click(screen.getByRole("button", { name: "Add banner…" }));
    expect(screen.getByText("Northside Noise’s banner")).toHaveFocus();
    expect(await screen.findByText("Their banner now")).toBeInTheDocument();
    expect(screen.getByText("Hidden from hosts")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use this banner" }));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(updated, "Northside Noise’s banner is “Night crowd” now."));
    expect(api.adminSetOrganiserLibraryCover).toHaveBeenCalledWith("org-1", "b", expect.any(Function));
  });

  it("uploads one for them", async () => {
    api.adminGetOrganiserCoverChoices.mockResolvedValue({ items: [], chosenId: null });
    prepareCoverImage.mockResolvedValue({ image: new Blob(["c"]), width: 2240 });
    api.adminUploadOrganiserCover.mockResolvedValue(ORG);
    const onUpdated = vi.fn();
    render(<AdminOrganiserBanner item={ORG} getToken={async () => "t"} onUpdated={onUpdated} lock={lock()} />);
    fireEvent.click(screen.getByRole("button", { name: "Add banner…" }));
    expect(await screen.findByText(/No banners in the library yet/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Banner for Northside Noise"), {
      target: { files: [new File(["x"], "c.jpg", { type: "image/jpeg" })] },
    });
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(ORG, "Changed Northside Noise’s banner."));
  });
});
