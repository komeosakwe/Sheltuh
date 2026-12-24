import { SEAT_PITCH, SEAT_SIZE, type Bounds, type FlatSeat } from "~/shared";

/**
 * The seat map's view, pure (docs/design/seating.md §2.1 and §5.3): `k` screen points per map unit, and the screen
 * position (`tx`, `ty`) of the map's origin, so a map point p is drawn at p × k + t. The map is redrawn for each
 * settled view (only the seats in sight, at their size); while a finger moves it, the drawn map is only transformed,
 * and the gesture's end settles the new view here.
 */

export interface View {
  k: number;
  tx: number;
  ty: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Points kept clear around the map when it's fitted. */
export const FIT_PADDING = 16;
/** The largest a seat is drawn (§2.1: zoom stops at 48). */
export const MAX_SEAT_PX = 48;
/** Each zoom button press (§5.7). */
export const ZOOM_STEP = 1.5;
/** From this size a tap on a seat chooses it; below, a tap zooms in (§5.3: a 28pt pitch passes WCAG 2.5.8 spacing). */
export const SELECT_FROM_PX = 24;
/** Where a tap at overview zooms to (§5.3). */
export const TAP_ZOOM_PX = 32;
/** From this size the map draws its glyphs (check, ×, wheelchair, C) and row labels. */
export const GLYPHS_FROM_PX = 12;
/** From this size seat numbers show (14 from 40). */
export const NUMBERS_FROM_PX = 32;

export const MAX_K = MAX_SEAT_PX / SEAT_SIZE;

/** The drawn size of a seat at `k`, in points. */
export function seatPx(k: number): number {
  return SEAT_SIZE * k;
}

/** The view that fits `bounds` in `canvas` with FIT_PADDING around it, at most MAX_K. */
export function fitView(bounds: Bounds, canvas: Size, maxK = MAX_K): View {
  const bw = Math.max(bounds.maxX - bounds.minX, 1);
  const bh = Math.max(bounds.maxY - bounds.minY, 1);
  const k = Math.min((canvas.width - 2 * FIT_PADDING) / bw, (canvas.height - 2 * FIT_PADDING) / bh, maxK);
  const safeK = Number.isFinite(k) && k > 0 ? k : 1;
  return {
    k: safeK,
    tx: canvas.width / 2 - ((bounds.minX + bounds.maxX) / 2) * safeK,
    ty: canvas.height / 2 - ((bounds.minY + bounds.maxY) / 2) * safeK,
  };
}

/** The whole map's extent: its canvas. */
export function mapBounds(map: Size): Bounds {
  return { minX: 0, minY: 0, maxX: map.width, maxY: map.height };
}

/** The smallest zoom: the whole map fitted (never more than MAX_K, for a tiny room). */
export function minK(map: Size, canvas: Size): number {
  return fitView(mapBounds(map), canvas).k;
}

/** One axis: a map wider than the canvas stays within FIT_PADDING of each edge; a narrower one is centred. */
function clampAxis(t: number, length: number, canvas: number): number {
  if (length + 2 * FIT_PADDING <= canvas) return (canvas - length) / 2;
  return Math.min(FIT_PADDING, Math.max(canvas - length - FIT_PADDING, t));
}

/** `view` within the zoom range, with the map kept in sight. */
export function clampView(view: View, map: Size, canvas: Size): View {
  const k = Math.min(MAX_K, Math.max(minK(map, canvas), view.k));
  // Zooming by the clamp keeps the canvas centre where it was.
  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  const tx = cx - ((cx - view.tx) / view.k) * k;
  const ty = cy - ((cy - view.ty) / view.k) * k;
  return { k, tx: clampAxis(tx, map.width * k, canvas.width), ty: clampAxis(ty, map.height * k, canvas.height) };
}

/** `view` zoomed by `factor` about the screen point `focus` (which stays put), clamped. */
export function zoomAbout(view: View, factor: number, focus: Point, map: Size, canvas: Size): View {
  const lo = minK(map, canvas);
  const k = Math.min(MAX_K, Math.max(lo, view.k * factor));
  const applied = k / view.k;
  return clampView({ k, tx: focus.x - (focus.x - view.tx) * applied, ty: focus.y - (focus.y - view.ty) * applied }, map, canvas);
}

/** A view centred on map point `at` with seats drawn `px` points wide. */
export function centreOn(at: Point, px: number, map: Size, canvas: Size): View {
  const k = px / SEAT_SIZE;
  return clampView({ k, tx: canvas.width / 2 - at.x * k, ty: canvas.height / 2 - at.y * k }, map, canvas);
}

/** The map point under screen point `p`. */
export function toMap(view: View, p: Point): Point {
  return { x: (p.x - view.tx) / view.k, y: (p.y - view.ty) / view.k };
}

/** A settled view with a live transform on top (scale `s` about the canvas's top left, then `dx`, `dy`). */
export function compose(view: View, s: number, dx: number, dy: number): View {
  return { k: view.k * s, tx: view.tx * s + dx, ty: view.ty * s + dy };
}

/** The map units in sight, plus `margin` map units each way (so a small pan doesn't show missing seats). */
export function visibleBounds(view: View, canvas: Size, margin = 0): Bounds {
  const a = toMap(view, { x: 0, y: 0 });
  const b = toMap(view, { x: canvas.width, y: canvas.height });
  return { minX: a.x - margin, minY: a.y - margin, maxX: b.x + margin, maxY: b.y + margin };
}

/** Whether a seat's square (centred on it, any rotation) can touch `bounds`. */
export function seatInBounds(seat: Pick<FlatSeat, "x" | "y">, bounds: Bounds): boolean {
  const r = SEAT_SIZE * 0.75;
  return seat.x + r >= bounds.minX && seat.x - r <= bounds.maxX && seat.y + r >= bounds.minY && seat.y - r <= bounds.maxY;
}

/** What a tap at screen point `p` does: below SELECT_FROM_PX it zooms in (touch never chooses a tiny seat); from it, it chooses. */
export type TapAction = { kind: "zoom"; view: View } | { kind: "seat"; at: Point };

export function tapAction(view: View, p: Point, map: Size, canvas: Size): TapAction {
  const at = toMap(view, p);
  if (seatPx(view.k) < SELECT_FROM_PX) return { kind: "zoom", view: centreOn(at, TAP_ZOOM_PX, map, canvas) };
  return { kind: "seat", at };
}

/**
 * Seats by grid cell, for finding the seat under a finger among up to 10,000 without looking at each. A cell is two
 * seat pitches square.
 */
export interface SeatIndex {
  cell: number;
  cells: Map<string, FlatSeat[]>;
}

export function buildSeatIndex(seats: FlatSeat[]): SeatIndex {
  const cell = SEAT_PITCH * 2;
  const cells = new Map<string, FlatSeat[]>();
  for (const seat of seats) {
    const key = `${Math.floor(seat.x / cell)},${Math.floor(seat.y / cell)}`;
    const list = cells.get(key);
    if (list) list.push(seat);
    else cells.set(key, [seat]);
  }
  return { cell, cells };
}

/**
 * The seat nearest map point `at` within `radius` map units of its centre, or null. Callers pass at least half a seat,
 * widened to a fingertip at small sizes (the nearest wins, so neighbours never both claim a tap).
 */
export function seatAt(index: SeatIndex, at: Point, radius: number): FlatSeat | null {
  const { cell, cells } = index;
  const reach = Math.ceil(radius / cell);
  const cx = Math.floor(at.x / cell);
  const cy = Math.floor(at.y / cell);
  let best: FlatSeat | null = null;
  let bestDistance = radius;
  for (let ix = cx - reach; ix <= cx + reach; ix += 1) {
    for (let iy = cy - reach; iy <= cy + reach; iy += 1) {
      for (const seat of cells.get(`${ix},${iy}`) ?? []) {
        const d = Math.hypot(seat.x - at.x, seat.y - at.y);
        if (d <= bestDistance) {
          best = seat;
          bestDistance = d;
        }
      }
    }
  }
  return best;
}

/** How far from a seat's centre a tap still counts, in map units: half a seat at least, about 22pt of finger at most. */
export function tapRadius(k: number): number {
  return Math.min(SEAT_PITCH * 0.75, Math.max(SEAT_SIZE / 2, 22 / k));
}
