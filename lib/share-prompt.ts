import { orderFingerprint, orderIdInUrl } from "@/lib/order-fingerprint";

/**
 * Which orders this tab is checking out, so their page (/checkout/success) opens on the share prompt once
 * (components/share/BookedSharePrompt.tsx). The same page is the ticket the buyer opens again from their email, maybe
 * at the door: that visit isn't noted here, so it goes straight to the QR code.
 *
 * sessionStorage: a short fingerprint per order (never the order id) and whether it has been asked. Without
 * storage the note lasts for this page load only, so the prompt can be missed but never comes back on a reload.
 */
const KEY = "sheltuh:share-prompt:v1";
const LIMIT = 20;

interface Note {
  f: string;
  asked: boolean;
}

/** What this page load knows, for when storage can't be read or written. */
let memory: Note[] = [];

function isNote(value: unknown): value is Note {
  if (typeof value !== "object" || value === null) return false;
  const note = value as Record<string, unknown>;
  return typeof note.f === "string" && typeof note.asked === "boolean";
}

function read(): Note[] {
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null");
    return Array.isArray(parsed) ? parsed.filter(isNote) : memory;
  } catch {
    return memory;
  }
}

function write(notes: Note[]): void {
  memory = notes.slice(-LIMIT);
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(memory));
  } catch {
    // Storage unavailable: this page load only.
  }
}

/** This tab is checking out an order: from the checkout's `orderId`, or else the id in the address it leads to. */
export function rememberSharePrompt(checkout: { url?: string; orderId?: string }): void {
  const orderId = checkout.orderId ?? (checkout.url ? orderIdInUrl(checkout.url) : null);
  if (!orderId) return;
  const f = orderFingerprint(orderId);
  const notes = read();
  if (!notes.some((note) => note.f === f)) write([...notes, { f, asked: false }]);
}

/** Whether to show the prompt for a confirmed order: true once, and only in the tab that checked it out. */
export function takeSharePrompt(orderId: string): boolean {
  const f = orderFingerprint(orderId);
  const notes = read();
  if (!notes.some((note) => note.f === f && !note.asked)) return false;
  write(notes.map((note) => (note.f === f ? { f, asked: true } : note)));
  return true;
}
