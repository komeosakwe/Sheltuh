import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Stripe's SDK looks its native side up as it loads, so a static import anywhere would crash a build without it (an
 * Expo Go that doesn't carry it, the web export) at launch: only src/fan/checkout/stripe-module.ts may name it, and
 * only through `import()` (its types too: other files take them from there).
 */
describe("stripe-module.ts", () => {
  const src = path.resolve(__dirname, "../src");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? files(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
    });

  it("is the only file that names Stripe's SDK", () => {
    const naming = files(src).filter((file) => /["']@stripe\/stripe-react-native/.test(readFileSync(file, "utf8")));
    expect(naming.map((file) => path.relative(src, file))).toEqual([path.join("fan", "checkout", "stripe-module.ts")]);
  });

  it("loads it with the one dynamic import, and imports nothing of it statically but types", () => {
    const loader = readFileSync(path.join(src, "fan", "checkout", "stripe-module.ts"), "utf8");
    expect(loader.match(/import\("@stripe\/stripe-react-native"\)/g)).toHaveLength(2);
    // `export type { … } from` and `typeof import(…)` are erased; never a value import or require.
    expect(loader).not.toMatch(/^\s*import\s+(?!type\b)[^(]*from\s+"@stripe/m);
    expect(loader).not.toMatch(/^\s*export\s+(?!type\b)[^(]*from\s+"@stripe/m);
    expect(loader).not.toMatch(/require\(/);
  });

  it("is in the app's dependencies at the version Expo SDK 58 bundles", () => {
    const pkg = JSON.parse(readFileSync(path.resolve(__dirname, "../package.json"), "utf8")) as { dependencies: Record<string, string> };
    const bundled = JSON.parse(readFileSync(path.resolve(__dirname, "../node_modules/expo/bundledNativeModules.json"), "utf8")) as Record<string, string>;
    expect(pkg.dependencies["@stripe/stripe-react-native"]).toBe(bundled["@stripe/stripe-react-native"]);
  });
});
