// ESLint for the native app (the web's eslint.config.mjs ignores mobile/).
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  { ignores: ["dist/**", "dist-js/**", ".expo/**", "node_modules/**", "expo-env.d.ts"] },
  // src/shared/index.ts is the app's only door to the web's code (shared-modules.json lists what may come
  // through; __tests__/shared-door.test.ts checks the door itself).
  {
    files: ["**/*.{js,jsx,ts,tsx,mjs,cjs}"],
    ignores: ["src/shared/index.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { regex: "^@/", message: "Import the web's code through ~/shared (src/shared/index.ts) only." },
            {
              regex: "^(\\.\\./)+(lib|app/fonts|components|public)(/|$)",
              message: "Import the web's code through ~/shared (src/shared/index.ts) only.",
            },
          ],
        },
      ],
    },
  },
]);
