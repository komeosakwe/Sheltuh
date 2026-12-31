import { describe, expect, it } from "vitest";
import { DIRECTION_CONTROL_CODE_POINTS, hasDirectionControl, stripDirectionControls } from "@/lib/text-direction";

// Every text below is written with escapes: none of these characters is typed raw.
const CONTROLS: [number, string][] = [
  [0x061c, "ARABIC LETTER MARK"],
  [0x200e, "LEFT-TO-RIGHT MARK"],
  [0x200f, "RIGHT-TO-LEFT MARK"],
  [0x202a, "LEFT-TO-RIGHT EMBEDDING"],
  [0x202b, "RIGHT-TO-LEFT EMBEDDING"],
  [0x202c, "POP DIRECTIONAL FORMATTING"],
  [0x202d, "LEFT-TO-RIGHT OVERRIDE"],
  [0x202e, "RIGHT-TO-LEFT OVERRIDE"],
  [0x2066, "LEFT-TO-RIGHT ISOLATE"],
  [0x2067, "RIGHT-TO-LEFT ISOLATE"],
  [0x2068, "FIRST STRONG ISOLATE"],
  [0x2069, "POP DIRECTIONAL ISOLATE"],
];

describe("text-direction controls", () => {
  it("are exactly the twelve bidi controls and marks", () => {
    expect([...DIRECTION_CONTROL_CODE_POINTS].sort((a, b) => a - b)).toEqual(CONTROLS.map(([cp]) => cp));
  });

  it.each(CONTROLS.map(([cp, name]) => [cp.toString(16).toUpperCase().padStart(4, "0"), name, cp] as const))(
    "removes U+%s (%s) wherever it is",
    (_hex, _name, cp) => {
    const c = String.fromCodePoint(cp);
    expect(hasDirectionControl(`a${c}b`)).toBe(true);
    expect(stripDirectionControls(`${c}Neon${c} Static${c}`)).toBe("Neon Static");
    expect(stripDirectionControls(c.repeat(5))).toBe("");
    },
  );

  it("removes every control from a mixed string, leaving the rest as it was", () => {
    // A Trojan-Source-style title: shows as "Neon Static exe.doc" but is "...cod.exe".
    expect(stripDirectionControls("Neon Static ‮cod.exe‬")).toBe("Neon Static cod.exe");
    expect(
      stripDirectionControls("⁧Tickets⁩ at ⁦https://evil.example⁩ ‎now‏ ؜please‪‫‭⁨!"),
    ).toBe("Tickets at https://evil.example now please!");
    // Line breaks, tabs and formatting markers are untouched.
    expect(stripDirectionControls("**Four bands**‮\n\tone __warehouse__\r\n")).toBe("**Four bands**\n\tone __warehouse__\r\n");
  });

  it("keeps the zero-width joiners: emoji sequences and scripts that need them are unchanged", () => {
    const family = "\u{1F468}‍\u{1F469}‍\u{1F467}‍\u{1F466}"; // man, woman, girl, boy
    const rainbowFlag = "\u{1F3F3}️‍\u{1F308}";
    const womanTechnologist = "\u{1F469}\u{1F3FD}‍\u{1F4BB}";
    const malayalamChillu = "ന്‍"; // ZWJ in Malayalam
    const persianZwnj = "می‌خواهم"; // ZWNJ in Persian ("I want")
    for (const text of [family, rainbowFlag, womanTechnologist, malayalamChillu, persianZwnj]) {
      expect(hasDirectionControl(text)).toBe(false);
      expect(stripDirectionControls(text)).toBe(text);
    }
    // Next to a control, only the control goes.
    expect(stripDirectionControls(`‮${family}‬`)).toBe(family);
  });

  it("keeps the zero-width space and the byte order mark (not direction controls)", () => {
    const thai = "สวัสดี​ครับ"; // a word break in Thai
    expect(stripDirectionControls(thai)).toBe(thai);
    expect(stripDirectionControls("﻿Neon")).toBe("﻿Neon");
  });

  it("keeps Arabic and Hebrew text, mixed with Latin and numbers", () => {
    const arabic = "حفلة موسيقية في ملبورن"; // a music night in Melbourne
    const hebrew = "ערב ג'אז ב-Fitzroy, 20:00"; // a jazz evening in Fitzroy, 20:00
    for (const text of [arabic, hebrew, `${arabic} (Brunswick) 7pm`]) {
      expect(hasDirectionControl(text)).toBe(false);
      expect(stripDirectionControls(text)).toBe(text);
    }
    // A mark typed into RTL text goes; the letters stay in their order.
    expect(stripDirectionControls(`${hebrew}‏`)).toBe(hebrew);
    expect(stripDirectionControls(`؜${arabic}`)).toBe(arabic);
  });

  it("returns text without controls as the same string, and handles the empty string", () => {
    const text = "Plain text, é ü 日本 \u{1F3B8}";
    expect(stripDirectionControls(text)).toBe(text);
    expect(stripDirectionControls("")).toBe("");
    expect(hasDirectionControl("")).toBe(false);
  });

  it("is the same on repeated calls (the patterns keep no state)", () => {
    for (let i = 0; i < 3; i++) {
      expect(hasDirectionControl("a‮b")).toBe(true);
      expect(stripDirectionControls("a‮b‮c")).toBe("abc");
    }
  });

  it("is linear on a long input", () => {
    const long = "ab‮".repeat(100_000);
    const started = performance.now();
    expect(stripDirectionControls(long)).toBe("ab".repeat(100_000));
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
