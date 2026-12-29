import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { GOOGLE_G_PATHS, GOOGLE_G_VIEW_BOX } from "~/brand/google-g-paths";
import { U_MARK_HEIGHT, U_MARK_PATH, U_MARK_VIEW_BOX, U_MARK_WIDTH } from "~/brand/u-mark-path";
import { WORDMARK_PATH, WORDMARK_VIEW_BOX } from "~/brand/wordmark-path";
import { INSTRUMENT_SANS_OFL } from "~/legal/instrument-sans-ofl";
import { FONT_FILES } from "~/theme/fonts";
import { displayFont, fonts, type } from "~/theme/tokens";

/** The app's copies of the web's brand files must stay identical to them. */
const web = (file: string) => path.resolve(__dirname, "../..", file);
const app = (file: string) => path.resolve(__dirname, "..", file);
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

describe("brand files copied from the web", () => {
  it.each(["Regular", "Medium", "SemiBold", "Bold"])("Instrument Sans %s is the web's file", (weight) => {
    const name = `InstrumentSans-${weight}.ttf`;
    expect(sha256(app(`assets/fonts/${name}`))).toBe(sha256(web(`app/fonts/og/${name}`)));
  });

  it("names a family for each Instrument Sans file", () => {
    expect(Object.values(fonts)).toEqual([
      "InstrumentSans-Regular",
      "InstrumentSans-Medium",
      "InstrumentSans-SemiBold",
      "InstrumentSans-Bold",
    ]);
  });

  it("loads the owner's licensed Bootzy TM, Regular only: no style in it sets a weight", () => {
    expect(FONT_FILES[displayFont]).toBeDefined();
    const otf = readFileSync(app("assets/fonts/Bootzy-Regular.otf"));
    // An OpenType (CFF) file whose name table says Bootzy TM, converted from the web's licensed file.
    expect(otf.subarray(0, 4).toString("latin1")).toBe("OTTO");
    expect(otf.includes(Buffer.from("\0B\0o\0o\0t\0z\0y\0 \0T\0M", "latin1"))).toBe(true);
    expect(readFileSync(web("app/fonts/bootzy/Bootzy-Regular.woff2")).length).toBeGreaterThan(0);
    const bootzyStyles = Object.entries(type).filter(([, style]) => style.fontFamily === displayFont);
    expect(bootzyStyles.map(([name]) => name).sort()).toEqual(["fDisplay", "fDisplayS", "fEventTitle", "fTitle", "fTitleAbout", "fTitleM", "fTitleS"]);
    for (const [, style] of bootzyStyles) expect(style).not.toHaveProperty("fontWeight");
  });

  it("keeps Bootzy, a commercial face, off the open-source credits", () => {
    expect(INSTRUMENT_SANS_OFL).not.toMatch(/bootzy/i);
    expect(readFileSync(app("src/app/acknowledgements.tsx"), "utf8")).not.toMatch(/bootzy/i);
  });

  it("shows Instrument Sans's licence word for word", () => {
    expect(INSTRUMENT_SANS_OFL).toBe(readFileSync(web("app/fonts/og/OFL-instrument-sans.txt"), "utf8"));
    expect(INSTRUMENT_SANS_OFL).toContain("SIL OPEN FONT LICENSE Version 1.1");
  });

  it("draws Google's G from public/auth/google-g.svg: its four coloured paths, in order, byte for byte", () => {
    const svg = readFileSync(web("public/auth/google-g.svg"), "utf8");
    expect(svg).toContain(`viewBox="${GOOGLE_G_VIEW_BOX}"`);
    const filled = [...svg.matchAll(/<path d="([^"]+)" id="Shape" fill="([^"]+)"><\/path>/g)].map(([, d, fill]) => ({ d, fill }));
    expect(GOOGLE_G_PATHS).toEqual(filled);
    expect(GOOGLE_G_PATHS.map((path) => path.fill)).toEqual(["#4285F4", "#34A853", "#FBBC05", "#EA4335"]);
  });

  it("draws the Ü mark from public/brand/sheltuh-u-upper.svg, which is the wordmark's own Ü", () => {
    const svg = readFileSync(web("public/brand/sheltuh-u-upper.svg"), "utf8");
    expect(svg).toContain(`viewBox="${U_MARK_VIEW_BOX}"`);
    expect(svg).toContain(`<path d="${U_MARK_PATH}"/>`);
    expect(U_MARK_VIEW_BOX.split(" ").slice(2).map(Number)).toEqual([U_MARK_WIDTH, U_MARK_HEIGHT]);
    // Cut from the wordmark, never redrawn: the wordmark's file holds the same path text.
    expect(readFileSync(web("public/brand/sheltuh-wordmark.svg"), "utf8")).toContain(`${U_MARK_PATH} M `);
  });

  it("draws the wordmark from public/brand/sheltuh-wordmark.svg", () => {
    const svg = readFileSync(web("public/brand/sheltuh-wordmark.svg"), "utf8");
    expect(svg).toContain(`viewBox="${WORDMARK_VIEW_BOX}"`);
    expect(svg).toContain(` d="${WORDMARK_PATH}"`);
  });

  it("opens on the owner's own street photo (public/brand), the same file", () => {
    expect(readFileSync(path.join(__dirname, "../assets/images/opening-street.jpg")).equals(readFileSync(web("public/brand/auth-smileys-street.jpg")))).toBe(true);
  });
});
