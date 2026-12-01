import { randomUUID } from "expo-crypto";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";
import { checkInTicket } from "~/api/check-ins";
import { ApiError, type ApiClient } from "~/api/client";
import type { CheckInResult, DoorScan } from "~/shared";
import { toneOf, type AppDoorResult } from "./door-result";
import { announcementFor } from "./door-words";
import { buzzFor } from "./feedback";
import type { OfflineDoor } from "./offline/offline-door";
import { DEFAULT_RETRY_AFTER_MS } from "./offline/sync";
import type { EventDoorLog } from "./offline/queue";
import { ScanMachine, type ScanSnapshot } from "./scan-machine";

interface Options {
  api: ApiClient | null;
  eventId: string;
  /** The account's Offline door and this event's log, once open (null until then, or when unavailable). */
  door: OfflineDoor | null;
  log: EventDoorLog | null;
  vibrate: boolean;
  /** The event's zone, for spoken times. */
  timeZone: string;
  /** Every server answer: the counters' local +1 and refresh. */
  onServerResult: (result: CheckInResult) => void;
}

const IDLE: ScanSnapshot = { display: { kind: "none" }, inFlight: false, paused: false };
const noSubscribe = () => () => undefined;

/**
 * The scan machine (src/door/scan-machine.ts) for one event's door, bound to the phone: request ids from
 * expo-crypto (Hermes has no crypto.randomUUID), haptics and VoiceOver for each result, the Offline door's guard
 * and queue, and live scans held ahead of the sync.
 */
export function useDoorScanner({ api, eventId, door, log, vibrate, timeZone, onServerResult }: Options) {
  const current = useRef({ door, log, vibrate, timeZone, onServerResult });
  useEffect(() => {
    current.current = { door, log, vibrate, timeZone, onServerResult };
  }, [door, log, vibrate, timeZone, onServerResult]);

  const [machine, setMachine] = useState<ScanMachine | null>(null);
  useEffect(() => {
    if (!api) return;
    const created = new ScanMachine({
      newRequestId: randomUUID,
      send: async (scan: DoorScan, signal: AbortSignal) => {
        const offlineDoor = current.current.door;
        offlineDoor?.noteLive(true);
        try {
          return await checkInTicket(api, eventId, scan, signal);
        } catch (error) {
          // Over the account's allowance: replays wait too, as long as Sheltüh asked, so live scans get it back.
          if (error instanceof ApiError && error.status === 429) offlineDoor?.noteRateLimited(error.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS);
          throw error;
        } finally {
          offlineDoor?.noteLive(false);
        }
      },
      onResultShown: (result: AppDoorResult) => {
        if (current.current.vibrate) buzzFor(toneOf(result));
        AccessibilityInfo.announceForAccessibility(announcementFor(result, current.current.timeZone));
      },
      onServerResult: (scan, result) => {
        current.current.onServerResult(result);
        // The guard's record of it (only while the Offline door is on). If this phone can't save it, the guard
        // simply won't know this code offline: the scan itself is already answered.
        void current.current.log?.recordAnswer(scan, result, Date.now()).catch(() => undefined);
      },
      offline: {
        enabled: () => current.current.log?.enabled() ?? false,
        sighting: (code) => current.current.log?.sighting(code) ?? null,
        hasRoom: () => current.current.log?.hasRoom() ?? false,
        enqueue: (scan, decidedAt) => {
          const { door: offlineDoor, log: eventLog } = current.current;
          if (!offlineDoor || !eventLog) return Promise.reject(new Error("The offline door isn’t ready."));
          return offlineDoor.hooksFor(eventLog).enqueue(scan, decidedAt);
        },
      },
    });
    setMachine(created);
    return () => {
      created.dispose();
      setMachine((m) => (m === created ? null : m));
    };
  }, [api, eventId]);

  const snapshot = useSyncExternalStore(machine?.subscribe ?? noSubscribe, machine?.getSnapshot ?? (() => IDLE));
  return { machine, snapshot };
}
