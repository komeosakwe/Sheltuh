/** Bootzy's width a character at its +2% tracking, as a share of its size: a little over the widest page name's. */
const CHARACTER = 0.4;

/**
 * Whether a one-line Bootzy name fits `room` points, near enough to choose a layout by: a page's name is centred on the
 * screen when it does, and takes the empty side of its bar when it doesn't ("Report this event" on a 320 phone).
 */
export function displayFits(text: string, { fontSize, scale, room }: { fontSize: number; scale: number; room: number }): boolean {
  return Array.from(text).length * CHARACTER * fontSize * scale <= room;
}
