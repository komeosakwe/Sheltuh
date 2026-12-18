import { afterEach, describe, expect, it, vi } from "vitest";
import { initialsFor } from "@/lib/initials";

describe("initialsFor", () => {
  it.each([
    ["Mia T.", "MT"],
    ["mia thompson", "MT"],
    ["Mia", "M"],
    ["  Mia   van der Berg  ", "MB"],
    ["Émile Zola", "ÉZ"],
    ["Émile", "É".normalize("NFD")], // a decomposed accent stays with its letter
    ["山田 太郎", "山太"],
    ["Ngaio 🎸", "N"], // a trailing emoji word is skipped
    ["🎸 Mia", "·"],
    ["", "·"],
    ["   ", "·"],
  ])("%j → %j", (name, expected) => {
    expect(initialsFor(name)).toBe(expected);
  });
});

// The native app's engine (Hermes) has no Intl.Segmenter: the module must load without it and give the same initials.
describe("initialsFor without Intl.Segmenter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("loads and gives the same initials for every case above", async () => {
    const names = ["Mia T.", "mia thompson", "Mia", "  Mia   van der Berg  ", "Émile Zola", "Émile".normalize("NFD"),
      "山田 太郎", "Ngaio 🎸", "🎸 Mia", "", "   "];
    const expected = names.map(initialsFor);
    vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined });
    vi.resetModules();
    const { initialsFor: withoutSegmenter } = await import("@/lib/initials");
    expect(names.map(withoutSegmenter)).toEqual(expected);
  });
});
