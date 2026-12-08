import { capSearchWords, MAX_SEARCH_LENGTH } from "~/api/search-words";
import { addRecent } from "~/fan/recent-searches";
import { searchTerm } from "~/fan/useSearch";

const letters = "x".repeat(MAX_SEARCH_LENGTH - 1);

describe("capping search words", () => {
  it("trims and caps at 100 UTF-16 units", () => {
    expect(capSearchWords("  zine fair ")).toBe("zine fair");
    expect(capSearchWords("y".repeat(150))).toBe("y".repeat(100));
    expect(capSearchWords("   ")).toBe("");
  });

  it("never keeps half an emoji when the cap cuts through one", () => {
    // 99 letters + 🎨 (two units) is 101 units: the cap lands between the pair's halves.
    expect(capSearchWords(`${letters}🎨 studio`)).toBe(letters);
    expect(() => encodeURIComponent(capSearchWords(`${letters}🎨`))).not.toThrow();
  });

  it("keeps a whole emoji under the cap", () => {
    expect(capSearchWords(`${"x".repeat(98)}🎨 studio`)).toBe(`${"x".repeat(98)}🎨`);
    expect(capSearchWords(" 🎨 Paint 🎶 ")).toBe("🎨 Paint 🎶");
  });

  it("is what the search and the recent list use", () => {
    expect(searchTerm(`${letters}🎨`)).toBe(letters);
    expect(addRecent([], `${letters}🎨`)).toEqual([letters]);
  });
});
