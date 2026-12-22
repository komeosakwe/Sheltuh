import type { FlatSeat, SeatKind } from "~/shared";
import { seatLayers, seatSquare } from "~/fan/seats/draw";
import {
  allUnavailable,
  availableCount,
  buildSeatModel,
  fromPrice,
  readAvailability,
  seatState,
  tierPrice,
  type SeatModel,
} from "~/fan/seats/model";
import {
  dropTaken,
  FREE_CAP_MESSAGE,
  gaCap,
  holdCopy,
  keepSeatsOnNewMap,
  LIMIT_MESSAGE,
  SEAT_HOLD_MINUTES,
  seatTotals,
  stepGa,
  takenAtCheckoutMessage,
  toggleSeat,
  totalWords,
  type SelectionContext,
} from "~/fan/seats/selection";
import {
  buildSeatIndex,
  centreOn,
  clampView,
  fitView,
  mapBounds,
  MAX_K,
  minK,
  seatAt,
  seatPx,
  tapAction,
  tapRadius,
  toMap,
  zoomAbout,
} from "~/fan/seats/viewport";
import { availability, MAP_VERSION, SEAT_COUNT, seatedEvent, SEATED_ID, seatMapRecord, seatTemplate } from "./seat-fixtures";

function model(options: { free?: boolean; ga?: boolean } = {}): SeatModel {
  return buildSeatModel(SEATED_ID, seatMapRecord(), seatedEvent({}, options).ticketTypes);
}

function ctx(m: SeatModel, selectedIds: string[], extra: Partial<SelectionContext> = {}): SelectionContext {
  return { model: m, unavailable: new Set(), selectedIds, gaQuantities: {}, confirmedKinds: new Set<SeatKind>(), ...extra };
}

const seat = (m: SeatModel, id: string) => m.byId.get(id) as FlatSeat;

describe("the seat model", () => {
  it("numbers seats in map order, as the availability bitmap does", () => {
    const m = model();
    expect(m.seats).toHaveLength(SEAT_COUNT);
    expect(seat(m, "A1").position).toBe(0);
    expect(seat(m, "B1").position).toBe(6);
    expect(seat(m, "BX2").position).toBe(19);
    expect(m.rows.map((row) => row.label)).toEqual(["A", "B", "C", ""]);
    expect(m.sections.map((s) => [s.label, s.seats.length])).toEqual([
      ["Stalls", 18],
      ["Box A", 2],
    ]);
  });

  it("lists the tiers cheapest first and gives them the web's patterns (two tiers: outline, solid)", () => {
    const m = model();
    expect(m.tiers.map((t) => t.id)).toEqual(["std", "prem"]);
    expect(m.treatments.get("std")).toBe("outline");
    expect(m.treatments.get("prem")).toBe("solid");
    expect(m.gaTiers).toEqual([]);
    expect(model({ ga: true }).gaTiers.map((t) => t.id)).toEqual(["ga"]);
  });

  it("shows the server's tier prices all-inclusive (A$30 + 6% + A$0.50), never a rate", () => {
    const m = model();
    expect(tierPrice(m.tierById.get("std"))).toBe("A$32.30");
    expect(tierPrice(m.tierById.get("prem"))).toBe("A$64.10");
    expect(fromPrice(m.tiers)).toBe("A$32.30");
    expect(tierPrice(model({ free: true }).tierById.get("std"))).toBe("Free");
  });

  it("reads the availability bitmap for this map, and refuses another version or a damaged one", () => {
    const m = model();
    const ok = readAvailability(availability([0, 7, 19]), m);
    expect(ok).toEqual({ kind: "ok", unavailable: new Set([0, 7, 19]) });
    expect(readAvailability(availability([], MAP_VERSION + 1), m)).toEqual({ kind: "other-version", version: MAP_VERSION + 1 });
    expect(readAvailability({ ...availability([]), unavailable: "AAAAAAAA" }, m)).toEqual({ kind: "unreadable" });
    expect(allUnavailable(3)).toEqual(new Set([0, 1, 2]));
  });

  it("draws sold, held and blocked as one unavailable state, and a seat at an unknown tier as unavailable", () => {
    const m = model();
    const none = new Set<string>();
    expect(seatState(seat(m, "C6"), new Set(), none, m.tierById)).toBe("unavailable");
    expect(seatState(seat(m, "B1"), new Set([6]), none, m.tierById)).toBe("unavailable");
    expect(seatState(seat(m, "B1"), new Set(), new Set(["B1"]), m.tierById)).toBe("selected");
    expect(seatState(seat(m, "B2"), new Set(), none, m.tierById)).toBe("available");
    const noPremium = new Map([...m.tierById].filter(([id]) => id !== "prem"));
    expect(seatState(seat(m, "A3"), new Set(), none, noPremium)).toBe("unavailable");
    expect(availableCount(m.seats, new Set([6, 7]), m.tierById)).toBe(SEAT_COUNT - 1 - 2);
  });
});

describe("choosing seats", () => {
  it("adds and removes a seat, saying the seat, its price and the new total (the web's words)", () => {
    const m = model();
    const added = toggleSeat(ctx(m, []), seat(m, "B3"));
    expect(added).toEqual({
      kind: "changed",
      selectedIds: ["B3"],
      announcement: "Added Stalls, Row B, Seat 3, A$32.30. 1 seat, total A$32.30 incl. booking fees.",
    });
    const removed = toggleSeat(ctx(m, ["B3", "B4"]), seat(m, "B3"));
    expect(removed).toEqual({ kind: "changed", selectedIds: ["B4"], announcement: "Removed Stalls, Row B, Seat 3. 1 seat, total A$32.30 incl. booking fees." });
  });

  it("says an unnamed row's seat without a row", () => {
    const m = model();
    const added = toggleSeat(ctx(m, []), seat(m, "BX1"));
    expect(added.kind === "changed" && added.announcement).toBe("Added Box A, Seat 1, A$32.30. 1 seat, total A$32.30 incl. booking fees.");
  });

  it("refuses the 11th seat and changes nothing (10 per order, as the API enforces)", () => {
    const m = model();
    const ten = ["B1", "B2", "B3", "B4", "B5", "B6", "C1", "C2", "C3", "C4"];
    expect(toggleSeat(ctx(m, ten.slice(0, 9)), seat(m, "C4")).kind).toBe("changed");
    expect(toggleSeat(ctx(m, ten), seat(m, "C5"))).toEqual({ kind: "refused", message: LIMIT_MESSAGE });
    expect(LIMIT_MESSAGE).toBe("That’s 10 seats, the most for one order. Remove one to choose another.");
    // Removing one at the limit still works.
    expect(toggleSeat(ctx(m, ten), seat(m, "B1")).kind).toBe("changed");
  });

  it("refuses a seat that can't be chosen", () => {
    const m = model();
    expect(toggleSeat(ctx(m, []), seat(m, "C6"))).toEqual({ kind: "refused", message: "Stalls, Row C, Seat 6 is unavailable." });
    expect(toggleSeat(ctx(m, [], { unavailable: new Set([7]) }), seat(m, "B2")).kind).toBe("refused");
  });

  it("asks before a wheelchair space or companion seat, once per kind", () => {
    const m = model();
    expect(toggleSeat(ctx(m, []), seat(m, "A1"))).toEqual({ kind: "confirm", seat: seat(m, "A1") });
    expect(toggleSeat(ctx(m, []), seat(m, "A1"), true).kind).toBe("changed");
    expect(toggleSeat(ctx(m, [], { confirmedKinds: new Set<SeatKind>(["wheelchair"]) }), seat(m, "A1")).kind).toBe("changed");
    expect(toggleSeat(ctx(m, [], { confirmedKinds: new Set<SeatKind>(["wheelchair"]) }), seat(m, "A2")).kind).toBe("confirm");
  });

  it("holds free seats and free general admission to 4 per booking together", () => {
    const m = model({ free: true, ga: true });
    const four = ["B1", "B2", "B3", "B4"];
    expect(toggleSeat(ctx(m, four), seat(m, "B5"))).toEqual({ kind: "refused", message: FREE_CAP_MESSAGE });
    // A paid seat still fits.
    expect(toggleSeat(ctx(m, four), seat(m, "A3")).kind).toBe("changed");
    // Three free seats leave room for one free standing ticket, then none.
    const ga = m.tierById.get("ga");
    if (!ga) throw new Error("no ga tier");
    expect(gaCap(m, ga, ["B1", "B2", "B3"], {})).toEqual({ cap: 1, reason: FREE_CAP_MESSAGE });
    const step = stepGa(m, ga, ["B1", "B2", "B3"], {}, 1);
    expect(step.quantities).toEqual({ ga: 1 });
    expect(stepGa(m, ga, ["B1", "B2", "B3"], { ga: 1 }, 1)).toEqual({ quantities: null, announcement: `Standing: 1. ${FREE_CAP_MESSAGE}` });
    expect(toggleSeat(ctx(m, ["B1", "B2", "B3"], { gaQuantities: { ga: 1 } }), seat(m, "B4"))).toEqual({ kind: "refused", message: FREE_CAP_MESSAGE });
  });

  it("totals seats and general admission with lib/fees.ts", () => {
    const m = model({ ga: true });
    const totals = seatTotals(m, ["B1", "A3"], { ga: 2 });
    // 30 + 60 + 2 × 20 face value; fees 2.30 + 4.10 + 2 × 1.70.
    expect(totals).toEqual({ subtotalCents: 13000, buyerFeeCents: 980, totalCents: 13980 });
    expect(totalWords(m, ["B1", "A3"], {})).toBe("2 seats, total A$96.40 incl. booking fees.");
  });

  it("says before Continue that nothing is held while choosing, and for how long Continue holds them", () => {
    expect(holdCopy(false)).toBe(
      "Seats aren’t held while you choose. Continue holds them for 15 minutes while you pay. If you don’t finish, they’re released.",
    );
    expect(holdCopy(true)).toMatch(/books them straight away/);
    expect(SEAT_HOLD_MINUTES).toBe(20);
  });
});

describe("seats taken meanwhile", () => {
  it("drops chosen seats a poll shows taken, naming them", () => {
    const m = model();
    const taken = new Set([6]);
    const one = dropTaken(m, ["B1", "B2"], (s) => taken.has(s.position));
    expect(one).toEqual({ selectedIds: ["B2"], taken: [seat(m, "B1")], message: "Stalls, Row B, Seat 1 was just taken and has been removed from your seats." });
    const both = dropTaken(m, ["B2", "B1"], () => true);
    expect(both.selectedIds).toEqual([]);
    expect(both.message).toBe("Stalls, Row B, Seat 1; Stalls, Row B, Seat 2 were just taken and have been removed from your seats.");
    expect(dropTaken(m, ["B1"], () => false)).toEqual({ selectedIds: ["B1"], taken: [], message: null });
  });

  it("words the checkout's 409 for some or all of the seats", () => {
    const m = model();
    expect(takenAtCheckoutMessage(m, ["B1", "B2"], ["B1"])).toBe(
      "Some seats were taken while you were choosing: Stalls · Row B · Seat 1. We’ve removed them. Choose other seats, then continue again.",
    );
    expect(takenAtCheckoutMessage(m, ["B1"], ["B1"])).toMatch(/^Your seats were taken while you were choosing: Stalls · Row B · Seat 1\./);
  });

  it("keeps the seats still on a replaced map and says which went", () => {
    const old = model();
    const template = seatTemplate();
    template.sections = template.sections.filter((s) => s.id === "stalls");
    const next = buildSeatModel(SEATED_ID, seatMapRecord(MAP_VERSION + 1, template), seatedEvent().ticketTypes);
    expect(keepSeatsOnNewMap(old.byId, next, ["B1", "BX1"])).toEqual({
      selectedIds: ["B1"],
      message: "The seat map has been updated. Box A, Seat 1 is no longer on it and has been removed from your seats.",
    });
  });
});

describe("the map's view", () => {
  const map = { width: 600, height: 400 };
  const canvas = { width: 390, height: 500 };

  it("fits the whole map with padding, and zooms between that and 48pt seats", () => {
    const fit = fitView(mapBounds(map), canvas);
    expect(fit.k).toBeCloseTo((390 - 32) / 600);
    expect(toMap(fit, { x: 195, y: 250 })).toEqual({ x: 300, y: 200 });
    expect(minK(map, canvas)).toBeCloseTo(fit.k);
    expect(clampView({ k: 10, tx: 0, ty: 0 }, map, canvas).k).toBe(MAX_K);
    expect(seatPx(MAX_K)).toBe(48);
    expect(clampView({ k: 0.01, tx: 0, ty: 0 }, map, canvas).k).toBeCloseTo(fit.k);
  });

  it("zooms about the fingers' point, which stays put", () => {
    const small = { width: 390, height: 300 };
    const start = centreOn({ x: 300, y: 200 }, 24, map, small);
    const focus = { x: 150, y: 160 };
    const before = toMap(start, focus);
    const zoomed = zoomAbout(start, 1.5, focus, map, small);
    expect(zoomed.k).toBeCloseTo(start.k * 1.5);
    const after = toMap(zoomed, focus);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("keeps a map shorter than the canvas centred, whatever the pan", () => {
    const fit = fitView(mapBounds(map), canvas);
    const panned = clampView({ ...fit, ty: fit.ty + 120 }, map, canvas);
    expect(panned.ty).toBeCloseTo(fit.ty);
  });

  it("zooms in on a tap while seats are small, and chooses from 24pt", () => {
    const fit = fitView(mapBounds(map), canvas);
    expect(seatPx(fit.k)).toBeLessThan(24);
    const zoom = tapAction(fit, { x: 195, y: 250 }, map, canvas);
    expect(zoom.kind).toBe("zoom");
    if (zoom.kind === "zoom") expect(seatPx(zoom.view.k)).toBeCloseTo(32);
    const close = centreOn({ x: 300, y: 200 }, 32, map, canvas);
    const choose = tapAction(close, { x: 195, y: 250 }, map, canvas);
    expect(choose.kind).toBe("seat");
    if (choose.kind === "seat") {
      expect(choose.at.x).toBeCloseTo(300);
      expect(choose.at.y).toBeCloseTo(200);
    }
  });

  it("finds the seat under a finger, the nearest within reach", () => {
    const m = model();
    const index = buildSeatIndex(m.seats);
    expect(seatAt(index, { x: 128 + 3, y: 232 - 2 }, tapRadius(32 / 24))?.id).toBe("B2");
    expect(seatAt(index, { x: 140, y: 232 }, tapRadius(32 / 24))?.id).toBe("B2");
    expect(seatAt(index, { x: 144, y: 232 }, tapRadius(32 / 24))?.id).toBe("B3");
    expect(seatAt(index, { x: 300, y: 330 }, tapRadius(32 / 24))).toBeNull();
  });
});

describe("drawing the map", () => {
  it("batches seats into one path per look and only marks seats big enough to carry a mark", () => {
    const m = model();
    const layers = seatLayers({
      seats: m.seats,
      unavailable: new Set([6]),
      selected: new Set(["B2"]),
      tierById: m.tierById,
      treatments: m.treatments,
      glyphs: true,
      numbers: false,
    });
    const shapes = (d: string | undefined) => (d ?? "").split("M").length - 1;
    // B1 (bitmap) and C6 (blocked) unavailable; B2 chosen; Premium row A (6) solid; the other 11 outline.
    expect(shapes(layers.unavailable)).toBe(2);
    expect(shapes(layers.selected)).toBe(1);
    expect(shapes(layers.available.solid)).toBe(6);
    expect(shapes(layers.available.outline)).toBe(11);
    expect(shapes(layers.checks)).toBe(1);
    expect(shapes(layers.crosses)).toBe(4);
    // Without numbers, only the wheelchair space and companion seat carry a mark.
    expect(layers.labelled.map((l) => l.seat.id)).toEqual(["A1", "A2"]);
    const overview = seatLayers({ seats: m.seats, unavailable: new Set(), selected: new Set(), tierById: m.tierById, treatments: m.treatments, glyphs: false, numbers: false });
    expect(overview.checks).toBe("");
    expect(overview.labelled).toEqual([]);
  });

  it("turns a seat's square with its rotation", () => {
    const flat = seatSquare({ x: 0, y: 0, rotation: 0 }, false);
    expect(flat).toBe("M-12 -12L12 -12L12 12L-12 12Z");
    const turned = seatSquare({ x: 0, y: 0, rotation: 90 }, false);
    expect(turned).toBe("M12 -12L12 12L-12 12L-12 -12Z");
  });
});
