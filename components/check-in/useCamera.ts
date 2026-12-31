"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { watchCamera, type CameraStall } from "@/lib/check-in/camera-watch";
import { dropQrDetector, loadQrDetector, type QrDetector } from "@/lib/check-in/detector";
import { isInsideReticle, reticleInVideo } from "@/lib/check-in/frame-dedupe";
import { DOOR_TIMING } from "@/lib/check-in/timing";
import { requestScreenWakeLock, type ScreenWakeLock } from "@/lib/check-in/wake-lock";
import { within } from "@/lib/check-in/within";

/** docs/design/check-in.md §5.A3 states. */
export type CameraState =
  | "idle"
  | "starting"
  | "live"
  | "paused"
  | "stopped"
  | "denied"
  | "insecure"
  | "unsupported"
  | "no-camera"
  | "busy"
  | "no-start"
  | "load-failed"
  | "stalled";

type Support = "ok" | "insecure" | "unsupported" | "unknown";

const noSubscribe = () => () => {};

function cameraSupport(): Support {
  if (!window.isSecureContext) return "insecure";
  if (typeof navigator.mediaDevices?.getUserMedia !== "function") return "unsupported";
  return "ok";
}

/** getUserMedia's error, read for the slot. */
function stateForCameraError(error: unknown): CameraState {
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "no-camera";
  if (name === "TimeoutError") return "no-start";
  return "busy";
}

/** A track that can switch a torch on (Android Chrome with a flash). */
function hasTorch(track: MediaStreamTrack): boolean {
  if (typeof track.getCapabilities !== "function") return false;
  const capabilities: object = track.getCapabilities();
  return "torch" in capabilities && capabilities.torch === true;
}

function stopTracks(media: MediaStream): void {
  media.getTracks().forEach((track) => track.stop());
}

/** Whether any of the slot is on screen (one without a layout counts as on screen). */
function onScreen(slot: HTMLElement | null): boolean {
  if (!slot) return false;
  const { top, bottom } = slot.getBoundingClientRect();
  return bottom >= 0 && top <= window.innerHeight;
}

interface TorchConstraintSet extends MediaTrackConstraintSet {
  torch?: boolean;
}

/** Decode failures in a row before the scanner is treated as broken. */
const MAX_DECODE_FAILURES = 5;

interface Options {
  videoRef: RefObject<HTMLVideoElement | null>;
  /** The scanner slot, for mapping the reticle onto the frame. */
  slotRef: RefObject<HTMLElement | null>;
  /** A QR code was decoded inside the reticle. */
  onDecode: (raw: string) => void;
  /** False while decodes would be ignored anyway (a request in flight, Not verified showing). */
  accepting: boolean;
  /** A result or "Checking…" is over the picture. */
  covered: boolean;
}

/**
 * The rear camera and the decode loop: started only by a tap, about eight
 * decodes a second, screen kept awake while live, and stopped (Paused)
 * whenever the page is hidden. If the picture or the reader silently stops
 * while live, it restarts itself once, then shows the problem ("stalled"). A
 * camera the phone has only interrupted (a call) shows it too, and goes on by
 * itself when the phone gives the camera back.
 */
export function useCamera({ videoRef, slotRef, onDecode, accepting, covered }: Options) {
  const support = useSyncExternalStore(noSubscribe, cameraSupport, (): Support => "unknown");
  const [state, setState] = useState<CameraState>("idle");
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const stream = useRef<MediaStream | null>(null);
  const wakeLock = useRef<ScreenWakeLock | null>(null);
  const loopTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopWatch = useRef<() => void>(() => {});
  /** When the scanner last restarted itself. */
  const restartedAt = useRef(-Infinity);
  /** Bumped by every start and stop, so a superseded start or decode does nothing. */
  const generation = useRef(0);
  const stateRef = useRef<CameraState>("idle");
  const torchRef = useRef(false);
  /** Ends the wait for an interrupted camera to come back. */
  const stopWaiting = useRef<() => void>(() => {});
  const acceptingRef = useRef(accepting);
  const coveredRef = useRef(covered);
  const onDecodeRef = useRef(onDecode);
  useEffect(() => {
    acceptingRef.current = accepting;
    coveredRef.current = covered;
    onDecodeRef.current = onDecode;
  }, [accepting, covered, onDecode]);

  const update = useCallback((next: CameraState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const updateTorch = useCallback((on: boolean) => {
    torchRef.current = on;
    setTorchOn(on);
  }, []);

  /** Stops the loop, the watch and the wake lock, but not the stream. */
  const suspend = useCallback(() => {
    generation.current += 1;
    clearTimeout(loopTimer.current);
    stopWatch.current();
    stopWaiting.current();
    void wakeLock.current?.release();
    wakeLock.current = null;
  }, []);

  /** Stops everything, the stream too. */
  const release = useCallback(() => {
    suspend();
    if (stream.current) stopTracks(stream.current);
    stream.current = null;
    const video = videoRef.current;
    if (video) video.srcObject = null;
    setTorchAvailable(false);
    updateTorch(false);
  }, [suspend, updateTorch, videoRef]);

  /** Switches this track's torch, unless the camera has changed meanwhile. */
  const switchTorch = useCallback(
    async (track: MediaStreamTrack, on: boolean) => {
      const torch: TorchConstraintSet = { torch: on };
      const current = () => stream.current?.getVideoTracks()[0] === track;
      try {
        await track.applyConstraints({ advanced: [torch] });
        if (current()) updateTorch(on);
      } catch {
        if (!current()) return;
        setTorchAvailable(false);
        updateTorch(false);
      }
    },
    [updateTorch],
  );

  const runLoop = useCallback(
    (detector: QrDetector, mine: number, onStall: (stall: CameraStall) => void) => {
      let failures = 0;
      let decodes = 0;
      /** The decode under way, or 0. */
      let decoding = 0;
      const tick = async () => {
        if (generation.current !== mine) return;
        const video = videoRef.current;
        if (acceptingRef.current && video && video.readyState >= 2 && video.videoWidth > 0) {
          try {
            decodes += 1;
            decoding = decodes;
            const codes = await detector.detect(video);
            decoding = 0;
            failures = 0;
            if (generation.current !== mine) return;
            const slot = slotRef.current?.getBoundingClientRect();
            const reticle = reticleInVideo(
              { width: video.videoWidth, height: video.videoHeight },
              { width: slot?.width ?? 0, height: slot?.height ?? 0 },
            );
            const hit = codes.find((code) => isInsideReticle(code.boundingBox, reticle));
            if (hit) onDecodeRef.current(hit.rawValue);
          } catch {
            decoding = 0;
            failures += 1;
            if (failures >= MAX_DECODE_FAILURES && generation.current === mine) {
              dropQrDetector(detector);
              release();
              update("load-failed");
              return;
            }
          }
        }
        if (generation.current === mine) loopTimer.current = setTimeout(tick, DOOR_TIMING.decodeIntervalMs);
      };
      loopTimer.current = setTimeout(tick, DOOR_TIMING.decodeIntervalMs);
      const video = videoRef.current;
      if (!video) return;
      stopWatch.current = watchCamera({
        video,
        track: stream.current?.getVideoTracks()[0],
        inView: () => !coveredRef.current && onScreen(slotRef.current),
        decoding: () => decoding,
        onStall,
      });
    },
    [release, slotRef, update, videoRef],
  );

  /** One start, by a tap or (`auto`) the scanner itself after a stall. */
  const begin = useCallback(async function begin(auto: boolean): Promise<CameraState> {
    const relight = auto && torchRef.current;
    release();
    const mine = generation.current;
    update("starting");
    const detectorLoad = loadQrDetector();
    // Handled below; this stops an unhandled rejection if the camera fails first.
    detectorLoad.catch(() => undefined);

    let media: MediaStream;
    let request: Promise<MediaStream> | undefined;
    try {
      request = navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      media = await within(request, DOOR_TIMING.cameraStartTimeoutMs);
    } catch (error) {
      // Given up on: if the camera does come on later, turn it off.
      request?.then(stopTracks, () => undefined);
      if (generation.current !== mine) return stateRef.current;
      // A browser may refuse the camera only because nobody tapped, so a failed restart offers the tap.
      const next = auto ? "stalled" : stateForCameraError(error);
      update(next);
      return next;
    }
    if (generation.current !== mine) {
      stopTracks(media);
      return stateRef.current;
    }
    stream.current = media;

    let detector: QrDetector;
    try {
      detector = await detectorLoad;
    } catch {
      if (generation.current !== mine) return stateRef.current;
      release();
      update("load-failed");
      return "load-failed";
    }
    if (generation.current !== mine) return stateRef.current;
    if (document.visibilityState === "hidden") {
      release();
      update("paused");
      return "paused";
    }

    const video = videoRef.current;
    if (video) {
      video.srcObject = media;
      try {
        await within(video.play(), DOOR_TIMING.videoPlayTimeoutMs);
      } catch {
        // autoPlay + muted + playsInline normally covers this; if no picture ever comes, the watch says so.
      }
    }
    if (generation.current !== mine) return stateRef.current;
    const track = media.getVideoTracks()[0];
    const torch = track ? hasTorch(track) : false;
    setTorchAvailable(torch);
    if (track && torch && relight) void switchTorch(track, true);
    scan(mine);
    return "live";

    function scan(run: number) {
      update("live");
      void requestScreenWakeLock().then((lock) => {
        if (generation.current === run) wakeLock.current = lock;
        else void lock?.release();
      });
      runLoop(detector, run, (stall) => onStall(run, stall));
    }

    function onStall(run: number, stall: CameraStall) {
      if (generation.current !== run) return;
      if (stall === "reader") dropQrDetector(detector);
      // The phone has taken the camera for now (a call): asking for it again would only fail, or end the wait.
      if (stall === "picture" && track?.muted && track.readyState === "live") return waitForCamera(track);
      const now = Date.now();
      if (now - restartedAt.current >= DOOR_TIMING.autoRestartEveryMs) {
        restartedAt.current = now;
        void begin(true);
        return;
      }
      release();
      update("stalled");
    }

    function waitForCamera(interrupted: MediaStreamTrack) {
      suspend();
      const run = generation.current;
      const onBack = () => {
        if (generation.current !== run) return;
        stopWaiting.current();
        videoRef.current?.play().catch(() => undefined);
        scan(run);
      };
      interrupted.addEventListener("unmute", onBack);
      stopWaiting.current = () => interrupted.removeEventListener("unmute", onBack);
      update("stalled");
    }
  }, [release, runLoop, suspend, switchTorch, update, videoRef]);

  /** Start (or resume, or try again). Resolves once live or in an error state. */
  const start = useCallback(() => begin(false), [begin]);

  /** The person turned the camera off. */
  const stop = useCallback(() => {
    release();
    update("stopped");
  }, [release, update]);

  const toggleTorch = useCallback(async () => {
    const track = stream.current?.getVideoTracks()[0];
    if (track) await switchTorch(track, !torchRef.current);
  }, [switchTorch]);

  // Leaving the page (another app, the lock screen, another tab) stops the camera.
  useEffect(() => {
    function onVisibility() {
      if (document.visibilityState !== "hidden") return;
      const interrupted = stateRef.current === "stalled" && stream.current !== null;
      if (stateRef.current === "live" || stateRef.current === "starting" || interrupted) {
        release();
        update("paused");
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [release, update]);

  useEffect(() => release, [release]);

  const shown: CameraState = support === "insecure" || support === "unsupported" ? support : state;
  return { state: shown, start, stop, torchAvailable, torchOn, toggleTorch };
}
