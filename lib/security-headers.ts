/**
 * The headers every response carries besides the framing and HTTPS ones
 * (next.config.ts sends them on every path). No imports, so next.config.ts
 * can load it as it is. The Content Security Policy itself is lib/csp.ts.
 */

/**
 * Which device features a page may use. It names only what is switched off
 * or kept to this origin. The camera is the door scanner's
 * (components/check-in/useCamera.ts) and the location is "near me" on the map
 * and search (lib/geolocation.ts): this origin only, never an embedded frame.
 * Everything unlisted keeps the browser's default, deliberately: `payment`
 * above all (Apple Pay and Google Pay run inside Stripe's frames on
 * /checkout/pay, which Stripe.js hands the feature to), and the screen wake
 * lock (the door scanner), the share sheet, the clipboard, fullscreen and
 * autoplay (an organiser's featured video).
 */
export const PERMISSIONS_POLICY = [
  "camera=(self)",
  "geolocation=(self)",
  "microphone=()",
  "display-capture=()",
  "usb=()",
  "serial=()",
  "hid=()",
  "midi=()",
  "accelerometer=()",
  "gyroscope=()",
  "magnetometer=()",
].join(", ");

/** What the browser may sniff, send as a Referer, and use of the device. */
export const SECURITY_HEADERS: ReadonlyArray<{ key: string; value: string }> = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  // The browsers' own default, said out loud: the full address to this site, only the origin to another, nothing
  // to plain http. Pages whose address carries a code or a token send none at all (next.config.ts's later rules).
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
];
