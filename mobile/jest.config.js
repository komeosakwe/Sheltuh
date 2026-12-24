/** @type {import('jest').Config} */
module.exports = {
  preset: "jest-expo",
  // Gesture Handler's own Jest set-up (its native module and detectors as stand-ins), then ours.
  setupFiles: ["react-native-gesture-handler/jestSetup.js", "<rootDir>/jest.setup.ts"],
  testMatch: ["<rootDir>/__tests__/**/*.test.ts?(x)"],
  moduleNameMapper: {
    // As tsconfig.json's paths: the web's files (through src/shared only), and the app's own.
    "^@/(.*)$": "<rootDir>/../$1",
    "^~/(.*)$": "<rootDir>/src/$1",
    // Babel adds these helpers to the web's files too; they come from the app's node_modules, never the web's
    // (CI installs only the app's, so a local run must not lean on the web's either).
    "^@babel/runtime/(.*)$": "<rootDir>/node_modules/@babel/runtime/$1",
  },
  // Anything else the web's files need resolves from the app's packages (there's no ../node_modules in CI).
  modulePaths: ["<rootDir>/node_modules"],
};
