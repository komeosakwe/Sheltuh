import { versionLine } from "~/ui/version";

describe("the version line (acknowledgements)", () => {
  it("says the version, with this platform's build number when there is one", () => {
    expect(versionLine({ version: "0.1.0" }, "ios")).toBe("Version 0.1.0");
    expect(versionLine({ version: "0.1.0", ios: { buildNumber: "12" }, android: { versionCode: 7 } }, "ios")).toBe("Version 0.1.0 (12)");
    expect(versionLine({ version: "0.1.0", ios: { buildNumber: "12" }, android: { versionCode: 7 } }, "android")).toBe("Version 0.1.0 (7)");
    expect(versionLine({ version: "0.1.0", ios: { buildNumber: "12" } }, "android")).toBe("Version 0.1.0");
  });

  it("says nothing without a version", () => {
    expect(versionLine(null, "ios")).toBeNull();
    expect(versionLine({}, "ios")).toBeNull();
  });
});
