import { describe, expect, it } from "vitest";
import { CITIES, CITY_RADIUS_KM, cityAt, cityBySlug } from "@/lib/cities";
import { COMMUNITY_CITIES } from "@/lib/community";
import { distanceKm } from "@/lib/geo";

// lib/cities.ts: the city pages' cities and the rule for which an event is in. private.event_city is the same
// rule in the database (tests/server/event-listing-fields.test.ts checks the two agree).

describe("CITIES", () => {
  it("has the four cities with pages, in order, with the spec's lines", () => {
    expect(CITIES.map((c) => [c.slug, c.label, c.state])).toEqual([
      ["melbourne", "Melbourne", "VIC"],
      ["sydney", "Sydney", "NSW"],
      ["brisbane", "Brisbane", "QLD"],
      ["perth", "Perth", "WA"],
    ]);
    expect(Object.fromEntries(CITIES.map((c) => [c.slug, c.line]))).toEqual({
      melbourne: "From Brunswick band rooms to Fitzroy galleries and basements in the CBD.",
      sydney: "From Marrickville warehouses to Newtown stages and Chippendale galleries.",
      brisbane: "From Fortitude Valley venues to West End markets.",
      perth: "From nights in Northbridge to galleries and markets in Fremantle.",
    });
  });

  it("shares its centres with /community's scenes", () => {
    for (const city of CITIES) {
      expect(COMMUNITY_CITIES.find((c) => c.name === city.label)).toEqual({ name: city.label, state: city.state, centre: city.centre });
    }
  });

  it("cityBySlug finds only the exact lower-case slug", () => {
    expect(cityBySlug("sydney")?.label).toBe("Sydney");
    expect(cityBySlug("Sydney")).toBeUndefined();
    expect(cityBySlug("adelaide")).toBeUndefined();
    expect(cityBySlug("constructor")).toBeUndefined();
  });
});

describe("cityAt", () => {
  it("is 25 km, inclusive", () => {
    expect(CITY_RADIUS_KM).toBe(25);
  });

  it("names each city at its centre and in its suburbs", () => {
    for (const city of CITIES) expect(cityAt(city.centre.lat, city.centre.lng)?.slug).toBe(city.slug);
    expect(cityAt(-37.7663, 144.9591)?.slug).toBe("melbourne"); // Brunswick
    expect(cityAt(-33.9105, 151.1554)?.slug).toBe("sydney"); // Marrickville
    expect(cityAt(-27.4813, 153.0089)?.slug).toBe("brisbane"); // West End
    expect(cityAt(-32.0569, 115.7439)?.slug).toBe("perth"); // Fremantle, about 16 km out
  });

  it("names none past the radius, without a pin, or for a city without a page", () => {
    expect(cityAt(-38.1499, 144.3617)).toBeNull(); // Geelong
    expect(cityAt(-37.6, 145.3)).toBeNull(); // past Melbourne's radius
    expect(cityAt(-34.9285, 138.6007)).toBeNull(); // Adelaide
    expect(cityAt(null, 144.9631)).toBeNull();
    expect(cityAt(-37.8136, undefined)).toBeNull();
    expect(cityAt(Number.NaN, 144.9631)).toBeNull();
  });

  it("matches distanceKm on either side of the edge", () => {
    const melbourne = cityBySlug("melbourne")!;
    // Due north: 1 degree of latitude is about 111.2 km.
    const inside = { lat: melbourne.centre.lat + 24.9 / 111.195, lng: melbourne.centre.lng };
    const outside = { lat: melbourne.centre.lat + 25.1 / 111.195, lng: melbourne.centre.lng };
    expect(distanceKm(melbourne.centre, inside)).toBeLessThan(25);
    expect(distanceKm(melbourne.centre, outside)).toBeGreaterThan(25);
    expect(cityAt(inside.lat, inside.lng)?.slug).toBe("melbourne");
    expect(cityAt(outside.lat, outside.lng)).toBeNull();
  });
});
