/** @type {import('jest').Config} */
module.exports = {
  preset: "jest-expo",
  setupFiles: ["<rootDir>/jest.setup.ts"],
  testMatch: ["<rootDir>/__tests__/**/*.test.ts?(x)"],
  moduleNameMapper: {
    // As tsconfig.json's paths: the web's files (through src/shared only), and the app's own.
    "^@/(.*)$": "<rootDir>/../$1",
    "^~/(.*)$": "<rootDir>/src/$1",
  },
};
