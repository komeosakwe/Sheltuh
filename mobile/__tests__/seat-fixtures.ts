import { adaptPublicEvent, type PublicEvent, type SeatMapRecord, type SeatMapTemplate, type SheltuhEvent } from "~/shared";
import { eventId, publicEvent, ticket } from "./fan-fixtures";

/**
 * A small seated event for the seat picker's tests (synthetic): "Stalls" rows A–C of six seats and an unnamed
 * "Box A" row of two. Row A is Premium (A$60, buyer pays), the rest Standard (A$30, buyer pays). A1 is a wheelchair
 * space, A2 its companion seat, C6 is blocked. Positions: A1–A6 0–5, B1–B6 6–11, C1–C6 12–17, Box 18–19.
 */
export const SEATED_ID = eventId(7);
export const MAP_VERSION = 3;

export function seatTemplate(): SeatMapTemplate {
  const row = (label: string, r: number, tier: string, extra: (i: number) => object = () => ({})) => ({
    label,
    ends: [
      { x: 100, y: 200 + r * 32 },
      { x: 100 + 5 * 28, y: 200 + r * 32 },
    ] as [{ x: number; y: number }, { x: number; y: number }],
    seats: Array.from({ length: 6 }, (_, i) => ({
      id: `${label}${i + 1}`,
      label: String(i + 1),
      x: 100 + i * 28,
      y: 200 + r * 32,
      ticketTypeId: tier,
      ...extra(i),
    })),
  });
  return {
    width: 600,
    height: 400,
    focus: { x: 170, y: 60 },
    stage: { label: "Stage", x: 70, y: 40, width: 200, height: 40 },
    sections: [
      {
        id: "stalls",
        label: "Stalls",
        labelAnchor: { x: 170, y: 170 },
        rows: [
          row("A", 0, "prem", (i) => (i === 0 ? { kind: "wheelchair" } : i === 1 ? { kind: "companion" } : {})),
          row("B", 1, "std"),
          row("C", 2, "std", (i) => (i === 5 ? { blocked: true } : {})),
        ],
      },
      {
        id: "box",
        label: "Box A",
        labelAnchor: { x: 430, y: 70 },
        rows: [
          {
            label: "",
            ends: [
              { x: 420, y: 100 },
              { x: 448, y: 100 },
            ],
            seats: [
              { id: "BX1", label: "1", x: 420, y: 100, ticketTypeId: "std" },
              { id: "BX2", label: "2", x: 448, y: 100, ticketTypeId: "std" },
            ],
          },
        ],
      },
    ],
  };
}

export const SEAT_COUNT = 20;

export function seatMapRecord(version = MAP_VERSION, template: SeatMapTemplate = seatTemplate()): SeatMapRecord {
  return { eventId: SEATED_ID, version, seatCount: template.sections.flatMap((s) => s.rows.flatMap((r) => r.seats)).length, template };
}

/** The API's bitmap for `count` seats with `unavailable` positions set (most significant bit first, base64). */
export function bitmap(count: number, unavailable: number[]): string {
  const bytes = new Uint8Array(Math.ceil(count / 8));
  for (const p of unavailable) bytes[p >> 3] = (bytes[p >> 3] ?? 0) | (0x80 >> (p & 7));
  return Buffer.from(bytes).toString("base64");
}

export function availability(unavailable: number[], version = MAP_VERSION, count = SEAT_COUNT) {
  return { eventId: SEATED_ID, version, seatCount: count, unavailable: bitmap(count, unavailable) };
}

/** The seated event as the API sends it (published, Sat 14 Nov 2026), with a free tier when `free`. */
export function seatedPublicEvent(overrides: Partial<PublicEvent> = {}, options: { free?: boolean; ga?: boolean } = {}): PublicEvent {
  return publicEvent(7, {
    title: "Seated night",
    seating: { version: MAP_VERSION },
    ticketTypes: [
      ticket({ id: "std", name: "Standard", priceCents: options.free ? 0 : 3000, quantityAvailable: 13, seated: true }),
      ticket({ id: "prem", name: "Premium", priceCents: 6000, quantityAvailable: 6, seated: true }),
      ...(options.ga ? [ticket({ id: "ga", name: "Standing", priceCents: options.free ? 0 : 2000, quantityAvailable: 50 })] : []),
    ],
    ...overrides,
  });
}

export function seatedEvent(overrides: Partial<PublicEvent> = {}, options: { free?: boolean; ga?: boolean } = {}): SheltuhEvent {
  return adaptPublicEvent(seatedPublicEvent(overrides, options));
}
