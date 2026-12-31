import { expect, it, vi } from "vitest";

// docs/architecture.md, "Events: state and time zone": the suburb table (about 290 kB) loads only with the routes
// listed there. The public photo route isn't one, so it mustn't load the admin's handlers, which import it.
const loaded = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/location", async (importOriginal) => {
  loaded.push("location");
  return importOriginal();
});
vi.mock("@/lib/server/handlers/admin-authoring", async (importOriginal) => {
  loaded.push("admin-authoring");
  return importOriginal();
});

it("the public photo route loads neither the admin code nor the suburb table; the admin's route does", async () => {
  await import("@/app/api/events/[eventId]/photos/[photoId]/route");
  expect(loaded).toEqual([]);
  await import("@/app/api/admin/events/[eventId]/photos/route");
  expect(loaded.sort()).toEqual(["admin-authoring", "location"]);
});
