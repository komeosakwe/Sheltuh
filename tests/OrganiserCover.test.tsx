// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import OrganiserCover from "@/components/organisers/OrganiserCover";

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
    const { container } = render(<OrganiserCover url={url} smallUrl={smallUrl} />);
    await act(async () => {});
    expect(container.querySelector("img")?.getAttribute("srcset")).toBe(`${smallUrl} 1120w, ${url} 2240w`);
  });

  it("shows the plain frame for a cover that had failed before React took over (decode() rejects)", async () => {
    stubImage(() => Promise.reject(new DOMException("The source image cannot be decoded.", "EncodingError")));
    const { container } = render(<OrganiserCover url={url} smallUrl={smallUrl} />);
    await act(async () => {});
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-organiser-cover]")).not.toBeNull();
  });

  it("shows the plain frame when the cover fails later", () => {
    const { container } = render(<OrganiserCover url={url} smallUrl={smallUrl} />);
    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    if (img) fireEvent.error(img);
    expect(container.querySelector("img")).toBeNull();
  });
});
