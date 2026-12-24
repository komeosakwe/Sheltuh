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

describe("initialsFor without Intl.Segmenter (Hermes in the app)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each([
    ["Mia T.", "MT"],
    ["  Mia   van der Berg  ", "MB"],
    ["Émile".normalize("NFD"), "É".normalize("NFD")],
    ["山田 太郎", "山太"],
    ["Ngaio 🎸", "N"],
    ["🎸 Mia", "·"],
    ["", "·"],
  ])("%j → %j", async (name, expected) => {
    vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined });
    vi.resetModules();
    const { initialsFor: fallback } = await import("@/lib/initials");
    expect(fallback(name)).toBe(expected);
  });
});
