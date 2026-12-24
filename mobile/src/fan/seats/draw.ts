import { SEAT_SIZE, type FlatSeat, type SeatTreatment, type TicketType } from "~/shared";
import { seatState, type SeatState } from "./model";

/**
 * How the seat map is drawn (docs/design/seating.md §2 and §5.3), pure. Seats are batched into one SVG path per look
 * (each tier's pattern, chosen, unavailable), so a 10,000-seat map is a handful of elements, not 10,000: the phone's SVG
 * renderer keeps up. Glyphs (check, ×) are batched the same way; seat numbers, the wheelchair pictogram and the
 * companion "C" are drawn one by one, only for the seats in sight and only when seats are big enough to show them.
 */

/** The map's paper (cream) and its marks: the web's light seat page colours, on a plate inside the dark app. */
export const MAP_COLOURS = {
  paper: "#fffae7",
  ink: "#000000",
  white: "#ffffff",
  /** Unavailable seats' fill (the web's `surface`) and their boundary and × (`muted`, 5.4:1 on the paper). */
  unavailableFill: "#f2f1ee",
  unavailableMark: "#5c5c5c",
  selected: "#ff4800",
} as const;

/** Seat corner radius in map units (§2.1: 4u, the brand's rounded square). */
const CORNER = 4;

const round = (n: number) => Math.round(n * 100) / 100;

/** A seat's square, centred on it and turned by its rotation; rounded corners when `rounded`. */
export function seatSquare(seat: Pick<FlatSeat, "x" | "y" | "rotation">, rounded: boolean): string {
  const h = SEAT_SIZE / 2;
  const rad = (seat.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const at = (x: number, y: number) => `${round(seat.x + x * cos - y * sin)} ${round(seat.y + x * sin + y * cos)}`;
  if (!rounded) return `M${at(-h, -h)}L${at(h, -h)}L${at(h, h)}L${at(-h, h)}Z`;
  const r = CORNER;
  const arc = (x: number, y: number) => `A${r} ${r} 0 0 1 ${at(x, y)}`;
  return (
    `M${at(-h + r, -h)}L${at(h - r, -h)}${arc(h, -h + r)}L${at(h, h - r)}${arc(h - r, h)}` +
    `L${at(-h + r, h)}${arc(-h, h - r)}L${at(-h, -h + r)}${arc(-h + r, -h)}Z`
  );
}

/** A check over the seat (60% of it), upright. */
export function checkMark(seat: Pick<FlatSeat, "x" | "y">): string {
  const s = SEAT_SIZE;
  return `M${round(seat.x - 0.3 * s)} ${round(seat.y)}L${round(seat.x - 0.08 * s)} ${round(seat.y + 0.21 * s)}L${round(seat.x + 0.3 * s)} ${round(seat.y - 0.22 * s)}`;
}

/** An × over the seat (50% of it), upright. */
export function crossMark(seat: Pick<FlatSeat, "x" | "y">): string {
  const d = SEAT_SIZE * 0.25;
  return `M${round(seat.x - d)} ${round(seat.y - d)}L${round(seat.x + d)} ${round(seat.y + d)}M${round(seat.x + d)} ${round(seat.y - d)}L${round(seat.x - d)} ${round(seat.y + d)}`;
}

/** The white plate under a number or glyph on a patterned seat (70% of it, radius 2u), upright. */
export function plate(seat: Pick<FlatSeat, "x" | "y">): string {
  const h = SEAT_SIZE * 0.35;
  const r = 2;
  const x0 = seat.x - h;
  const y0 = seat.y - h;
  const x1 = seat.x + h;
  const y1 = seat.y + h;
  return (
    `M${round(x0 + r)} ${round(y0)}L${round(x1 - r)} ${round(y0)}A${r} ${r} 0 0 1 ${round(x1)} ${round(y0 + r)}` +
    `L${round(x1)} ${round(y1 - r)}A${r} ${r} 0 0 1 ${round(x1 - r)} ${round(y1)}L${round(x0 + r)} ${round(y1)}` +
    `A${r} ${r} 0 0 1 ${round(x0)} ${round(y1 - r)}L${round(x0)} ${round(y0 + r)}A${r} ${r} 0 0 1 ${round(x0 + r)} ${round(y0)}Z`
  );
}

/** The paths to draw for the seats in sight: one per tier's pattern (available), one for chosen, one for unavailable. */
export interface SeatLayers {
  /** Available seats by their tier's treatment. */
  available: Partial<Record<SeatTreatment, string>>;
  selected: string;
  unavailable: string;
  /** Glyphs (only when `glyphs`): the checks on chosen seats, the × on unavailable ones. */
  checks: string;
  crosses: string;
  /** Plates for the seats in sight that carry a number or glyph on a pattern (T2–T4), when there's any to carry. */
  plates: string;
  /** The seats that get a number, pictogram or "C" drawn on them, with their state. */
  labelled: { seat: FlatSeat; state: SeatState; treatment: SeatTreatment }[];
}

export interface LayerInput {
  seats: FlatSeat[];
  unavailable: ReadonlySet<number>;
  selected: ReadonlySet<string>;
  tierById: ReadonlyMap<string, TicketType>;
  treatments: ReadonlyMap<string, SeatTreatment>;
  /** Draw glyphs (check, ×, wheelchair, C): seats at least GLYPHS_FROM_PX. */
  glyphs: boolean;
  /** Draw seat numbers: seats at least NUMBERS_FROM_PX. */
  numbers: boolean;
}

const PATTERNED: ReadonlySet<SeatTreatment> = new Set(["dots", "hatch", "cross"]);

export function seatLayers({ seats, unavailable, selected, tierById, treatments, glyphs, numbers }: LayerInput): SeatLayers {
  const rounded = glyphs;
  const available: Partial<Record<SeatTreatment, string[]>> = {};
  const chosen: string[] = [];
  const gone: string[] = [];
  const checks: string[] = [];
  const crosses: string[] = [];
  const plates: string[] = [];
  const labelled: SeatLayers["labelled"] = [];
  for (const seat of seats) {
    const state = seatState(seat, unavailable, selected, tierById);
    const treatment = treatments.get(seat.ticketTypeId) ?? "outline";
    const shape = seatSquare(seat, rounded);
    if (state === "selected") {
      chosen.push(shape);
      if (glyphs) checks.push(checkMark(seat));
    } else if (state === "unavailable") {
      gone.push(shape);
      if (glyphs) crosses.push(crossMark(seat));
    } else {
      (available[treatment] ??= []).push(shape);
      // A pictogram or "C" from the glyph size, numbers from theirs; on a pattern they sit on a white plate.
      const marked = (glyphs && seat.kind !== "standard") || numbers;
      if (marked) {
        labelled.push({ seat, state, treatment });
        if (PATTERNED.has(treatment)) plates.push(plate(seat));
      }
    }
  }
  const joined: SeatLayers["available"] = {};
  for (const [treatment, shapes] of Object.entries(available) as [SeatTreatment, string[]][]) joined[treatment] = shapes.join("");
  return {
    available: joined,
    selected: chosen.join(""),
    unavailable: gone.join(""),
    checks: checks.join(""),
    crosses: crosses.join(""),
    plates: plates.join(""),
    labelled,
  };
}

/** A seat's number or mark colour on its fill: cream on solid black, black elsewhere (on white, a plate, or orange). */
export function markColour(state: SeatState, treatment: SeatTreatment): string {
  return state === "available" && treatment === "solid" ? MAP_COLOURS.paper : MAP_COLOURS.ink;
}

/** The ISA wheelchair pictogram on a 24 grid (stroke 1.75), for a seat's wheelchair space. */
export const WHEELCHAIR_PATHS = ["M12 4.2a1.6 1.6 0 1 0 0.01 0", "M11 7.5V13H16L18 18.5", "M8.5 10.5A5.5 5.5 0 1 0 15 17"];
