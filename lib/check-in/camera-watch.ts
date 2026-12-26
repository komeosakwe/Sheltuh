import { DOOR_TIMING } from "./timing";

/** What stopped: the camera's picture, or the reader working on it. */
export type CameraStall = "picture" | "reader";

/** Checks running with a new frame before their absence means a stopped picture. */
const FRAMES_TRUSTED_AFTER = 5;

interface Options {
  video: HTMLVideoElement;
  track: MediaStreamTrack | undefined;
  /**
   * False while the picture is off screen or under a result. Browsers may
   * hold back frames nobody can see, so they aren't counted as missing then.
   */
  inView: () => boolean;
  /** A number for the decode under way (a new one each time), or 0 between decodes. */
  decoding: () => number;
  /** Called once; the watch has ended by then. */
  onStall: (stall: CameraStall) => void;
}

/**
 * Watches a live camera for the ways it can stop without an error, so the
 * scanner never looks live when it can't scan (docs/design/check-in.md
 * §5.A3). Returns a function that ends the watch.
 *
 * Time is counted in checks, not by the clock: a phone whose reader blocks
 * the page for seconds at a time runs few checks, so being slow never adds up
 * to a stall.
 */
export function watchCamera({ video, track, inView, decoding, onStall }: Options): () => void {
  let noPictureMs = 0;
  let decodingMs = 0;
  let lastDecode = 0;

  // New frames, where the browser reports them; otherwise the video's clock. Either one only counts as stopped
  // once it has been seen to move, so a browser that never moves it can't be mistaken for a stopped camera. Frames
  // take over from the clock once reported in several checks running: one report alone doesn't show the browser
  // keeps it up.
  let newFrame = false;
  let checksWithFrames = 0;
  let lastTime = video.currentTime;
  let clockMoves = false;
  const awaitFrame = () =>
    video.requestVideoFrameCallback(() => {
      newFrame = true;
    });
  if (typeof video.requestVideoFrameCallback === "function") awaitFrame();

  function moving(): boolean {
    const framesTrusted = checksWithFrames >= FRAMES_TRUSTED_AFTER;
    if (newFrame) {
      newFrame = false;
      checksWithFrames += 1;
      lastTime = video.currentTime;
      awaitFrame();
      return true;
    }
    if (framesTrusted) return false;
    checksWithFrames = 0;
    if (video.currentTime === lastTime) return !clockMoves;
    lastTime = video.currentTime;
    clockMoves = true;
    return true;
  }

  function check() {
    if (!track || track.readyState === "ended") return stall("picture");

    const decode = decoding();
    decodingMs = decode !== 0 && decode === lastDecode ? decodingMs + DOOR_TIMING.stallCheckMs : 0;
    lastDecode = decode;
    if (decodingMs >= DOOR_TIMING.decodeStallMs) return stall("reader");

    if (!inView()) return;
    const picture = moving() && !track.muted && !video.paused && video.readyState >= 2 && video.videoWidth > 0;
    noPictureMs = picture ? 0 : noPictureMs + DOOR_TIMING.stallCheckMs;
    if (noPictureMs >= DOOR_TIMING.pictureStallMs) stall("picture");
  }

  function stall(what: CameraStall) {
    clearInterval(timer);
    onStall(what);
  }

  const timer = setInterval(check, DOOR_TIMING.stallCheckMs);
  return () => clearInterval(timer);
}
