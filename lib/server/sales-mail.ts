import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isPlainEmailAddress } from "./email-address";

/**
 * Reading the team's Gmail for the sales tracker (docs/architecture.md,
 * "Sales tracker: Gmail"). Server only, and read-only: the one permission
 * asked for is gmail.readonly, so nothing here can send, change or delete an
 * email. Google's refresh token is encrypted before it's stored, bound to its
 * mailbox. Never log an address, a subject, any text, a token or Google's
 * error bodies: errors carry a fixed reason only (SalesMailError).
 */
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const TIMEOUT_MS = 8_000;
/** How long an admin has to finish on Google's page. */
const STATE_TTL_MS = 10 * 60_000;
/** Longest email text read: what a reply says is at its top. */
export const MAX_MAIL_TEXT = 4_000;

/** `revoked`: Google no longer accepts the mailbox's token, so it must be linked again. */
export class SalesMailError extends Error {
  constructor(readonly reason: string, readonly revoked = false) {
    super(`Gmail unavailable (${reason})`);
    this.name = "SalesMailError";
  }
}

export interface MailSummary {
  id: string;
  /** The Message-ID header, hashed: the same email has it in every mailbox. */
  key: string;
  at: Date;
  /** Sent from this mailbox. */
  sent: boolean;
  from: string;
  /** To, Cc and Bcc, lower case. */
  to: string[];
  /** The first To address's display name. */
  toName: string;
  subject: string;
  snippet: string;
  automatic: boolean;
  /** The addresses a bounce says it couldn't reach. */
  failed: string[];
}

export interface Mailbox {
  /** Ids of the emails a Gmail search finds, newest first, at most `max`. */
  search(query: string, max: number): Promise<string[]>;
  /** Headers only, or null when the email is gone or a draft. */
  summary(id: string): Promise<MailSummary | null>;
  /** The email's own words, without the quoted conversation, at most MAX_MAIL_TEXT. Null when it's gone. */
  text(id: string): Promise<string | null>;
}

export interface SalesMail {
  /** Google's page for this admin to allow reading, and nothing else. */
  authUrl(adminId: string, redirectUri: string): string;
  /** After Google's page: the mailbox's address and its encrypted token. Null when the link wasn't this admin's, or is too old. */
  connect(adminId: string, code: string, state: string, redirectUri: string): Promise<{ email: string; token: string } | null>;
  open(email: string, encryptedToken: string): Promise<Mailbox>;
  /** An address as a keyed hash, to recognise it without keeping it. */
  hash(address: string): string;
  /** Takes back Google's permission. Best effort: false when Google couldn't be asked. */
  revoke(email: string, encryptedToken: string): Promise<boolean>;
}

type Fetch = typeof fetch;

/** Off (undefined) unless all three are set and the key is 32 bytes. */
export function createSalesMail(env: Readonly<Record<string, string | undefined>>, fetchImpl: Fetch = fetch): SalesMail | undefined {
  const clientId = env.SALES_GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.SALES_GOOGLE_CLIENT_SECRET?.trim();
  const keyText = env.SALES_MAIL_KEY?.trim();
  if (!clientId || !clientSecret || !keyText) return undefined;
  const master = Buffer.from(keyText, "base64");
  if (master.length !== 32) {
    console.error("SALES_MAIL_KEY isn't 32 bytes in base64: the sales tracker's Gmail link is off.");
    return undefined;
  }
  const derive = (use: string) => createHmac("sha256", master).update(`sales-mail:${use}`).digest();
  const [tokenKey, stateKey, verifierKey, addressKey] = [derive("token"), derive("state"), derive("verifier"), derive("address")];

  const seal = (email: string, token: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", tokenKey, iv);
    cipher.setAAD(Buffer.from(email));
    const sealed = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
    return ["v1", ...[iv, cipher.getAuthTag(), sealed].map((part) => part.toString("base64url"))].join(".");
  };
  const unseal = (email: string, sealed: string) => {
    try {
      const [version, iv, tag, data] = sealed.split(".");
      if (version !== "v1") throw new Error();
      const decipher = createDecipheriv("aes-256-gcm", tokenKey, Buffer.from(iv, "base64url"), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(email));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
    } catch {
      // The key was changed: the mailbox has to be linked again.
      throw new SalesMailError("token_unreadable", true);
    }
  };

  const sign = (adminId: string, body: string) => createHmac("sha256", stateKey).update(`${adminId}\n${body}`).digest("base64url");
  // PKCE without storing anything: the verifier follows from the state and a key only the server has.
  const verifierOf = (state: string) => createHmac("sha256", verifierKey).update(state).digest("base64url");
  const stateIsGood = (adminId: string, state: string) => {
    const [nonce, expires, signature, ...rest] = state.split(".");
    if (!nonce || !signature || rest.length > 0 || !/^\d{13}$/.test(expires ?? "") || Number(expires) < Date.now()) return false;
    const [given, right] = [Buffer.from(signature), Buffer.from(sign(adminId, `${nonce}.${expires}`))];
    return given.length === right.length && timingSafeEqual(given, right);
  };

  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "error" });
    } catch (err) {
      throw new SalesMailError(err instanceof Error && err.name === "TimeoutError" ? "timeout" : "network");
    }
  }
  const readJson = async (res: Response): Promise<Record<string, unknown>> => {
    const body: unknown = await res.json().catch(() => null);
    if (typeof body !== "object" || body === null) throw new SalesMailError("bad_response");
    return body as Record<string, unknown>;
  };

  async function tokenRequest(fields: Record<string, string>): Promise<Record<string, unknown>> {
    const res = await send("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId!, client_secret: clientSecret!, ...fields }).toString(),
    });
    const body = await readJson(res);
    if (!res.ok) throw new SalesMailError(`token_${res.status}`, body.error === "invalid_grant");
    if (typeof body.access_token !== "string") throw new SalesMailError("bad_response");
    return body;
  }

  async function gmail(path: string, accessToken: string): Promise<Record<string, unknown> | null> {
    const res = await send(`${GMAIL}${path}`, { headers: { authorization: `Bearer ${accessToken}` } });
    if (res.ok) return readJson(res);
    await res.body?.cancel().catch(() => {});
    if (res.status === 404) return null;
    throw new SalesMailError(`http_${res.status}`, res.status === 401);
  }

  return {
    authUrl(adminId, redirectUri) {
      const body = `${randomBytes(16).toString("base64url")}.${Date.now() + STATE_TTL_MS}`;
      const state = `${body}.${sign(adminId, body)}`;
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: GMAIL_SCOPE,
        // A refresh token, every time.
        access_type: "offline",
        prompt: "consent select_account",
        state,
        code_challenge: createHash("sha256").update(verifierOf(state)).digest("base64url"),
        code_challenge_method: "S256",
      }).toString();
      return url.toString();
    },
    async connect(adminId, code, state, redirectUri) {
      if (!stateIsGood(adminId, state)) return null;
      const tokens = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifierOf(state) });
      const granted = typeof tokens.scope === "string" ? tokens.scope.split(" ") : [];
      if (typeof tokens.refresh_token !== "string" || !granted.includes(GMAIL_SCOPE)) throw new SalesMailError("not_granted");
      const profile = await gmail("/profile", tokens.access_token as string);
      const email = typeof profile?.emailAddress === "string" ? profile.emailAddress.toLowerCase() : "";
      if (!isPlainEmailAddress(email)) throw new SalesMailError("bad_response");
      return { email, token: seal(email, tokens.refresh_token) };
    },
    async open(email, encryptedToken) {
      const tokens = await tokenRequest({ grant_type: "refresh_token", refresh_token: unseal(email, encryptedToken) });
      return createMailbox((path) => gmail(path, tokens.access_token as string));
    },
    hash: (address) => createHmac("sha256", addressKey).update(address).digest("hex"),
    async revoke(email, encryptedToken) {
      try {
        const res = await send("https://oauth2.googleapis.com/revoke", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: unseal(email, encryptedToken) }).toString(),
        });
        await res.body?.cancel().catch(() => {});
        // 400: it had already been taken back.
        return res.ok || res.status === 400;
      } catch {
        return false;
      }
    },
  };
}

const HEADERS = ["From", "To", "Cc", "Bcc", "Subject", "Message-ID", "Auto-Submitted", "X-Autoreply", "X-Failed-Recipients"];
const ADDRESS = /[^\s<>"'(),;:@]+@[^\s<>"'(),;:@]+/g;

/** The plain addresses in a From, To or Cc header, lower case. */
export function addressesIn(header: string): string[] {
  // Quoted display names out first: one can hold an address that isn't the sender's.
  const found = header.replace(/"(?:[^"\\]|\\.)*"/g, "").match(ADDRESS) ?? [];
  return [...new Set(found.map((address) => address.toLowerCase()).filter(isPlainEmailAddress))];
}

/** The one address an email is from: the last in angle brackets, so a name written as an address isn't taken for it. */
function senderOf(header: string): string {
  const bracketed = [...header.replace(/"(?:[^"\\]|\\.)*"/g, "").matchAll(/<([^<>]*)>/g)].at(-1)?.[1];
  return addressesIn(bracketed ?? header)[0] ?? "";
}

const clean = (text: string, max: number) =>
  text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function createMailbox(get: (path: string) => Promise<Record<string, unknown> | null>): Mailbox {
  return {
    async search(query, max) {
      const ids: string[] = [];
      let pageToken = "";
      do {
        const params = new URLSearchParams({ q: query, maxResults: String(Math.min(500, max - ids.length)) });
        if (pageToken) params.set("pageToken", pageToken);
        const page = await get(`/messages?${params}`);
        for (const item of Array.isArray(page?.messages) ? page.messages : []) {
          const id = (item as { id?: unknown } | null)?.id;
          if (typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id)) ids.push(id);
        }
        pageToken = typeof page?.nextPageToken === "string" ? page.nextPageToken : "";
      } while (pageToken && ids.length < max);
      return ids.slice(0, max);
    },
    async summary(id) {
      const params = new URLSearchParams({ format: "metadata" });
      for (const name of HEADERS) params.append("metadataHeaders", name);
      const mail = await get(`/messages/${encodeURIComponent(id)}?${params}`);
      const labels = Array.isArray(mail?.labelIds) ? mail.labelIds : [];
      const at = new Date(Number(mail?.internalDate));
      if (!mail || labels.includes("DRAFT") || Number.isNaN(at.getTime())) return null;
      const headers = new Map<string, string>();
      const list = (mail.payload as { headers?: unknown } | undefined)?.headers;
      for (const header of Array.isArray(list) ? (list as { name?: unknown; value?: unknown }[]) : []) {
        if (typeof header?.name === "string" && typeof header.value === "string") headers.set(header.name.toLowerCase(), header.value);
      }
      const value = (name: string) => headers.get(name) ?? "";
      const to = value("to");
      const autoSubmitted = value("auto-submitted").trim().toLowerCase();
      return {
        id,
        key: createHash("sha256").update(value("message-id").trim() || `gmail:${id}`).digest("hex"),
        at,
        sent: labels.includes("SENT"),
        from: senderOf(value("from")),
        to: [...new Set([...addressesIn(to), ...addressesIn(value("cc")), ...addressesIn(value("bcc"))])],
        toName: clean(/^\s*"?([^"<@,]*?)"?\s*</.exec(to)?.[1] ?? "", 200),
        subject: clean(value("subject"), 300),
        snippet: clean(typeof mail.snippet === "string" ? mail.snippet : "", 300),
        automatic: (autoSubmitted !== "" && !autoSubmitted.startsWith("no")) || headers.has("x-autoreply"),
        failed: addressesIn(value("x-failed-recipients")),
      };
    },
    async text(id) {
      const mail = await get(`/messages/${encodeURIComponent(id)}?format=full`);
      return mail ? ownWords(bodyOf(mail.payload)) : null;
    },
  };
}

interface Part {
  mimeType?: unknown;
  filename?: unknown;
  body?: { data?: unknown };
  parts?: unknown;
}

/** An email's text: its plain version, else its HTML one with the markup out. Attachments are never read. */
function bodyOf(payload: unknown): string {
  const found: { plain?: string; html?: string } = {};
  const walk = (value: unknown, depth: number) => {
    const part = value as Part | null;
    if (!part || depth > 10) return;
    if (!part.filename && typeof part.body?.data === "string") {
      const text = Buffer.from(part.body.data, "base64url").toString("utf8").slice(0, 200_000);
      if (part.mimeType === "text/plain") found.plain ??= text;
      else if (part.mimeType === "text/html") found.html ??= text;
    }
    if (Array.isArray(part.parts)) for (const child of part.parts) walk(child, depth + 1);
  };
  walk(payload, 0);
  if (found.plain?.trim()) return found.plain;
  return (found.html ?? "")
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<blockquote[\s\S]*/i, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/tr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&");
}

/** What the sender wrote themselves: without the email they're answering. */
export function ownWords(text: string): string {
  const lines: string[] = [];
  const all = text.replace(/\r/g, "").split("\n");
  for (const [i, line] of all.entries()) {
    if (/^\s*>/.test(line) || /^\s*-{2,}\s*(original|forwarded) message/i.test(line)) break;
    // "On Tue, 5 Jan 2027 at 7:00 pm, Kome <…> wrote:", on one line or two.
    if (/^\s*On .{5,200}$/.test(line) && (/wrote:\s*$/.test(line) || /^(?!\s*>).*wrote:\s*$/.test(all[i + 1] ?? ""))) break;
    lines.push(line);
  }
  return lines.join("\n").replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*/g, "\n\n").trim().slice(0, MAX_MAIL_TEXT);
}
