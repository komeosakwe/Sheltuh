// Metro for the app, plus the web repo's lib/ (docs/mobile-app.md, "Shared code"): only the files listed in
// shared-modules.json are imported, and only through src/shared/index.ts (`@/…` resolves to `../…` through
// tsconfig.json's paths, which Expo's Metro reads).
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const repoRoot = path.resolve(projectRoot, "..");

const config = getDefaultConfig(projectRoot);
config.watchFolders = [path.join(repoRoot, "lib")];
// The shared files never import a package (tests/shared-with-mobile.test.ts), so packages come from the app's own
// node_modules only, never the web's.
config.resolver.nodeModulesPaths = [path.join(projectRoot, "node_modules")];

module.exports = config;
