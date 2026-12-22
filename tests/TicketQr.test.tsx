// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import TicketQr from "@/components/tickets/TicketQr";
import { U_MARK } from "@/components/brand/marks";
import { QR_QUIET_ZONE_MODULES, ticketQrMatrix, ticketQrSymbol } from "@/lib/ticket-qr";

afterEach(cleanup);

const CODE = "7KQM-2HXD";

/**
 * Paints the rendered path back onto a grid, one cell per module. Every
 * subpath must be a whole-module horizontal run (`M x y h n v 1 h -n z`), and
 * no module may be painted twice.
 */
function drawPath(d: string, size: number): boolean[][] {
  const grid = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  const run = /M(\d+) (\d+)h(\d+)v1h-(\d+)z/g;
  let consumed = 0;
  for (const m of d.matchAll(run)) {
    expect(m.index).toBe(consumed); // nothing between runs
    consumed += m[0].length;
    const [x, y, n, back] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    expect(back).toBe(n);
    for (let i = 0; i < n; i++) {
      expect(grid[y][x + i], `module ${x + i},${y} painted twice`).toBe(false);
      grid[y][x + i] = true;
    }
  }
  expect(consumed).toBe(d.length);
  return grid;
}

/** The matrix with its light quiet zone on every side. */
function withQuietZone(matrix: boolean[][]): boolean[][] {
  const q = QR_QUIET_ZONE_MODULES;
  const size = matrix.length + q * 2;
  return Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => matrix[y - q]?.[x - q] ?? false),
  );
}

const rows = (grid: boolean[][]) => grid.map((row) => row.map((dark) => (dark ? "#" : ".")).join(""));

function renderQr(code: string) {
  const { container } = render(<TicketQr code={code} />);
  return container;
}

describe("TicketQr", () => {
  it("draws exactly the ticket's QR modules with the centre cleared, offset by a 4-module quiet zone, on a 33-module plate", () => {
    const container = renderQr(CODE);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("viewBox", "0 0 33 33");
    expect(svg).toHaveAttribute("shape-rendering", "crispEdges");

    const rect = container.querySelector("rect");
    expect(rect).toHaveAttribute("width", "33");
    expect(rect).toHaveAttribute("height", "33");

    const modules = container.querySelectorAll('path[data-qr="modules"]');
    expect(modules).toHaveLength(1);
    const symbol = ticketQrSymbol(CODE);
    expect(symbol).not.toBeNull();
    const drawn = drawPath(modules[0].getAttribute("d") ?? "", 33);
    expect(rows(drawn)).toEqual(rows(withQuietZone(symbol?.matrix ?? [])));
    // The cleared centre (7 × 7) is light; outside it, every module is the plain symbol's.
    const plain = withQuietZone(ticketQrMatrix(CODE) ?? []);
    for (let y = 0; y < 33; y++) {
      for (let x = 0; x < 33; x++) {
        const inLogo = x >= 13 && x <= 19 && y >= 13 && y <= 19;
        expect(drawn[y][x]).toBe(inLogo ? false : plain[y][x]);
      }
    }
  });

  it("draws the brand's ü in black in the centre 5 × 5 modules, inside the same image (not an overlay)", () => {
    const container = renderQr(CODE);
    const outer = container.querySelector("svg");
    const mark = outer?.querySelector('svg[data-qr="mark"]');
    expect(mark?.parentElement).toBe(outer);
    expect(mark).toHaveAttribute("x", "14");
    expect(mark).toHaveAttribute("y", "14");
    expect(mark).toHaveAttribute("width", "5");
    expect(mark).toHaveAttribute("height", "5");
    expect(mark).toHaveAttribute("viewBox", U_MARK.viewBox);
    expect(mark).toHaveAttribute("aria-hidden", "true");
    const paths = mark?.querySelectorAll("path") ?? [];
    expect([...paths].map((p) => p.getAttribute("d"))).toEqual([...U_MARK.paths]);
    for (const p of paths) expect(p).toHaveAttribute("fill", "#000000");
  });

  it("draws different codes differently", () => {
    const d = (code: string) => {
      const { container, unmount } = render(<TicketQr code={code} />);
      const value = container.querySelector('path[data-qr="modules"]')?.getAttribute("d");
      unmount();
      return value;
    };
    expect(d("7KQM-2HXD")).not.toEqual(d("A2B3-C4D5"));
  });

  it("is an image named for its ticket", () => {
    renderQr(CODE);
    expect(screen.getByRole("img", { name: "QR code for ticket 7KQM-2HXD" })).toBeInTheDocument();
  });

  it.each([
    ["an old-style code", "ABC123"],
    ["lower case", "7kqm-2hxd"],
    ["no hyphen", "7KQM2HXD"],
    ["the QR payload itself", "SH1:7KQM-2HXD"],
    ["a confusable letter", "7KQO-2HXD"],
    ["surrounding space", " 7KQM-2HXD"],
    ["nothing", ""],
  ])("renders nothing for %s", (_, code) => {
    const container = renderQr(code);
    expect(container).toBeEmptyDOMElement();
  });

  it("is pure black on pure white, with no theme colour, currentColor or token class to tint it", () => {
    const container = renderQr(CODE);
    expect(container.querySelector("rect")).toHaveAttribute("fill", "#ffffff");
    for (const path of container.querySelectorAll("path")) expect(path).toHaveAttribute("fill", "#000000");
    const html = container.innerHTML;
    expect(html).not.toMatch(/currentColor/i);
    expect(html).not.toMatch(/var\(--/);
    // No colour utility anywhere (text-*, bg-*, fill-*, stroke-*, border-*), only sizing.
    const classes = Array.from(container.querySelectorAll("[class]")).flatMap((el) =>
      (el.getAttribute("class") ?? "").split(/\s+/),
    );
    expect(classes.filter((c) => /(^|:)(text|bg|fill|stroke|border)-/.test(c))).toEqual([]);
  });

  it("opts the plate out of forced colours, print colour saving and automatic dark modes", () => {
    const html = renderToStaticMarkup(<TicketQr code={CODE} />);
    expect(html).toMatch(/forced-color-adjust:none/);
    expect(html).toMatch(/print-color-adjust:exact/);
    expect(html).toMatch(/color-scheme:only light/);
  });

  it("is 231px under 375px wide, 264px from 375px and 40mm in print (whole-pixel modules)", () => {
    const container = renderQr(CODE);
    const plate = container.firstElementChild;
    const classes = (plate?.getAttribute("class") ?? "").split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["size-[231px]", "min-[375px]:size-[264px]", "print:size-[40mm]"]));
    expect(231 / 33).toBe(7);
    expect(264 / 33).toBe(8);
    expect(container.querySelector("svg")).toHaveClass("size-full");
  });

  it("on the My ticket page it's 165px on phones and 198px from 768px (whole-pixel modules), and still 40mm in print", () => {
    const { container } = render(<TicketQr code={CODE} size="page" />);
    const classes = (container.firstElementChild?.getAttribute("class") ?? "").split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["size-[165px]", "md:size-[198px]", "print:size-[40mm]"]));
    expect(classes).not.toContain("size-[231px]");
    expect(165 / 33).toBe(5);
    expect(198 / 33).toBe(6);
  });

  it("mark={false} (the 1201 ticket): the plain symbol, no centre ü, no quiet zone, 150px on the page and 225 / 250 full screen", () => {
    const { container, rerender } = render(<TicketQr code={CODE} size="page" mark={false} />);
    const svg = container.querySelector("svg") as SVGSVGElement;
    expect(container.querySelector('[data-qr="mark"]')).toBeNull();
    // The view box crops the 4-module quiet zone off the 33-module plate: the 25 modules of the symbol.
    expect(svg.getAttribute("viewBox")).toBe("4 4 25 25");
    expect(container.firstElementChild).toHaveClass("size-37.5", "print:size-[40mm]");
    expect(150 / 25).toBe(6);
    rerender(<TicketQr code={CODE} mark={false} />);
    expect(container.firstElementChild).toHaveClass("size-56.25", "min-[375px]:size-62.5");
    expect(225 / 25).toBe(9);
    expect(250 / 25).toBe(10);
  });
});
