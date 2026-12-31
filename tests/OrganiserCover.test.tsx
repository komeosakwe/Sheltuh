// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import OrganiserCover from "@/components/organisers/OrganiserCover";

const ORG = "00000000-0000-4000-8000-000000000001";
const url = "/api/organisers/00000000-0000-4000-8000-000000000001/cover?v=2";
const smallUrl = `${url}&size=small`;

// jsdom loads no images, so the browser's answers are stubbed, as in EventArt.test.tsx.
const stubs: [string, unknown][] = [
  ["complete", true],
  ["currentSrc", `http://localhost${url}`],
  ["naturalWidth", 0],
];
const originals = [...stubs.map(([name]) => name), "decode"].map(
  (name) => [name, Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, name)] as const,
);

/** The cover is `complete` before React attaches its handlers, and reads 0 px wide. */
function stubImage(decode: () => Promise<void>) {
  for (const [name, value] of stubs) Object.defineProperty(HTMLImageElement.prototype, name, { configurable: true, get: () => value });
  Object.defineProperty(HTMLImageElement.prototype, "decode", { configurable: true, value: decode });
}

afterEach(() => {
  cleanup();
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(HTMLImageElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLImageElement.prototype, name);
  }
});

describe("OrganiserCover", () => {
  it("keeps a loaded cover that reads 0 px wide (decode() resolves)", async () => {
    stubImage(() => Promise.resolve());
    const { container } = render(<OrganiserCover organiserId={ORG} url={url} smallUrl={smallUrl} />);
    await act(async () => {});
    expect(container.querySelector("img")?.getAttribute("srcset")).toBe(`${smallUrl} 1120w, ${url} 2240w`);
  });

  it("shows a brand pattern for a cover that had failed before React took over (decode() rejects)", async () => {
    stubImage(() => Promise.reject(new DOMException("The source image cannot be decoded.", "EncodingError")));
    const { container } = render(<OrganiserCover organiserId={ORG} url={url} smallUrl={smallUrl} />);
    await act(async () => {});
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-organiser-cover] svg")).not.toBeNull();
  });

  it("shows a brand pattern when the cover fails later", () => {
    const { container } = render(<OrganiserCover organiserId={ORG} url={url} smallUrl={smallUrl} />);
    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    const frame = container.querySelector("[data-organiser-cover]");
    const before = frame?.className;
    if (img) fireEvent.error(img);
    expect(container.querySelector("img")).toBeNull();
    // The same frame, so nothing below it moves.
    expect(container.querySelector("[data-organiser-cover]")).toBe(frame);
    expect(frame?.className).toBe(before);
    expect(frame?.querySelector("svg")).not.toBeNull();
  });

  it("without a cover: the organiser's own pattern, the same every time, decorative and with no letter in it", () => {
    const art = (organiserId: string) => {
      const { container } = render(<OrganiserCover organiserId={organiserId} />);
      const frame = container.querySelector("[data-organiser-cover]");
      expect(frame?.querySelector("img")).toBeNull();
      expect(frame?.querySelector("svg")?.closest('[aria-hidden="true"]')).not.toBeNull();
      expect(frame?.textContent).toBe("");
      const html = frame?.innerHTML;
      cleanup();
      return html;
    };
    expect(art(ORG)).toBe(art(ORG));
    // Not one pattern for everybody.
    expect(new Set(["a", "b", "c", "d"].map(art)).size).toBe(4);
  });

  it("is a 7:2 strip from edge to edge: no rounding, at most 360px tall", () => {
    const { container } = render(<OrganiserCover organiserId={ORG} url={url} smallUrl={smallUrl} />);
    const frame = container.querySelector("[data-organiser-cover]");
    expect(frame).toHaveClass("aspect-7/2", "max-h-90", "w-full", "bg-surface");
    expect(frame?.className).not.toContain("rounded");
    expect(container.querySelector("img")).toHaveAttribute("sizes", "100vw");
  });
});
