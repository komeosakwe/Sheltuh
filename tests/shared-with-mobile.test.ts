import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The web files the native app shares (mobile/shared-modules.json, imported through
 * mobile/src/shared/index.ts and bundled by the app's Metro). Each runs on the phone, so its runtime imports
 * must stay inside the list: never React, Next, Node, server or Supabase code, components, or any package (the
 * app's CI job installs only mobile/'s own). Its type imports may reach other web files (the app type-checks
 * them), but never a package either, for the same reason. The app's own tests check that
 * mobile/src/shared/index.ts imports only these (mobile/__tests__/shared-door.test.ts).
 */
const root = path.resolve(import.meta.dirname, "..");
const manifest = JSON.parse(readFileSync(path.join(root, "mobile/shared-modules.json"), "utf8")) as {
  modules: string[];
  typeOnly: string[];
};
const shared = new Set(manifest.modules);
const typeOnly = new Set(manifest.typeOnly);

const FORBIDDEN = [/^react(-dom)?(\/|$)/, /^next(\/|$|-)/, /^node:/, /^@\/lib\/server(\/|$)/, /^@\/lib\/supabase(\/|$)/, /^@\/components(\/|$)/];

interface Import {
  specifier: string;
  /** Erased when compiled: `import type`, `export type`, or only `type` names. */
  typeOnly: boolean;
}

function importsOf(file: string): Import[] {
  const source = ts.createSourceFile(file, readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
  const found: Import[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const named = clause?.namedBindings;
      const onlyTypes =
        !!clause &&
        (clause.isTypeOnly ||
          (!clause.name && !!named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly)));
      found.push({ specifier: node.moduleSpecifier.text, typeOnly: onlyTypes });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.exportClause;
      const onlyTypes =
        node.isTypeOnly || (!!clause && ts.isNamedExports(clause) && clause.elements.length > 0 && clause.elements.every((e) => e.isTypeOnly));
      found.push({ specifier: node.moduleSpecifier.text, typeOnly: onlyTypes });
    } else if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      if (isDynamicImport || isRequire) found.push({ specifier: node.arguments[0].text, typeOnly: false });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      found.push({ specifier: node.argument.literal.text, typeOnly: true });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** A repo file for an `@/…` or relative specifier, or null for a package. */
function resolve(from: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) base = specifier.slice(2);
  else if (specifier.startsWith(".")) base = path.posix.join(path.posix.dirname(from), specifier);
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    const full = path.join(root, candidate);
    if (existsSync(full) && statSync(full).isFile()) return candidate;
  }
  throw new Error(`${from}: can't resolve ${specifier}`);
}

describe("code shared with the native app", () => {
  it("lists files that exist, once each", () => {
    expect(manifest.modules.length).toBeGreaterThan(0);
    expect(new Set(manifest.modules).size).toBe(manifest.modules.length);
    for (const file of manifest.modules) expect(existsSync(path.join(root, file)), file).toBe(true);
    for (const file of manifest.typeOnly) expect(shared.has(file), file).toBe(true);
  });

  it.each(manifest.modules.filter((file) => !typeOnly.has(file)))("%s imports at runtime only other shared files", (file) => {
    for (const { specifier, typeOnly: erased } of importsOf(file)) {
      if (erased) continue;
      for (const pattern of FORBIDDEN) expect(pattern.test(specifier), `${file} imports ${specifier}`).toBe(false);
      const target = resolve(file, specifier);
      if (target === null) throw new Error(`${file} imports the package ${specifier}`);
      expect(shared.has(target) && !typeOnly.has(target), `${file} imports ${specifier}, which isn't shared to run`).toBe(true);
    }
  });

  it("tells runtime imports from type imports", () => {
    // door-copy.ts stays web-only: it uses the web's API client at runtime. The words it re-exports are shared.
    expect(importsOf("lib/check-in/door-copy.ts")).toContainEqual({ specifier: "@/lib/api/client", typeOnly: false });
    expect(importsOf("lib/check-in/door-words.ts")).toContainEqual({ specifier: "@/lib/api/types", typeOnly: true });
    expect(importsOf("lib/check-in/door-words.ts")).toContainEqual({ specifier: "@/lib/format", typeOnly: false });
    expect(importsOf("lib/check-in/detector.ts")).toContainEqual({ specifier: "barcode-detector/ponyfill", typeOnly: false });
  });

  it("shares checkout's rules without the web's API client", () => {
    // The attempts' rules are shared; the web's set of them (and buyer-email.ts) read the web's ApiError, so stay web-only.
    expect(shared.has("lib/checkout-attempt-runner.ts")).toBe(true);
    expect(importsOf("lib/api/checkout-attempt.ts")).toContainEqual({ specifier: "./client", typeOnly: false });
    expect(shared.has("lib/api/checkout-attempt.ts")).toBe(false);
    expect(importsOf("lib/buyer-email.ts")).toContainEqual({ specifier: "@/lib/api/client", typeOnly: false });
    expect(shared.has("lib/buyer-email.ts")).toBe(false);
    // The pay window comes from the import-free checkout-window.ts, never at runtime from the types-only lib/api/types.ts.
    for (const file of ["lib/checkout-countdown.ts", "lib/checkout-attempt-runner.ts"]) {
      expect(importsOf(file)).toContainEqual({ specifier: "@/lib/checkout-window", typeOnly: false });
      expect(importsOf(file).filter((i) => i.specifier === "@/lib/api/types" && !i.typeOnly)).toEqual([]);
    }
    expect(importsOf("lib/checkout-window.ts")).toEqual([]);
    // The ticket QR's encoder comes along with it.
    expect(importsOf("lib/ticket-qr.ts")).toContainEqual({ specifier: "@/lib/qr/qrcodegen", typeOnly: false });
    expect(importsOf("lib/qr/qrcodegen.ts")).toEqual([]);
  });

  it("never reaches a package, even through types", () => {
    const seen = new Set<string>();
    const queue = [...manifest.modules];
    const packages: string[] = [];
    for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
      if (seen.has(file)) continue;
      seen.add(file);
      for (const { specifier } of importsOf(file)) {
        const target = resolve(file, specifier);
        if (target === null) packages.push(`${file} → ${specifier}`);
        else queue.push(target);
      }
    }
    expect(packages).toEqual([]);
  });
});
