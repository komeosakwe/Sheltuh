import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import { aesGcm, keychainItem } from "~/auth/device-storage";
import { createDoorStore, type DoorStore, type SqlDb } from "./store";

/** The keychain item holding the Offline door's key (AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, as the session's). */
const KEY_NAME = "sheltuh.door-key.v1";
/** Set while a wipe hasn't finished, so the next claim finishes it (src/door/offline/store.ts). */
const WIPE_MARKER = "sheltuh.door-wipe-pending.v1";
/** In the app's own sandbox (expo-sqlite's default directory), never shared storage. */
const DATABASE = "door.db";

function expoSqlDb(): SqlDb {
  let db: Promise<SQLiteDatabase> | null = null;
  const handle = () => {
    db ??= openDatabaseAsync(DATABASE).catch((error: unknown) => {
      db = null;
      throw error;
    });
    return db;
  };
  return {
    async exec(sql) {
      await (await handle()).execAsync(sql);
    },
    async run(sql, params) {
      const { changes, lastInsertRowId } = await (await handle()).runAsync(sql, params);
      return { changes, lastInsertRowId };
    },
    async all<T>(sql: string, params: (string | number | null)[]) {
      return (await handle()).getAllAsync<T>(sql, params);
    },
  };
}

let store: DoorStore | undefined;

/** The phone's Offline door store (one per app run). */
export function deviceDoorStore(): DoorStore {
  store ??= createDoorStore({ db: expoSqlDb(), keys: keychainItem(KEY_NAME), wipeMarker: keychainItem(WIPE_MARKER), cipher: aesGcm });
  return store;
}
