import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** scripts/scan-bundle.mjs on a made-up export holding `code`: its exit code and what it printed. */
function scan(code: string): { status: number; output: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "scan-bundle-"));
  try {
    mkdirSync(path.join(dir, "_expo"));
    writeFileSync(path.join(dir, "_expo", "entry.js"), code);
    const output = execFileSync(process.execPath, [path.resolve(__dirname, "../scripts/scan-bundle.mjs"), dir], { encoding: "utf8", stdio: "pipe" });
    return { status: 0, output };
  } catch (error) {
    const failed = error as { status: number; stderr: string };
    return { status: failed.status, output: failed.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Every key-like value is put together at run time, so none sits in this file as a literal.
const join = (...parts: string[]) => parts.join("");
const jwt = (payload: object) =>
  ["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", Buffer.from(JSON.stringify(payload)).toString("base64url"), "c2lnbmF0dXJl"].join(".");

describe("the bundle scan", () => {
  it("passes a bundle with only public values and libraries' own prefixes", () => {
    const clean = `var a=e.startsWith("${join("sb_", "secret_")}")?1:"network_";var k="sb_publishable_abc";var t="${jwt({ role: "anon" })}";`;
    expect(scan(clean)).toMatchObject({ status: 0 });
  });

  it("passes a Mapbox public token and a URL with no password", () => {
    expect(scan(`var m="${join("pk", ".eyJ1IjoiYSJ9", ".Abc123")}",u="https://user@host.example/",v="https://host.example:8443/";`)).toMatchObject({
      status: 0,
    });
  });

  it("passes Google OAuth client IDs, Google's bare secret prefix and other JWT audiences", () => {
    const ids = `var w="123456789012-webclient0abc.apps.googleusercontent.com",i="com.googleusercontent.apps.123456789012-iosclient0def";`;
    const prefix = `var p="${join("GOC", "SPX-")}";`;
    const other = `var t="${jwt({ aud: "authenticated", role: "anon" })}";`;
    expect(scan(ids + prefix + other)).toMatchObject({ status: 0 });
  });

  it("passes an EC public key and ordinary base64", () => {
    // P-256 SPKI (a public key) shares the curve's OID with a .p8 key, at another offset; "LS0t" alone is "---".
    const publicKey = join("MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE", "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789");
    expect(scan(`var k="${publicKey}",d="LS0tCg==",b="SGVsbG8gd29ybGQ=";`)).toMatchObject({ status: 0 });
  });

  it("passes supabase-js's own bare prefix, however it's quoted", () => {
    const prefix = join("sb_", "secret_");
    expect(scan(`var a=h("${prefix}"),b='${prefix}',c=\`${prefix}\`;`)).toMatchObject({ status: 0 });
  });

  it.each([
    ["Supabase secret key", join("sb_", "secret_", "Abc123def")],
    // base64url: a key can start with "-" or "_" after the prefix.
    ["Supabase secret key", join("sb_", "secret_", "-Abc123def")],
    ["Supabase secret key", join("sb_", "secret_", "_Abc123def")],
    ["Stripe secret key", join("sk_", "live_", "Abc123")],
    ["Stripe restricted key", join("rk_", "test_", "Abc123")],
    ["Stripe webhook secret", join("wh", "sec_", "Abc123")],
    ["PEM block", join("-----", "BEGIN PRIVATE KEY", "-----")],
    ["URL with a password", join("postgres", "://admin:", "hunter2@db.example:5432/app")],
    ["URL with a password", join("https", "://admin:", "hunter2@api.example/")],
    ["Mapbox secret token", join("sk", ".eyJ1IjoiYSJ9", ".Abc123")],
    ["Google API key", join("AI", "za", "Sy0123456789abcdefghijklmnopqrstuvw")],
    ["Supabase service_role JWT", jwt({ iss: "supabase", role: "service_role" })],
    ["Google OAuth client secret", join("GOC", "SPX-", "Abc123def")],
    // An Apple .p8 key's body without its PEM lines (both P-256 PKCS#8 forms), and a PEM block in base64.
    ["EC private key's base64 body", join("MIGTAgEAMBMG", "ByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg")],
    ["EC private key's base64 body", join("MIGHAgEAMBMG", "ByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg")],
    ["Base64-encoded PEM block", join("LS0tLS1CRUdJ", "TiBQUklWQVRFIEtFWS0tLS0t")],
    ["Sign in with Apple client secret JWT", jwt({ iss: "TEAMID1234", sub: "au.com.sheltuh.web", aud: "https://appleid.apple.com" })],
    ["Sign in with Apple client secret JWT", jwt({ iss: "TEAMID1234", sub: "au.com.sheltuh.app", aud: ["https://appleid.apple.com"] })],
  ])("fails on a %s", (name, value) => {
    const result = scan(`var x="${value}";`);
    expect(result.status).toBe(1);
    expect(result.output).toContain(name);
  });
});
