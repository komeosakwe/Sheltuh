import { useCallback, useEffect, useRef, useState } from "react";
import { DOOR_TIMING } from "~/shared";

/** The camera hasn't said it's ready after this long: it isn't starting. Old phones take a few seconds. */
export const CAMERA_START_TIMEOUT_MS = 10_000;
/**
 * The camera stays out of the tree at least this long between two runs. On Android both runs share one CameraX
 * provider and the old view unbinds everything as it goes, so a new view mounted at once could lose its camera.
 */
export const CAMERA_RESTART_GAP_MS = 500;
/** No code of any kind read for this long: said under the camera, beside Restart camera. */
export const CAMERA_QUIET_MS = 60_000;
const QUIET_CHECK_MS = 5000;

/**
 * Why the camera isn't running: `mount` (it refused to start), `no-start` (it never said it was ready) or
 * `stopped` (it was running, then said it wasn't).
 */
export type CameraFailure = "mount" | "no-start" | "stopped";

export type CameraStatus =
  /** Turned off by the person at the door. */
  | { kind: "off" }
  /** Between two runs, or waiting for the app to come back: not mounted. */
  | { kind: "waiting" }
  /** Mounted, and not ready yet. */
  | { kind: "starting" }
  /** It said it was ready: the most there is to go on, not proof that it's reading (see useDoorCamera). */
  | { kind: "live" }
  | { kind: "failed"; why: CameraFailure };

const isRunning = (status: CameraStatus) => status.kind === "starting" || status.kind === "live";

/**
 * The door camera's life, so the scanner doesn't look live when it's known not to be (docs/design/check-in.md, "The app").
 *
 * expo-camera reports no frames and no stopped session, only "ready" and "mount error". On iOS "ready" is sent once the
 * session has been asked to start, without checking that it runs, so it doesn't prove the camera is scanning: only a
 * code being read does. It's still required, within a limit, as a camera that never says it certainly isn't. A camera
 * running (or starting) as the app goes away is a new run on the way back: a session the phone interrupted is never
 * trusted to have resumed. One that's off or failed stays so until it's pressed. A camera that stops or won't start is
 * restarted once by itself (at most once in two minutes), then shown as stopped. One that goes quiet while saying
 * nothing can't be told from a door with nobody at it: `quiet` is for saying so, beside a way to restart it.
 */
export function useDoorCamera({ allowed, onRestarting }: { allowed: boolean; onRestarting: () => void }) {
  const [status, setStatus] = useState<CameraStatus>({ kind: "starting" });
  const [quiet, setQuiet] = useState(false);
  const autoRestartedAt = useRef(-Infinity);
  const unmountedAt = useRef(-Infinity);
  const lastRead = useRef(0);

  // The app went to the background (or the permission went): that run is over.
  const [wasAllowed, setWasAllowed] = useState(allowed);
  if (wasAllowed !== allowed) {
    setWasAllowed(allowed);
    if (!allowed && isRunning(status)) setStatus({ kind: "waiting" });
  }

  const mounted = allowed && isRunning(status);
  useEffect(() => {
    if (!mounted) return;
    return () => {
      unmountedAt.current = Date.now();
    };
  }, [mounted]);

  /** It stopped, or never started, by itself: once more, then say so. */
  const failedBySelf = useCallback(
    (why: CameraFailure) => {
      const now = Date.now();
      if (now - autoRestartedAt.current < DOOR_TIMING.autoRestartEveryMs) {
        setStatus({ kind: "failed", why });
        return;
      }
      autoRestartedAt.current = now;
      setStatus({ kind: "waiting" });
      onRestarting();
    },
    [onRestarting],
  );

  const waiting = allowed && status.kind === "waiting";
  useEffect(() => {
    if (!waiting) return;
    const left = Math.max(0, CAMERA_RESTART_GAP_MS - (Date.now() - unmountedAt.current));
    const timer = setTimeout(() => setStatus({ kind: "starting" }), left);
    return () => clearTimeout(timer);
  }, [waiting]);

  const starting = allowed && status.kind === "starting";
  useEffect(() => {
    if (!starting) return;
    const timer = setTimeout(() => failedBySelf("no-start"), CAMERA_START_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [starting, failedBySelf]);

  const live = allowed && status.kind === "live";
  useEffect(() => {
    if (!live) return;
    lastRead.current = Date.now();
    const timer = setInterval(() => setQuiet(Date.now() - lastRead.current >= CAMERA_QUIET_MS), QUIET_CHECK_MS);
    return () => {
      clearInterval(timer);
      setQuiet(false);
    };
  }, [live]);

  // Not proof that it runs (above): `quiet` and Restart camera are there for when it doesn't.
  const onReady = useCallback(() => setStatus((now) => (now.kind === "starting" ? { kind: "live" } : now)), []);

  /** Any code at all, wanted or not: the camera is reading. */
  const onRead = useCallback(() => {
    lastRead.current = Date.now();
    setQuiet(false);
    onReady();
  }, [onReady]);

  const onMountError = () => {
    if (status.kind === "starting") setStatus({ kind: "failed", why: "mount" });
    else if (status.kind === "live") failedBySelf("stopped");
  };

  return {
    status,
    /** Render the camera. */
    mounted,
    live,
    /** Nothing has been read for a while: nobody at the door, or a camera that stopped without saying so. */
    quiet: live && quiet,
    onReady,
    onRead,
    onMountError,
    stop: () => setStatus({ kind: "off" }),
    /** Start camera, Try again, Resume camera and Restart camera: a new run. */
    restart: () => setStatus({ kind: "waiting" }),
  };
}

/** Whether `on` has held for `ms` without a break. */
export function useLasting(on: boolean, ms: number): boolean {
  const [lasted, setLasted] = useState(false);
  if (!on && lasted) setLasted(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setLasted(true), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on && lasted;
}
