import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_BACKGROUND_COLOR, APP_THEME_COLOR, DOOR_THEME_COLOR } from "@/lib/pwa/theme";

/**
 * Review gate for Brand Direction One (docs/design/brand-direction-one.md
 * §2, §3 and §9). It replaces tests/phone-home-tokens.test.ts: rounded-card,
 * rounded-badge and bg-card are site-wide by design now, so what's gated is
 * the brand values themselves, where orange may appear, and the retired
 * colours and faces.
 */
const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const css = read("app/globals.css");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(tsx?|css)$/.test(name) ? [full] : [];
  });
}
const sources = ["components", "app", "lib"]
  .flatMap((dir) => sourceFiles(path.join(root, dir)))
  .filter((file) => !file.endsWith("globals.css"))
  .map((file) => ({ file: path.relative(root, file), text: readFileSync(file, "utf8") }));

/** The body of the first rule whose selector is exactly `selector`. */
function block(selector: string) {
  const escaped = selector.replace(/[[\]"().*]/g, "\\$&");
  return css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
}

describe("brand colour tokens", () => {
  it("puts the four brand colours in :root, in lowercase hex", () => {
    const rootBlock = block(":root");
    expect(rootBlock).toContain("--background: #ffffff;");
    expect(rootBlock).toContain("--foreground: #000000;");
    expect(rootBlock).toContain("--card: #ffffff;");
    expect(rootBlock).toContain("--signal: #ff4800;");
    expect(rootBlock).toContain("--signal-foreground: #000000;");
    // Accent stays black: orange text links would fail contrast on white (3.40:1).
    expect(rootBlock).toContain("--accent: #000000;");
    // The redesign's neutrals (the rules' Colour board, "Light and dark"): surface/muted,
    // border/subtle, text/secondary, surface/card-hover (cream) and text/disabled.
    expect(rootBlock).toContain("--surface: #f2f1ee;");
    expect(rootBlock).toContain("--surface-border: #e5e3de;");
    // The warm greys (brand-supplement.md §2.1): muted is grey-600, disabled grey-400.
    expect(rootBlock).toContain("--muted: #5c5a55;");
    expect(rootBlock).toContain("--hover: #fffae7;");
    expect(rootBlock).toContain("--disabled: #a3a09a;");
    for (const hex of css.match(/#[0-9a-fA-F]{6}\b/g) ?? []) expect(hex).toBe(hex.toLowerCase());
  });

  it("keeps :root first, so the first --background is white and matches the app's splash colour", () => {
    expect(css.indexOf(":root")).toBeLessThan(css.indexOf("[data-"));
    expect(css.match(/--background:\s*(#[0-9a-f]{6})/)?.[1]).toBe("#ffffff");
    expect(APP_BACKGROUND_COLOR).toBe("#ffffff");
  });

  it("makes the browser's theme colour the black header's: the ink scope's --background, in both themes", () => {
    const ink = css.slice(css.indexOf('[data-surface="ink"] {'));
    expect(ink.match(/--background:\s*(#[0-9a-f]{6})/)?.[1]).toBe(APP_THEME_COLOR);
    expect(APP_THEME_COLOR).toBe("#000000");
  });

  it("retires the --cream token: white is the foundation, and --paper is the constant white", () => {
    expect(css).not.toMatch(/--cream\b/);
    expect(css).not.toMatch(/--color-cream\b/);
    expect(block(":root")).toContain("--paper: #ffffff;");
    for (const { file, text } of sources) expect(text, file).not.toMatch(/\b(?:bg|text|ring|border|outline|fill|stroke|ring-offset)-cream\b/);
  });

  it("defines the ink and signal section scopes, with readable muted text in each", () => {
    const ink = block('[data-surface="ink"]');
    expect(ink).toContain("--background: #000000;");
    expect(ink).toContain("--foreground: #ffffff;");
    expect(ink).toContain("--accent: #ffffff;");
    expect(ink).toContain("--accent-strong: #e0e0e0;"); // visible hover on the white solid button
    expect(ink).toContain("--muted: #a3a09a;"); // grey-400, 8.05:1 on black
    // Ink takes Dark's values, hover included (grey-800, as the surface: brand-supplement.md §2.1).
    expect(ink).toContain("--surface: #1f1e1c;");
    expect(ink).toContain("--hover: #1f1e1c;");
    const signal = block('[data-surface="signal"]');
    expect(signal).toContain("--background: #ff4800;");
    expect(signal).toContain("--foreground: #000000;");
    expect(signal).toContain("--muted: #000000;"); // no grey on orange
  });

  it("leaves the door's ink scope on its own status-bar colour", () => {
    expect(block("[data-door]")).toContain(`--background: ${DOOR_THEME_COLOR};`);
  });

  it("exposes the new colours to Tailwind", () => {
    for (const name of ["signal", "signal-foreground", "ink", "paper", "card", "hover", "disabled"]) {
      expect(css).toContain(`--color-${name}: var(--${name});`);
    }
    // The state colours and the warm grey scale (brand-supplement.md §2), as bg-danger-tint, text-success, bg-grey-100…
    for (const name of ["danger-tint", "success", "success-tint", "warning", "warning-tint"]) {
      expect(css).toContain(`--color-${name}: var(--${name});`);
    }
    for (const step of [100, 200, 300, 400, 500, 600, 700, 800, 900]) {
      expect(css).toContain(`--color-grey-${step}: var(--grey-${step});`);
    }
  });

  // brand-supplement.md §2.1: nine warm steps (R >= G >= B), constants in :root. Brand black stays the darkest step.
  it("defines the warm grey scale in :root, red-yellow leaning", () => {
    const root = declarations(block(":root"));
    const greys: Record<number, string> = {
      100: "#f2f1ee", 200: "#e5e3de", 300: "#cdcac3", 400: "#a3a09a", 500: "#7a7771",
      600: "#5c5a55", 700: "#353330", 800: "#1f1e1c", 900: "#141413",
    };
    for (const [step, hex] of Object.entries(greys)) {
      expect(root.get(`--grey-${step}`), step).toBe(hex);
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      expect(r >= g && g >= b, step).toBe(true);
    }
    // The semantic tokens sit on the scale: surface 100, divider 200, muted 600, disabled 400.
    expect(root.get("--surface")).toBe(greys[100]);
    expect(root.get("--surface-border")).toBe(greys[200]);
    expect(root.get("--muted")).toBe(greys[600]);
    expect(root.get("--disabled")).toBe(greys[400]);
  });

  // brand-supplement.md §2.2: the error is crimson, apart from signal orange; success and warning are new. The door
  // keeps its own palette.
  it("sets the state colours and their tints in Light, and leaves the door's refuse red alone", () => {
    const root = declarations(block(":root"));
    expect(Object.fromEntries(root)).toMatchObject({
      "--danger": "#b0103a",
      "--danger-foreground": "#ffffff",
      "--danger-tint": "#fbe9ec",
      "--success": "#1e6a3a",
      "--success-tint": "#e6f2e8",
      "--warning": "#7a5a00",
      "--warning-tint": "#fff3c4",
      "--door-refuse": "#b3261e",
    });
    // The old brick red is the door's only.
    expect(css.match(/#b3261e/g)).toHaveLength(1);
  });

  it("retires the per-category map colours (category stays in text, never colour)", () => {
    expect(css).not.toMatch(/--cat-/);
    expect(sources.filter(({ text }) => /\b(?:bg|text|ring|border)-cat-/.test(text)).map(({ file }) => file)).toEqual([]);
  });

  it("never draws the focus ring in orange", () => {
    expect(css).toMatch(/:focus-visible\s*\{\s*outline: 2px solid var\(--foreground\);/);
  });

  // The rules' Shape board: two radii, 8 for what you tap (and tags), 16 for what you look at.
  it("makes shapes rounded squares on two radii, and shadows flat", () => {
    expect(css).toContain("--radius-control: 0.5rem;");
    expect(css).toContain("--radius-card: 1rem;");
    expect(css).toContain("--radius-badge: 0.5rem;");
    expect(css).toContain("--radius-sheet: 1rem;");
    expect(css).toContain("--radius-dot: 0.5rem;");
    // No 4, 12, 18 or 24px radius among the tokens.
    expect(css).not.toMatch(/--radius-[\w-]+: (?:0\.25rem|0\.75rem|1\.125rem|1\.5rem);/);
    // The 1.5px control stroke, on fields and buttons.
    expect(css).toContain("--stroke-control: 1.5px;");
    expect(css).toMatch(/@utility border-control \{\s*border-style: solid;\s*border-width: var\(--stroke-control\);/);
    // No shadows: the transitional flat shadow-card token is gone too. The one exception in this
    // file is the open dropdown list (the owner's request, Nov 2026), and only on the --shadow-soft
    // token: never a raw shadow.
    expect(css).not.toMatch(/--shadow-card|box-shadow:(?!\s*var\(--shadow-soft\);)/);
    expect(css.match(/box-shadow:/g) ?? []).toHaveLength(1);
    expect(css).not.toMatch(/border-radius:\s*9999px/);
  });
});

/** The Light colour tokens a scope can carry, in :root's order. */
const COLOUR_TOKENS = [
  "--background",
  "--card",
  "--surface",
  "--surface-border",
  "--foreground",
  "--muted",
  "--hover",
  "--disabled",
  "--accent",
  "--accent-strong",
  "--accent-foreground",
  "--danger",
  "--danger-foreground",
  "--danger-tint",
  "--success",
  "--success-tint",
  "--warning",
  "--warning-tint",
];

/** `name: value` pairs declared in a block body. */
function declarations(body: string): Map<string, string> {
  return new Map([...body.matchAll(/(--[\w-]+|color-scheme):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

describe("the Dark theme and the paper scope (docs/design/theme-white-dark.md §2)", () => {
  // Dark sits inside @media screen, so printed tickets always use the Light tokens.
  const dark = css.match(/@media screen \{\s*\[data-theme="dark"\] \{([^}]*)\}\s*\}/)?.[1] ?? "";

  it("defines Dark on <html>, for screens only, with its own colour scheme and the spec's values", () => {
    const values = declarations(dark);
    expect(values.get("color-scheme")).toBe("dark");
    expect(Object.fromEntries(values)).toMatchObject({
      "--background": "#000000",
      "--card": "#141413",
      "--surface": "#1f1e1c",
      "--surface-border": "#353330",
      "--foreground": "#ffffff",
      "--muted": "#a3a09a",
      "--hover": "#1f1e1c",
      "--disabled": "#5c5a55",
      "--accent": "#ffffff",
      "--accent-strong": "#e0e0e0",
      "--accent-foreground": "#000000",
      "--danger": "#ff7a90",
      "--danger-foreground": "#000000",
      "--danger-tint": "#3a1219",
      "--success": "#6fd08c",
      "--success-tint": "#12291a",
      "--warning": "#f2c94c",
      "--warning-tint": "#2e2508",
    });
    // Orange, ink, paper and the door are constants: Dark never re-scopes them.
    for (const constant of ["--signal", "--signal-foreground", "--ink", "--paper"]) expect(values.has(constant)).toBe(false);
    expect([...values.keys()].some((name) => name.startsWith("--door-"))).toBe(false);
  });

  it("puts Dark after :root (the first --background stays white)", () => {
    expect(css.indexOf("\n:root {")).toBeLessThan(css.indexOf('[data-theme="dark"]'));
  });

  it("has a screen-only dark: variant for Tailwind", () => {
    expect(css).toMatch(
      /@custom-variant dark \{\s*@media screen \{\s*&:where\(\[data-theme="dark"\], \[data-theme="dark"\] \*\) \{\s*@slot;/,
    );
  });

  it("pins a paper subtree to the Light colour tokens, token for token", () => {
    const root = declarations(block(":root"));
    const paper = declarations(block('[data-surface="paper"]'));
    for (const name of COLOUR_TOKENS) expect(paper.get(name), name).toBe(root.get(name));
    expect(paper.get("color-scheme")).toBe("light");
  });

  // The avatar menu sits in the ink header's DOM: the page scope gives it back the page's theme.
  it("puts a page subtree back on the page's theme inside ink: Light's tokens, and Dark's in Dark, token for token", () => {
    const root = declarations(block(":root"));
    const page = declarations(block('[data-surface="page"]'));
    const ink = declarations(block('[data-surface="ink"]'));
    const darkPage = declarations(css.match(/@media screen \{\s*\[data-theme="dark"\] \[data-surface="page"\] \{([^}]*)\}\s*\}/)?.[1] ?? "");
    const darkValues = declarations(dark);
    for (const name of COLOUR_TOKENS) {
      expect(page.get(name), name).toBe(root.get(name));
      expect(darkPage.get(name), name).toBe(darkValues.get(name));
    }
    // Exactly the tokens ink re-scopes, and nothing that paints: the element keeps its own background.
    expect([...page.keys()].sort()).toEqual([...ink.keys()].sort());
    expect(block('[data-surface="page"]')).not.toMatch(/(?:^|\s)(?:background|color|color-scheme):/);
  });

  it("keeps the orange band's card and surface light in both themes", () => {
    const signal = declarations(block('[data-surface="signal"]'));
    expect(signal.get("--card")).toBe("#ffffff");
    expect(signal.get("--surface")).toBe(declarations(block(":root")).get("--surface"));
    expect(signal.get("--accent-foreground")).toBe("#ffffff");
  });
});

describe("Signal Orange text", () => {
  // Orange on cream or white is 3.25–3.40:1: display sizes and marks only (§2.2).
  const SMALL_TEXT = /\b(?:text-(?:xs|sm|base)|eyebrow|meta)\b/;
  const classStrings = sources.flatMap(({ file, text }) =>
    [...text.matchAll(/(["'`])((?:(?!\1)[^\n])*)\1/g)]
      .map((match) => match[2])
      .filter((value) => /\btext-signal(?![-\w])/.test(value))
      .map((value) => ({ file, value })),
  );

  it("is used (so this check is actually looking)", () => {
    expect(classStrings.length).toBeGreaterThan(0);
  });

  // No exceptions (brand-supplement.md §1.1): the home banner's category, once orange over the photo shade, is white.
  it("never sits in a className with small-text classes", () => {
    expect(classStrings.filter(({ value }) => SMALL_TEXT.test(value))).toEqual([]);
  });
});

describe("retired accents and motion (brand-direction-one.md §9, cleanup)", () => {
  // The home redesign removed the last users of the transitional pink/yellow aliases and the
  // sticker graphics, so the aliases, their classes and the perpetual motion are gone everywhere.
  const LEGACY = /\b(?:shadow-card|(?:bg|text|ring|border|from|via|to|fill|stroke|outline|decoration)-(?:pop|highlight))\b(?![-\w])/;

  it("no longer defines the --highlight and --pop aliases, or their old yellow and pink", () => {
    expect(css).not.toMatch(/--(?:highlight|pop|color-highlight|color-pop):/);
    expect(css).not.toMatch(/#e8ff3a|#ff4fb0/);
  });

  it("are used nowhere", () => {
    expect(sources.filter(({ text }) => LEGACY.test(text)).map(({ file }) => file)).toEqual([]);
  });

  it("has no looping decorative motion: no float, slow spin or marquee", () => {
    expect(css).not.toMatch(/\.float\b|spin-slow|@keyframes marquee/);
    const looping = /className=["'`{][^"'`]*(?:\bfloat\b|\bspin-slow\b|animate-\[spin)/;
    expect(sources.filter(({ text }) => looping.test(text)).map(({ file }) => file)).toEqual([]);
  });

  // The one exception, at the owner's request (23 Oct 2026): the home's round badge turns, once every 6s
  // (the 1203 frames' "Badge spin"), only for people who haven't asked for less motion, and it can be paused
  // (tests/HeroBadge.test.tsx covers the control).
  it("allows one looping turn, the hero badge's: motion-safe, 6s a turn and nowhere else", () => {
    const spinning = sources.filter(({ text }) => /\banimate-spin\b/.test(text));
    expect(spinning.map(({ file }) => file)).toEqual([path.join("components", "home", "HeroBadge.tsx")]);
    const badge = spinning[0]?.text ?? "";
    expect(badge).toMatch(/motion-safe:animate-spin/);
    expect(badge).not.toMatch(/(?<!motion-safe:)\banimate-spin\b/);
    expect(badge).toMatch(/HERO_BADGE_TURN = "6s"/);
  });

  // The second, at the owner's request (23 Oct 2026, "make them automatically scroll"), now the home's
  // featured carousel (redesign PR 3; the rails and their marquee are gone): one slide at a time,
  // advanced by one shared interval, playing by itself only for people who haven't asked for less motion
  // (under reduced motion it starts paused and only the visitor's own Play starts it), with a Pause/Play
  // button (tests/FeaturedCarousel.test.tsx covers the behaviour).
  it("allows one auto-advance, the home carousel's: motion-gated, with a Pause/Play control, and no marquee anywhere", () => {
    const carousel = sources.find(({ file }) => file === path.join("components", "home", "FeaturedCarousel.tsx"))?.text ?? "";
    expect(carousel).toMatch(/useMotionOk\(\)/);
    expect(carousel).toMatch(/const playing = chosen \?\? motionOk;/);
    expect(carousel).toMatch(/const moving = playing && count > 1;/);
    expect(carousel).toMatch(/useVisibleInterval\(/);
    expect(carousel).toMatch(/aria-label=\{playing \? "Pause carousel" : "Play carousel"\}/);
    // The only script that advances anything by itself on the home.
    const advancing = sources.filter(({ text }) => /\buseVisibleInterval\(\(\) => goTo\(/.test(text)).map(({ file }) => file);
    expect(advancing).toEqual([path.join("components", "home", "FeaturedCarousel.tsx")]);
    // The marquee's hook and its copies are gone.
    expect(sources.filter(({ text }) => /\buseRailAutoScroll\(|data-rail-clone=""|<RailCloneSet\b/.test(text)).map(({ file }) => file)).toEqual([]);
  });
});

describe("brand faces", () => {
  const layout = read("app/layout.tsx");
  const fonts = read("app/fonts.ts");

  it("loads Instrument Sans and IBM Plex Mono, and no longer Bricolage Grotesque or Inter", () => {
    expect(fonts).toMatch(/import \{ IBM_Plex_Mono, Instrument_Sans \} from "next\/font\/google";/);
    expect(layout).toContain("${instrument.variable} ${plexMono.variable}");
    // Plex Mono is only for machine codes now (owner decision, 13 Nov 2026): one weight, not preloaded.
    const plex = fonts.slice(fonts.indexOf("IBM_Plex_Mono({"), fonts.indexOf("});", fonts.indexOf("IBM_Plex_Mono({")));
    expect(plex).toContain('weight: ["400"],');
    expect(plex).toContain("preload: false,");
    for (const file of [layout, fonts]) {
      expect(file).not.toMatch(/Bricolage|\bInter\b/);
    }
  });

  it("maps the faces to tokens: Bootzy for display, falling back to Instrument Sans, at weight 400", () => {
    expect(css).toMatch(/--face-sans: var\(--font-instrument\),/);
    expect(css).toMatch(/--face-mono: var\(--font-plex-mono\),/);
    expect(css).toContain("--face-display: var(--font-bootzy), var(--face-sans);");
    expect(css).toContain("--display-weight: 400;");
    // The dotted face is retired everywhere.
    expect(css).not.toMatch(/--face-dots|--font-instrument-dots|font-dots|display-plain/);
    expect(css).toContain("--font-sans: var(--face-sans);");
    expect(css).toContain("--font-mono: var(--face-mono);");
    // The old theme keys pointed at next/font variables of the same name.
    expect(css).not.toMatch(/--font-(?:display|heading|body):/);
  });
});

describe("buttons (the rules' Buttons board)", () => {
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`);
    return at < 0 ? "" : css.slice(at, css.indexOf("}", at));
  };

  it("is Label/Button 16/24 in sentence case at every size: S 44 (40 from 1024px with a fine pointer), M 48, L 56", () => {
    const btn = rule("  .btn");
    expect(btn).toContain("min-height: 3rem;");
    expect(btn).toContain("font-size: 1rem;");
    expect(btn).toContain("line-height: 1.5rem;");
    expect(btn).toContain("letter-spacing: -0.005em;");
    expect(btn).toContain("text-transform: none;");
    // brand-supplement.md §1.4: 44px targets, 40px only from 1024px with a fine pointer.
    expect(rule("  .btn-sm")).toContain("min-height: 2.75rem;");
    expect(css).toMatch(/@media \(width >= 64rem\) and \(pointer: fine\) \{\s*\.btn-sm \{\s*min-height: 2\.5rem;/);
    expect(rule("  .btn-sm")).not.toMatch(/font-size|line-height/);
    expect(rule("  .btn-lg")).toContain("min-height: 3.5rem;");
    expect(rule("  .btn-lg")).not.toMatch(/font-size|line-height/);
  });

  it("keeps the primary's orange edge on hover, keyboard focus and press (black fill, orange label)", () => {
    expect(css).toMatch(/\.btn-signal:hover:not\(:disabled, \[aria-disabled="true"\]\) \{\s*background: var\(--ink\);\s*border-color: var\(--signal\);\s*color: var\(--signal\);/);
    // Round 2: hover is never the only way to see it. Focus-visible sits outside the (hover: hover) query.
    const focus = css.match(/\n  \.btn-signal:focus-visible:not\(:disabled, \[aria-disabled="true"\]\) \{\s*background: var\(--ink\);\s*border-color: var\(--signal\);\s*color: var\(--signal\);/);
    expect(focus).not.toBeNull();
    const hoverQuery = css.indexOf("@media (hover: hover) {\n    .btn-solid:hover");
    const hoverQueryEnd = css.indexOf("\n  }\n", hoverQuery);
    expect(focus?.index ?? -1).toBeGreaterThan(hoverQueryEnd);
    expect(css).toMatch(/\.btn-signal:active:not\(:disabled, \[aria-disabled="true"\]\) \{\s*background: var\(--ink\);\s*border-color: var\(--signal\);\s*color: var\(--signal\);/);
  });

  it("greys a disabled button's label (text/disabled) but keeps a busy one's readable (--muted)", () => {
    expect(css).toMatch(/\.btn:disabled,\s*\.btn\[aria-disabled="true"\] \{[^}]*color: var\(--muted\);/);
    expect(css).toMatch(/\.btn:disabled \{\s*color: var\(--disabled\);\s*\}/);
  });
});

describe("current page in the nav", () => {
  // The rules' Navigation board: orange dots under the pointer as well as on the current page.
  it("turns the dots orange on hover, not black", () => {
    const umlaut = css.slice(css.indexOf("@utility umlaut {"), css.indexOf("@utility umlaut-lg"));
    expect(umlaut).toMatch(/@media \(hover: hover\) \{\s*&:hover,\s*\[role="tab"\]:hover > & \{\s*--umlaut: var\(--signal\);/);
  });

  it("marks it with a 2px underline as well as the orange dots (not colour and small marks alone)", () => {
    const umlaut = css.slice(css.indexOf("@utility umlaut {"), css.indexOf("@utility umlaut-lg"));
    // The page, and the section you're in (aria-current="true": Discover on an event's page).
    const current = umlaut.match(/&\[aria-current="page"\],\s*&\[aria-current="true"\]\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(current).toContain("--umlaut: var(--signal);");
    // Underlined unless a nav button turns it off: it fills instead (below).
    expect(current).toContain("text-decoration-line: var(--umlaut-line, underline);");
    expect(current).toContain("text-decoration-thickness: 2px;");
  });

  // The header's nav button ("For organisers"), Messages and the avatar: the dots above them, and the fill marks the page.
  it("the nav button lifts its dots above the button, fills when current, and only the header's buttons drop the underline", () => {
    const block = (name: string) => {
      const start = css.indexOf(`@utility ${name} {`);
      return css.slice(start, css.indexOf("\n@utility ", start + 1));
    };
    const button = block("nav-button");
    // Latte's 1201 "Nav button" from 1280px: 42px, an 18/1.3 Medium label, 24px sides, the stroke, radius 8. At
    // 1024–1279px (no frame there) 40px, 16px and 16px sides, so an admin's row fits. Those are with a fine pointer:
    // on a coarse one it's at least 44px (brand-supplement.md §1.4).
    expect(button).toContain("min-height: 2.75rem;");
    expect(button).toMatch(/@media \(width >= 64rem\) and \(pointer: fine\) \{\s*--umlaut-top: calc\(-0\.625rem - var\(--stroke-control\)\);\s*min-height: 2\.5rem;/);
    expect(button).toMatch(/@media \(width >= 80rem\) and \(pointer: fine\) \{\s*--umlaut-top: calc\(-0\.5625rem - var\(--stroke-control\)\);\s*min-height: 2\.625rem;/);
    // The 42px rule comes after the 40px one, so it wins from 1280px.
    expect(button.indexOf("(width >= 80rem) and (pointer: fine)")).toBeGreaterThan(button.indexOf("(width >= 64rem) and (pointer: fine)"));
    expect(button).toContain("font-size: 1rem;");
    expect(button).toContain("padding: 0.5rem 1rem;");
    // 16px at -0.5%, 18px at -0.75% (brand-supplement.md §3).
    expect(button).toContain("letter-spacing: -0.005em;");
    expect(button).toMatch(/@media \(width >= 80rem\) \{\s*padding: 0\.5rem 1\.5rem;\s*font-size: 1\.125rem;\s*letter-spacing: -0\.0075em;/);
    expect(button).toContain("line-height: 1.3;");
    expect(button).toContain("font-weight: 500;");
    expect(button).not.toContain("translate:");
    expect(button).toContain("border: var(--stroke-control) solid var(--foreground);");
    expect(button).toContain("border-radius: var(--radius-control);");
    // The header's dots (two 6px squares, 20px across: Latte's FINAL header 912:58917), 8px above the 44px button's
    // outer edge, 10px above the 40px one's, 9px above the 42px one's (placed from inside the 1.5px stroke), on the
    // avatar's row, 2px under the 64px header's top.
    expect(button).toContain("--umlaut-w: 20px;");
    expect(button).toContain("--umlaut-h: 6px;");
    expect(button).toContain("--umlaut-top: calc(-0.5rem - var(--stroke-control));");
    expect(button).toContain("--umlaut-mask: var(--umlaut-mask-nav);");
    expect(button).toContain("--umlaut-line: none;");
    // Current fills it, except Admin (data-outline-current), which the admin's frames draw outlined with its dots.
    expect(button).toMatch(/&\[aria-current="page"\]:not\(\[data-outline-current\]\) \{\s*background: var\(--foreground\);\s*color: var\(--background\);/);
    // Messages (Latte's 1201 frames): outlined, not filled. The nav button's heights and label (42px and 18/1.3 Medium
    // from 1280px with a fine pointer), 24px sides, the 1.5px stroke in text/secondary (--muted, #a3a09a in the ink
    // header), radius 8; its count's pill is 12px
    // Medium at radius 8, centred (no nudge).
    expect(css).not.toContain("@utility nav-chip");
    const outline = block("nav-outline");
    expect(outline).toContain("min-height: 2.75rem;");
    expect(outline).toMatch(/@media \(width >= 64rem\) and \(pointer: fine\) \{\s*--umlaut-top: calc\(-0\.625rem - var\(--stroke-control\)\);\s*min-height: 2\.5rem;/);
    expect(outline).toMatch(/@media \(width >= 80rem\) and \(pointer: fine\) \{\s*--umlaut-top: calc\(-0\.5625rem - var\(--stroke-control\)\);\s*min-height: 2\.625rem;/);
    expect(outline).toContain("padding: 0.5rem 1.5rem;");
    expect(outline).toContain("font-size: 1rem;");
    expect(outline).toMatch(/@media \(width >= 80rem\) \{\s*font-size: 1\.125rem;\s*letter-spacing: -0\.0075em;/);
    expect(outline).toContain("line-height: 1.3;");
    expect(outline).toContain("font-weight: 500;");
    expect(outline).toContain("gap: 0.5rem;");
    expect(outline).toContain("border: var(--stroke-control) solid var(--muted);");
    expect(outline).toContain("border-radius: var(--radius-control);");
    expect(outline).toContain("background: transparent;");
    expect(outline).toContain("color: var(--foreground);");
    expect(outline).not.toContain("background: var(--foreground);");
    expect(outline).not.toContain("color: var(--background);");
    expect(outline).not.toContain("translate:");
    expect(outline).toMatch(/& > \[data-unread-badge\] \{\s*font-weight: 500;\s*border-radius: var\(--radius-control\);/);
    expect(outline).toContain("--umlaut-w: 20px;");
    expect(outline).toContain("--umlaut-h: 6px;");
    expect(outline).toContain("--umlaut-top: calc(-0.5rem - var(--stroke-control));");
    // White in the admin's header (807:10904).
    expect(outline).toMatch(/&\[data-admin-area\] \{\s*border-color: var\(--foreground\);/);
    expect(outline).toContain("--umlaut-mask: var(--umlaut-mask-nav);");
    // The avatar (the 1201 frames): 44px (40px from 1024px with a fine pointer) with no padding, fill, initial or caret
    // (round in the markup: rounded-full); its dots two 6px squares, 20px across, 2px under the header's top (the
    // frames' 14px above it would leave the 64px row).
    const avatar = block("nav-avatar");
    expect(avatar).toMatch(/width: 2\.75rem;\s*height: 2\.75rem;/);
    // The 40px circle sits in the middle of the 44px target, not its corner.
    expect(avatar).toMatch(/align-items: center;\s*justify-content: center;/);
    expect(avatar).toMatch(/@media \(width >= 64rem\) and \(pointer: fine\) \{\s*--umlaut-top: -0\.625rem;\s*width: 2\.5rem;\s*height: 2\.5rem;/);
    expect(avatar).toContain("padding: 0;");
    expect(avatar).not.toContain("background:");
    expect(avatar).toContain("--umlaut-w: 20px;");
    expect(avatar).toContain("--umlaut-h: 6px;");
    expect(avatar).toContain("--umlaut-top: -0.5rem;");
    expect(avatar).toContain("--umlaut-mask: var(--umlaut-mask-nav);");
    // One pair for the whole header: two 6px squares, 14px apart, 20px across.
    expect(css).toContain(
      "--umlaut-mask-nav: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 6'%3E%3Crect width='6' height='6'/%3E%3Crect x='14' width='6' height='6'/%3E%3C/svg%3E\");",
    );
    expect(css).not.toContain("viewBox='0 0 12 4'");
    // The nav items: the same 20×6 dots, 8px above the 44px item (10px above the 40px one: the avatar's row), and no
    // underline (the frames draw none: the pair's shape and aria-current carry the state).
    const item = block("umlaut-nav");
    expect(item).toContain("--umlaut-w: 20px;");
    expect(item).toContain("--umlaut-h: 6px;");
    expect(item).toMatch(/--umlaut-top: -0\.5rem;[\s\S]*@media \(width >= 64rem\) and \(pointer: fine\) \{\s*--umlaut-top: -0\.625rem;/);
    expect(item).toContain("--umlaut-mask: var(--umlaut-mask-nav);");
    // The header's items, button, Messages and avatar, and the phone drawer's places (umlaut-side, navigation-search.md
    // §5.3), show the dots alone; everywhere else (sub-navs, tabs) the current page is underlined too.
    expect(css.match(/--umlaut-line: none;/g)).toHaveLength(5);
  });

  it("the header is 64px at every width, as Latte's 1203 frames draw it", () => {
    expect(css).toMatch(/--header-h: 4rem;/);
    expect(css.match(/--header-h:/g)).toHaveLength(1);
  });

  it("colours the avatar menu as the board's Light and Dark frames; the header is ink, with no token of its own", () => {
    // The owner's call (22 Nov 2026): the whole header is black in both themes (Nav.tsx: data-surface="ink").
    expect(css).not.toMatch(/--(?:color-)?header:/);
    expect(block(":root")).toContain("--menu: #ffffff;");
    expect(block(":root")).toContain("--menu-hover: #fffae7;");
    expect(block(":root")).toContain("--avatar-placeholder: #fffae7;");
    const dark = css.slice(css.indexOf('[data-theme="dark"] {'), css.indexOf("@custom-variant dark"));
    expect(dark).toContain("--menu: #1c1b17;");
    expect(dark).toContain("--menu-hover: #2e2b26;");
    // The placeholder circle is cream in every theme.
    expect(dark).not.toContain("--avatar-placeholder");
  });

  it("sets the nav labels at 18/24 medium, as the Navigation and Menu drawer boards draw them", () => {
    const start = css.indexOf("@utility label-nav {");
    const body = css.slice(start, css.indexOf("\n@utility ", start + 1));
    expect(body).toContain("font-weight: 500;");
    expect(body).toMatch(/font-size: 1\.125rem;\s*line-height: 1\.5rem;/);
  });
});

describe("the type scale (the rules' Type board)", () => {
  /** A utility's whole block, up to the next top-level @utility. */
  const utility = (name: string) => {
    const start = css.indexOf(`@utility ${name} {`);
    const next = css.indexOf("\n@utility ", start + 1);
    return start < 0 ? "" : css.slice(start, next < 0 ? undefined : next);
  };

  it("defines the fifteen styles", () => {
    const styles = [
      "display-xl", "display-l", "display-m",
      "heading-h1", "heading-h2", "heading-h3", "heading-h4",
      "body-l", "body-m", "body-s",
      "label-nav", "label-button", "label-tag",
      "mono-m", "mono-s",
    ];
    for (const name of styles) expect(utility(name), name).not.toBe("");
  });

  it.each([
    ["display-xl", "3.5rem", "4rem", "6rem", "6rem"],
    ["display-l", "3rem", "3.5rem", "4.5rem", "5rem"],
    ["display-m", "2.5rem", "3rem", "3.5rem", "4rem"],
    ["heading-h1", "2rem", "2.5rem", "2.5rem", "3rem"],
    ["heading-h2", "1.75rem", "2.25rem", "2rem", "2.5rem"],
    ["heading-h3", "1.25rem", "1.75rem", "1.5rem", "2rem"],
    ["heading-h4", "1.125rem", "1.5rem", "1.25rem", "1.75rem"],
    ["body-l", "1rem", "1.5rem", "1.125rem", "1.75rem"],
  ])("%s: %s/%s below 768px, %s/%s from 768px", (name, size, leading, desktopSize, desktopLeading) => {
    expect(utility(name)).toMatch(
      new RegExp(
        `font-size: ${size};\\s*line-height: ${leading};\\s*@media \\(width >= 48rem\\) \\{\\s*font-size: ${desktopSize};\\s*line-height: ${desktopLeading};`,
      ),
    );
  });

  // Latte's 1203 homepage frames: the banner's slogan, its lede, an event's title and its category and facts.
  it("sets the banner's slogan as the frames render it: Instrument Sans Bold, -6%, 32 / 48 / 56 / 72, in capitals", () => {
    const body = utility("banner-slogan");
    expect(body).toMatch(
      /font-family: var\(--face-sans\);\s*font-weight: 700;\s*letter-spacing: -0\.06em;\s*text-transform: uppercase;\s*font-size: 2rem;\s*line-height: 1\.2;\s*@media \(width >= 48rem\) \{\s*font-size: 3rem;\s*line-height: 1\.05;/,
    );
    expect(body).toMatch(
      /@media \(width >= 64rem\) \{\s*font-size: 3\.5rem;\s*\}\s*@media \(width >= 80rem\) \{\s*font-size: 4\.5rem;/,
    );
    // Not Bootzy at any width: the frames' render keeps FIND's I, which our Bootzy drops at these sizes.
    expect(body).not.toContain("--face-display");
  });

  it.each([
    ["banner-lede", "1rem", [["64rem", "1.125rem"]]],
    ["banner-title", "1.25rem", [["48rem", "1.5rem"], ["80rem", "2rem"]]],
    ["banner-meta", "0.75rem", [["48rem", "0.875rem"]]],
  ] as const)("%s steps as the frames draw it", (name, phone, steps) => {
    const body = utility(name);
    expect(body).toContain(`font-size: ${phone};`);
    for (const [at, size] of steps) expect(body).toMatch(new RegExp(`@media \\(width >= ${at.replace(".", "\\.")}\\) \\{\\s*font-size: ${size.replace(".", "\\.")};`));
  });

  it("keeps the slogan in capitals and shows the banner's event title as entered", () => {
    expect(utility("banner-slogan")).toContain("text-transform: uppercase;");
    expect(utility("banner-title")).toContain("text-transform: none;");
    expect(utility("event-title")).toContain("text-transform: none;");
    expect(utility("event-title")).not.toContain("uppercase");
  });

  it("paints the banner's gradients over the whole slide, as the frames do, with no blur", () => {
    const body = utility("banner-shade");
    expect(body).toContain("linear-gradient(180deg, transparent 30%, color-mix(in srgb, var(--ink) 85%, transparent) 100%)");
    expect(body).toContain("linear-gradient(90deg, color-mix(in srgb, var(--ink) 70%, transparent) 0%, transparent 60%)");
    // The phone's top gradient under the slogan, dropped from 768px.
    expect(body).toContain("linear-gradient(180deg, color-mix(in srgb, var(--ink) 70%, transparent) 0%, transparent 40%)");
    expect(body.slice(body.indexOf("@media (width >= 48rem)"))).not.toContain("transparent 40%");
    expect(css).not.toMatch(/banner-scrim-blur|backdrop-filter: blur\(1\.25rem\)/);
  });

  it("sets heading-section-l in Instrument Sans 700 at 24/32, 32/40 from 768px", () => {
    const body = utility("heading-section-l");
    expect(body).toContain("font-family: var(--face-sans);");
    expect(body).toContain("font-weight: 700;");
    expect(body).toContain("letter-spacing: -0.015em;");
    expect(body).toMatch(/font-size: 1\.5rem;\s*line-height: 2rem;\s*@media \(width >= 48rem\) \{\s*font-size: 2rem;\s*line-height: 2\.5rem;/);
    expect(body).not.toContain("uppercase");
  });

  it("gives the page column 64px margins from 1280px (Round 2 §1.2) and at most 1440px of content (owner, 23 Nov 2026)", () => {
    const body = utility("page-container");
    expect(body).toMatch(/--page-margin: 1rem;\s*@media \(width >= 48rem\) \{\s*--page-margin: 2rem;\s*\}\s*@media \(width >= 80rem\) \{\s*--page-margin: 4rem;/);
    expect(body).toContain("max-width: calc(90rem + 2 * var(--page-margin));");
  });

  it("sets the display styles (and title-lg, an event's title) in Bootzy capitals at 400 with no synthesised bold", () => {
    for (const name of ["display-xl", "display-l", "display-m", "title-lg", "font-display"]) {
      const body = utility(name);
      expect(body, name).toContain("font-family: var(--face-display);");
      expect(body, name).toContain("font-weight: var(--display-weight);");
      expect(body, name).toContain("font-synthesis-weight: none;");
      if (name !== "font-display") expect(body, name).toContain("text-transform: uppercase;");
    }
  });

  it("keeps headings, body, labels, eyebrows and meta in sentence case (capitals are display's only)", () => {
    const sentenceCase = [
      "heading-h1", "heading-h2", "heading-h3", "heading-h4",
      "body-l", "body-m", "body-s", "label-nav", "label-tag", "mono-m", "mono-s",
      "display-lg", "display-md", "meta", "eyebrow",
    ];
    for (const name of sentenceCase) expect(utility(name), name).not.toContain("uppercase");
    // A button's label is sentence case ("Buy tickets", never "BUY TICKETS").
    expect(utility("label-button")).toContain("text-transform: none;");
    const headings = css.slice(css.indexOf("h1,\nh2,\nh3,\nh4 {"), css.indexOf("}", css.indexOf("h1,\nh2,\nh3,\nh4 {")));
    expect(headings).toContain("font-weight: 700;");
    expect(headings).not.toContain("uppercase");
    // Eyebrows (owner decision, 13 Nov 2026): Instrument Sans 500 labels, as written, normal tracking.
    expect(utility("eyebrow")).toContain("text-transform: none;");
    expect(utility("eyebrow")).toContain("letter-spacing: 0;");
    expect(utility("eyebrow")).toContain("font-weight: 500;");
  });

  it("sets eyebrows, meta and Mono/M and Mono/S in Instrument Sans: mono is for machine codes only", () => {
    for (const name of ["eyebrow", "meta", "mono-m", "mono-s"]) {
      expect(utility(name), name).toContain("font-family: var(--face-sans);");
      expect(utility(name), name).not.toContain("--face-mono");
    }
    // Dates, times and counts keep lining up without the monospace.
    for (const name of ["meta", "mono-m", "mono-s"]) expect(utility(name), name).toContain("font-variant-numeric: tabular-nums;");
    // Nothing else in the stylesheet reaches for the mono face but the font-mono theme key, the home banner's
    // category and "date · venue" (banner-meta: Latte's 1203 frames set them in IBM Plex Mono), and the organiser
    // dashboard's Mono/S and Mono/M (dash-mono-s / dash-mono-m: the FINAL 06 frames, 807:11406, set event dates,
    // "Organiser · Naarm" and the new organiser's date line in IBM Plex Mono).
    expect(css.match(/var\(--face-mono\)/g)).toHaveLength(4);
    expect(utility("banner-meta")).toContain("font-family: var(--face-mono);");
    for (const name of ["dash-mono-s", "dash-mono-m"]) expect(utility(name), name).toContain("font-family: var(--face-mono);");
  });

  it("points the old names at the new styles: display-lg is heading-h1, display-md heading-h3, title-lg display-m", () => {
    const body = (name: string) =>
      utility(name)
        .replace(/@utility [\w-]+ \{/, "")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .trim();
    expect(body("display-lg")).toBe(body("heading-h1"));
    expect(body("display-md")).toBe(body("heading-h3"));
    expect(body("title-lg")).toBe(body("display-m"));
  });

  it("reaches the display face only through the display styles and font-display", () => {
    for (const { file, text } of sources) expect(text, file).not.toMatch(/var\(--font-bootzy\)/);
  });

  // Refinement (22 Oct 2026): the bordered badge was one of the repeated bulky notices. A small "Demo"
  // tag on the soft fill, still black text and still never orange; the page's disclosure is DemoBanner.
  it("keeps the demo labels off the orange: a quiet 'Demo' tag at the booking points, one slim banner per page", () => {
    const notice = sources.find((s) => s.file === path.join("components", "DemoNotice.tsx"));
    expect(notice?.text).toMatch(/bg-surface[^"]*text-foreground/);
    expect(notice?.text).toContain("Demo");
    const banner = sources.find((s) => s.file === path.join("components", "DemoBanner.tsx"));
    expect(banner?.text).toContain("No real bookings.");
    for (const file of [notice, banner]) expect(file?.text).not.toMatch(/bg-signal|text-signal/);
  });

});

describe("the brand supplement (docs/design/brand-supplement.md, approved 15 Dec 2026)", () => {
  const utility = (name: string) => {
    const start = css.indexOf(`@utility ${name} {`);
    const next = css.indexOf("\n@utility ", start + 1);
    return start < 0 ? "" : css.slice(start, next < 0 ? undefined : next);
  };

  it("spaces Instrument Sans by size: 0 at 12–14px, -0.5% at 16px, -0.75% at 18px, -1% at 20px (§3)", () => {
    for (const name of ["body-s", "label-tag", "mono-m", "mono-s", "meta", "eyebrow"]) expect(utility(name), name).toContain("letter-spacing: 0;");
    for (const name of ["body-m", "label-button", "label-header"]) expect(utility(name), name).toContain("letter-spacing: -0.005em;");
    expect(utility("body-l")).toMatch(/letter-spacing: -0\.005em;[\s\S]*@media \(width >= 48rem\) \{[^}]*letter-spacing: -0\.0075em;/);
    expect(utility("label-nav")).toContain("letter-spacing: -0.0075em;");
    expect(utility("banner-lede")).toMatch(/letter-spacing: -0\.005em;[\s\S]*@media \(width >= 64rem\) \{[^}]*letter-spacing: -0\.0075em;/);
    expect(utility("banner-title")).toMatch(/letter-spacing: -0\.01em;[\s\S]*@media \(width >= 48rem\) \{[^}]*letter-spacing: -0\.0075em;/);
    expect(utility("heading-page")).toContain("letter-spacing: -0.015em;");
    // Tailwind's own sizes, so text-sm, text-base and the fields (fieldClass) follow too.
    expect(css).toContain("--text-xs--letter-spacing: 0;");
    expect(css).toContain("--text-sm--letter-spacing: 0;");
    expect(css).toContain("--text-base--letter-spacing: -0.005em;");
    expect(css).toContain("--text-lg--letter-spacing: -0.0075em;");
    expect(css).toContain("--text-xl--letter-spacing: -0.01em;");
  });

  it("lets a control be 40px only from 1024px with a fine pointer (§1.4)", () => {
    expect(css).toMatch(/@custom-variant lg-fine \{\s*@media \(width >= 64rem\) and \(pointer: fine\) \{\s*@slot;/);
  });

  it("gives an error line its icon, and an invalid field the error border whatever its own border utility (§2.2, §4.3)", () => {
    const icon = utility("error-icon");
    expect(icon).toMatch(/&:not\(:empty\) \{\s*padding-inline-start: 1\.5rem;/);
    expect(icon).toMatch(/&:not\(:empty\)::before \{[^}]*width: 1rem;\s*height: 1rem;\s*background-color: currentColor;/);
    // Centred on the first line (from the element's own top edge, so its padding goes on a wrapper).
    expect(icon).toMatch(/inset-inline-start: 0;\s*top: calc\(\(1lh - 1rem\) \/ 2\);\s*width: 1rem;/);
    // Unlayered (outside every @layer), so it beats border-foreground on AuthField and DashField.
    const rule = css.indexOf('textarea:not([class*="aria-invalid:border-"])[aria-invalid="true"] {\n  border-color: var(--danger);');
    expect(rule).toBeGreaterThan(0);
    const before = css.slice(0, rule);
    expect(before.lastIndexOf("@layer")).toBeLessThan(before.lastIndexOf("\n}\n"));
    // A field that names its own invalid stroke keeps it (the event editor's signal stroke, FORM_INPUT).
    expect(before).toContain('input:not([type="checkbox"]):not([type="radio"]):not([class*="aria-invalid:border-"])[aria-invalid="true"],');
  });
});
