import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Cipher, KeyStore } from "~/auth/encrypted-storage";
import { createDoorStore, type SqlDb } from "~/door/offline/store";

/**
 * The Offline door store's real pieces for Jest: SQLite (Node's own, in memory) and AES-256-GCM (Node's crypto, in
 * expo-crypto's combined layout: 12-byte nonce, ciphertext, 16-byte tag), so the SQL and the encryption that run
 * here are the ones that run on the phone. Node's cipher is synchronous, so the tests' fake clocks stay in step.
 */
export const nodeCipher: Cipher = {
  async generateKey() {
    return randomBytes(32).toString("base64");
  },
  async seal(plaintext, key, additionalData) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), iv);
    cipher.setAAD(additionalData);
    const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64");
  },
  async open(sealed, key, additionalData) {
    const bytes = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64"), bytes.subarray(0, 12));
    decipher.setAAD(additionalData);
    decipher.setAuthTag(bytes.subarray(bytes.length - 16));
    return new Uint8Array(Buffer.concat([decipher.update(bytes.subarray(12, bytes.length - 16)), decipher.final()]));
  },
};

export function sqliteDb(): SqlDb & { raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  return {
    raw,
    async exec(sql) {
      raw.exec(sql);
    },
    async run(sql, params) {
      const { changes, lastInsertRowid } = raw.prepare(sql).run(...(params as SQLInputValue[]));
      return { changes: Number(changes), lastInsertRowId: Number(lastInsertRowid) };
    },
    async all<T>(sql: string, params: (string | number | null)[]) {
      return raw.prepare(sql).all(...(params as SQLInputValue[])) as T[];
    },
  };
}

export function memoryKeys(): KeyStore & { value: string | null } {
  const store = {
    value: null as string | null,
    get: async () => store.value,
    set: async (key: string) => {
      store.value = key;
    },
    remove: async () => {
      store.value = null;
    },
  };
  return store;
}

/** A store over fresh in-memory SQLite and keys; `nextRun` is the same data in a later run of the app. */
export function testStore(now: () => number = Date.now) {
  const db = sqliteDb();
  const keys = memoryKeys();
  const marker = memoryKeys();
  const nextRun = () => createDoorStore({ db, keys, wipeMarker: marker, cipher: nodeCipher, now });
  return { db, keys, marker, nextRun, store: nextRun() };
}
