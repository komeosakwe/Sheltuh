import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const NODE_FORGE = {
  name: "node-forge",
  message: "node-forge is only for signing Apple passes: use it in lib/server/wallet/apple.ts (tests: tests/server/helpers/wallet.ts).",
};

const SUPABASE_BROWSER_CLIENT = {
  regex: "^(@/lib/supabase|.*/supabase|\\.)/browser$",
  importNames: ["getSupabaseBrowserClient"],
  message:
    "Supabase's SDK is loaded only when it's needed: use loadSupabaseBrowserClient (lib/supabase/lazy-browser.ts) instead.",
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Restricted imports. Flat config replaces a rule's whole setting for the files a later block matches, so each block
  // below lists everything that still applies to its files.
  //
  // node-forge is only for the Apple pass's PKCS #7 signature (docs/architecture.md, "Wallet passes"): an open
  // advisory affects its signature verification, so nothing else may import it, and only these two files may.
  //
  // The Supabase browser client's getter is only for lib/supabase/lazy-browser.ts, which loads Supabase's SDK when
  // it's needed: imported anywhere else, the SDK would be back in that page's (or every page's) JavaScript.
  {
    files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    rules: { "no-restricted-imports": ["error", { paths: [NODE_FORGE], patterns: [SUPABASE_BROWSER_CLIENT] }] },
  },
  {
    files: ["lib/server/wallet/apple.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [SUPABASE_BROWSER_CLIENT] }] },
  },
  {
    files: ["lib/supabase/lazy-browser.ts", "tests/**"],
    rules: { "no-restricted-imports": ["error", { paths: [NODE_FORGE] }] },
  },
  {
    files: ["tests/server/helpers/wallet.ts"],
    rules: { "no-restricted-imports": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // The native app (mobile/) has its own package, tsconfig and ESLint config.
    "mobile/**",
  ]),
]);

export default eslintConfig;
