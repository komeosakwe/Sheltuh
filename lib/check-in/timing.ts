/**
 * Every door-scanner timing in one place (docs/design/check-in.md §5.A4,
 * §5.A1, §5.A2, §5.A3). With these holds no result panel can change more
 * than once a second (WCAG 2.3.1).
 */
export const DOOR_TIMING = {
  /** "Let in": new camera scans are ignored this long. */
  admitHoldMs: 1000,
  /** "Let in" goes back to the viewfinder after this long. */
  admitReturnMs: 2500,
  /** "Don't let in": new camera scans are ignored this long. */
  refuseHoldMs: 2000,
  /** "Don't let in" goes back to the viewfinder after this long. */
  refuseReturnMs: 10_000,
  /** The same code decoded again within this long of its result appearing is ignored. */
  sameCodeMs: 3000,
  /** "Checking…" only shows if no answer has come after this long (no flicker on fast responses). */
  checkingDelayMs: 250,
  /** A scan request is aborted after this long: Not verified. */
  requestTimeoutMs: 8000,
  /** An already-checked-in ticket this device admitted within this long gets "Checked in on this device…". */
  ownScanWindowMs: 60_000,
  /**
   * A code whose scan ended Not verified keeps its request id this long: a rescan or retype of it resends that
   * id, so a request the server did process replays its answer instead of reading as a second scan.
   */
  unresolvedReuseMs: 60_000,
  /** Counters refresh this long after a result or an undo (bursts collapse into one request). */
  refreshDebounceMs: 1000,
  /** Counters refresh this often while the page is visible. */
  pollMs: 15_000,
  /** The polite count announcement waits this long for the number to settle. */
  countAnnounceDebounceMs: 1500,
  /** About 8 decodes a second. */
  decodeIntervalMs: 125,
  /** While the camera is live, it's checked this often for having silently stopped (camera-watch.ts). */
  stallCheckMs: 1000,
  /** No moving picture for this long (muted, paused, frozen or never started): the camera has stopped. */
  pictureStallMs: 8000,
  /** One decode still unanswered after this long: the reader has stopped. An old phone's first decode takes seconds. */
  decodeStallMs: 15_000,
  /** The scanner restarts itself at most once in this long; a second stall is shown instead. */
  autoRestartEveryMs: 120_000,
  /** The camera hasn't answered after this long (long enough to read and answer the permission message). */
  cameraStartTimeoutMs: 30_000,
  /** The video hasn't said it's playing after this long: go on, and let the stall check decide. */
  videoPlayTimeoutMs: 5000,
  /** The browser's own QR reader hasn't said what it reads after this long: use ours. */
  nativeReaderTimeoutMs: 5000,
  /** Our QR reader (1 MB) hasn't loaded after this long: "The scanner couldn't load". */
  readerLoadTimeoutMs: 45_000,
  /** The door says few tickets are checked in only this long after the event starts. */
  fewScannedAfterMs: 30 * 60_000,
  /** And not while tickets are being scanned: someone let in within this long. */
  scanningNowMs: 10 * 60_000,
} as const;

/** Vibration patterns (Android only; iOS Safari has no navigator.vibrate). */
export const DOOR_VIBRATION = {
  admit: [80],
  refuse: [120, 80, 120, 80, 120],
  hold: [300, 150, 300],
} as const;

/** Square-wave tones (Hz, ms per beep, how many, gap ms). */
export const DOOR_TONES = {
  admit: { hz: 1046, ms: 120, count: 1, gapMs: 0 },
  refuse: { hz: 330, ms: 180, count: 2, gapMs: 80 },
  hold: { hz: 660, ms: 90, count: 3, gapMs: 60 },
} as const;
