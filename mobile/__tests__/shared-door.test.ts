import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * src/shared/index.ts is the app's only door to the web's code: it imports only the files in
 * shared-modules.json, and the types-only ones for their types alone. (ESLint keeps every other file from
 * importing `@/…`; the web's tests/shared-with-mobile.test.ts keeps the shared files themselves clean.)
 */
const mobile = path.resolve(__dirname, "..");
const manifest = JSON.parse(readFileSync(path.join(mobile, "shared-modules.json"), "utf8")) as { modules: string[]; typeOnly: string[] };
const door = readFileSync(path.join(mobile, "src/shared/index.ts"), "utf8");

/** Each `import … from` / `export … from` statement, with whether it's type-only. */
const statements = [...door.matchAll(/^(import|export)\s+(type\s+)?\{([^}]*)\}\s+from\s+"([^"]+)";/gm)].map((m) => ({
  typeOnly: Boolean(m[2]) || (m[3] ?? "").split(",").every((name) => name.trim() === "" || name.trim().startsWith("type ")),
  specifier: m[4] ?? "",
}));

describe("the shared door", () => {
  it("imports only listed web files", () => {
    expect(statements.length).toBeGreaterThan(0);
    // Every import or export statement in the file was understood by the pattern above.
    expect(door.match(/\bfrom\s+"/g)).toHaveLength(statements.length);
    for (const { specifier } of statements) {
      expect(specifier).toMatch(/^@\//);
      expect(manifest.modules).toContain(`${specifier.slice(2)}.ts`);
    }
  });

  it("takes only types from the types-only files", () => {
    for (const { specifier, typeOnly } of statements) {
      if (manifest.typeOnly.includes(`${specifier.slice(2)}.ts`)) expect({ specifier, typeOnly }).toEqual({ specifier, typeOnly: true });
    }
  });

  it("is the only app file that names the web's code", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name);
        return statSync(full).isDirectory() ? files(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
      });
    const offenders = files(path.join(mobile, "src"))
      .filter((file) => !file.endsWith(path.join("src", "shared", "index.ts")))
      .filter((file) => /from\s+"@\/|require\("@\//.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(mobile, file));
    expect(offenders).toEqual([]);
  });
});
