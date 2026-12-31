import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Bootzy, the display face (app/fonts.ts, app/fonts/bootzy/README.md): the
 * file and its README are in the repo, it's loaded with no size-adjusted
 * fallback (so the glyphs it lacks fall to Instrument Sans, not Arial), at
 * its one weight, and the display stack ends in the sans face. The dotted
 * body face it replaces is gone. Every Bootzy style uses one letter spacing,
 * +2% (owner decision, 23 Dec 2026): --display-tracking. The emails' headline
 * images are the exception: they keep the owner's email designs' own.
 */
const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const fonts = read("app/fonts.ts");
const layout = read("app/layout.tsx");
const css = read("app/globals.css");

describe("Bootzy", () => {
  it("ships the WOFF2 and a README that says where it came from and that its licence is the owner's", () => {
    const file = path.join(root, "app/fonts/bootzy/Bootzy-Regular.woff2");
    expect(existsSync(file)).toBe(true);
    // A real WOFF2: its signature, and more than a stub.
    expect(readFileSync(file).subarray(0, 4).toString("latin1")).toBe("wOF2");
    expect(statSync(file).size).toBeGreaterThan(50_000);
    const readme = read("app/fonts/bootzy/README.md");
    expect(readme).toMatch(/owner-supplied/);
    expect(readme).toMatch(/## Licence/);
    expect(readme).toMatch(/adjustFontFallback: false/);
  });

  it("ships the trimmed file (no optional alternates), and nothing asks for the alternates it left out", () => {
    // Downloaded on every page with a headline, so its size still matters (README: 130 KB untrimmed, 111 KB trimmed).
    expect(statSync(path.join(root, "app/fonts/bootzy/Bootzy-Regular.woff2")).size).toBeLessThan(120_000);
    expect(read("app/fonts/bootzy/README.md")).toMatch(/`calt`[\s\S]*kept whole/);
    // The trimmed file has no salt, ss01, ss02 or aalt: switching one on would quietly do nothing.
    const asksForAlternates = /font-feature-settings[^;]*["'](?:salt|ss0[12]|aalt)["']|font-variant-alternates|fontFeatureSettings/;
    expect(css).not.toMatch(asksForAlternates);
    for (const file of ["app", "components", "lib"].flatMap(sourceFiles)) expect(read(file), file).not.toMatch(asksForAlternates);
  });

  it("loads it with next/font/local at weight 400, not preloaded (owner decision: first paint first), with adjustFontFallback: false", () => {
    const call = fonts.slice(fonts.indexOf("export const bootzy = localFont({"), fonts.indexOf("});", fonts.indexOf("export const bootzy")));
    expect(call).toContain('variable: "--font-bootzy"');
    expect(call).toContain('src: [{ path: "./fonts/bootzy/Bootzy-Regular.woff2", weight: "400", style: "normal" }]');
    expect(call).toContain("adjustFontFallback: false");
    expect(call).toContain("preload: false");
    expect(call).toContain('display: "swap"');
  });

  it("puts its variable on <html> with the other faces", () => {
    expect(layout).toContain("${bootzy.variable} ${instrument.variable} ${plexMono.variable}");
  });

  it("ends the display stack in Instrument Sans, and never synthesises a bold", () => {
    expect(css).toContain("--face-display: var(--font-bootzy), var(--face-sans);");
    expect(css).toMatch(/--face-sans: var\(--font-instrument\),/);
    expect(css).toMatch(/@utility font-display \{[^}]*font-synthesis-weight: none;/);
  });

  it("retires the dotted face: no Instrument Sans Dots files, loader, tokens or DottedLine", () => {
    expect(existsSync(path.join(root, "app/fonts/instrument-sans-dots"))).toBe(false);
    expect(existsSync(path.join(root, "scripts/build-dotted-font.py"))).toBe(false);
    expect(existsSync(path.join(root, "components/brand/DottedLine.tsx"))).toBe(false);
    for (const file of [fonts, layout, css]) expect(file).not.toMatch(/instrumentDots|instrument-sans-dots|--face-dots/);
  });
});

const TRACKING = "var(--display-tracking)";

/** Every rule in globals.css as its selector and body (comments out). A nested rule is listed too, and stays in its parent's body. */
function cssRules(): { selector: string; body: string }[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: { selector: string; body: string }[] = [];
  const open: { selector: string; start: number }[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") open.push({ selector: text.slice(from, i).trim(), start: i + 1 });
    if (text[i] === "}") {
      const rule = open.pop();
      if (rule) rules.push({ selector: rule.selector, body: text.slice(rule.start, i) });
    }
    if ("{};".includes(text[i])) from = i + 1;
  }
  // Groups (@media, @layer) hold other rules, which are listed on their own.
  return rules.filter((rule) => !/^@(?!utility)/.test(rule.selector));
}

const letterSpacings = (body: string) => [...body.matchAll(/letter-spacing:\s*([^;]+);/g)].map((m) => m[1].trim());

const rules = cssRules();
const bootzyRules = rules.filter((rule) => /font-family:\s*var\(--face-display\)/.test(rule.body));
/** The classes that set Bootzy: display-xl, event-title, qr-sign-title… */
const bootzyClasses = bootzyRules.map((rule) => rule.selector.replace(/^@utility |^\./, ""));
const namesBootzy = new RegExp(`(?<![\\w-])(?:${bootzyClasses.join("|")})(?![\\w-])`);

function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.tsx?$/.test(entry.name) ? [file] : [];
  });
}

/** The Bootzy text in a source file that sets a letter spacing of its own: by class on its line, or by style on its element. */
function otherTracking(text: string): string[] {
  const found: string[] = [];
  for (const line of text.split("\n")) {
    if (/^\s*(?:\*|\/\*|\/\/|\{\/\*)/.test(line)) continue;
    if (!namesBootzy.test(line) && !line.includes("--face-display")) continue;
    for (const [utility] of line.matchAll(/(?<![\w-])-?tracking-[^\s"'`]+/g)) if (utility !== "tracking-(--display-tracking)") found.push(utility);
  }
  for (const [tag] of text.matchAll(/<[A-Za-z][^<]*?(?<!=)>/g)) {
    if (!namesBootzy.test(tag) && !tag.includes("--face-display")) continue;
    const own = /letterSpacing[=:]\s*["'{]*([^"',}]+)/.exec(tag)?.[1].trim();
    if (own && own !== TRACKING) found.push(`letterSpacing ${own}`);
  }
  return found;
}

describe("Bootzy's letter spacing: +2% everywhere on the site", () => {
  it("is one token, 0.02em, declared once", () => {
    expect([...css.matchAll(/--display-tracking:\s*([^;]+);/g)].map((m) => m[1])).toEqual(["0.02em"]);
  });

  it("is what every Bootzy rule in globals.css sets, at every width", () => {
    // The drawer, the ticket, the event titles, the home's cards and banner, the QR sign and the display styles.
    expect(bootzyClasses).toEqual(
      expect.arrayContaining([
        "font-display", "display-xl", "display-l", "display-m", "title-lg", "label-menu", "ticket-title",
        "event-title", "event-title-display", "banner-title-display", "qr-sign-title",
      ]),
    );
    for (const rule of bootzyRules) expect(letterSpacings(rule.body), rule.selector).toEqual([TRACKING]);
    // Nor does another rule for the same class (`.qr-sign-title[data-size="xl"]`) change it.
    for (const rule of rules.filter((r) => namesBootzy.test(r.selector))) {
      for (const value of letterSpacings(rule.body)) expect(value, rule.selector).toBe(TRACKING);
    }
  });

  it("isn't changed by any component, and one that sets the face itself sets the tracking too", () => {
    for (const file of ["app", "components", "lib"].flatMap(sourceFiles)) {
      const text = read(file);
      expect(otherTracking(text), file).toEqual([]);
      const faces = text.match(/var\(--face-display\)/g)?.length ?? 0;
      const trackings = text.match(/(?:tracking-|var)\(--display-tracking\)/g)?.length ?? 0;
      if (faces > 0) expect(trackings, file).toBe(faces);
    }
  });

  it("would catch a Bootzy style with another tracking", () => {
    expect(otherTracking('<h1 className="display-l tracking-tight">')).toEqual(["tracking-tight"]);
    expect(otherTracking('<h1 className="event-title md:tracking-[-0.06em]">')).toEqual(["tracking-[-0.06em]"]);
    expect(otherTracking('<h1\n  className="event-title"\n  style={{ letterSpacing: "-0.06em" }}\n>')).toEqual(["letterSpacing -0.06em"]);
    expect(otherTracking('<h1 className="heading-h1 tracking-tight">')).toEqual([]);
  });

  it("isn't the emails' headline images': they keep the +3.5% the owner's email designs draw (24 Dec 2026)", () => {
    const script = read("scripts/render-email-display.ts");
    expect([...script.matchAll(/const TRACKING = "([^"]+)";/g)].map((m) => m[1])).toEqual(["0.035em"]);
    // The page's base (the bands), then the headlines, and no other.
    expect([...script.matchAll(/letter-spacing:([^;"]+)/g)].map((m) => m[1])).toEqual(["0", "${TRACKING}"]);
  });
});
