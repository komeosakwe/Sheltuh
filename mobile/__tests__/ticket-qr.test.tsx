import { render, screen } from "@testing-library/react-native";
import { Dimensions, PixelRatio } from "react-native";
import { U_MARK_VIEW_BOX } from "~/brand/u-mark-path";
import { qrMarkPlacement } from "~/fan/tickets/qr-mark";
import { qrSide, TicketQr } from "~/fan/tickets/TicketQr";
import { QR_LOGO_MARK_MODULES, QR_QUIET_ZONE_MODULES, ticketQrSvgPath, ticketQrSymbol } from "~/shared";

const CODE = "7KQM-2HXD";

/** Applies an SVG transform list of `translate(x y)` / `scale(s)` to a point, right to left as SVG does. */
function apply(transform: string, [px, py]: [number, number]): [number, number] {
  const steps = [...transform.matchAll(/(translate|scale)\(([^)]+)\)/g)].map(([, kind, args]) => ({ kind, n: args.trim().split(/[\s,]+/).map(Number) }));
  let x = px;
  let y = py;
  for (const { kind, n } of steps.reverse()) {
    if (kind === "translate") {
      x += n[0];
      y += n[1] ?? 0;
    } else {
      x *= n[0];
      y *= n[1] ?? n[0];
    }
  }
  return [x, y];
}

/** The ü glyph's bounding box in the plate's view box, from its own view box and the placement's transform. */
function glyphBox(transform: string) {
  const [minX, minY, w, h] = U_MARK_VIEW_BOX.split(/\s+/).map(Number);
  const [x0, y0] = apply(transform, [minX, minY]);
  const [x1, y1] = apply(transform, [minX + w, minY + h]);
  return { x0, y0, x1, y1 };
}

describe("ticket QR ü mark", () => {
  const symbol = ticketQrSymbol(CODE)!;
  const { size } = ticketQrSvgPath(symbol.matrix);

  it("puts the mark's square in the middle of the plate: the same offset on both axes, (size − markSize) / 2", () => {
    const { box } = qrMarkPlacement(symbol.mark);
    expect(size).toBe(33);
    expect(box.size).toBe(QR_LOGO_MARK_MODULES);
    expect(box.x).toBe(box.y);
    expect(box.x).toBe((size - QR_LOGO_MARK_MODULES) / 2);
    expect(box.x).toBe(symbol.mark.start + QR_QUIET_ZONE_MODULES);
  });

  it("fits the glyph inside that square and centres it on the plate's centre on both axes", () => {
    const { box, transform } = qrMarkPlacement(symbol.mark);
    const g = glyphBox(transform);
    expect((g.x0 + g.x1) / 2).toBeCloseTo(size / 2, 9);
    expect((g.y0 + g.y1) / 2).toBeCloseTo(size / 2, 9);
    // The ü is taller than wide: it fills the square's height, sits inside its width, and inside the cleared logo square.
    expect(g.y0).toBeCloseTo(box.y, 9);
    expect(g.y1).toBeCloseTo(box.y + box.size, 9);
    expect(g.x0).toBeGreaterThan(box.x);
    expect(g.x1).toBeLessThan(box.x + box.size);
    const logoFrom = symbol.logo.start + QR_QUIET_ZONE_MODULES;
    expect(g.x0).toBeGreaterThan(logoFrom);
    expect(g.y0).toBeGreaterThan(logoFrom - 1e-9);
    expect(g.x1).toBeLessThan(logoFrom + symbol.logo.size);
    expect(g.y1).toBeLessThan(logoFrom + symbol.logo.size + 1e-9);
  });

  it.each([
    [320, 1],
    [320, 2],
    [390, 3],
    [412, 2.625],
  ])("draws the mark as a transformed group, centred in the drawn plate, at width %p and ratio %p", async (windowWidth, ratio) => {
    jest.spyOn(PixelRatio, "get").mockReturnValue(ratio);
    jest.spyOn(Dimensions, "get").mockReturnValue({ width: windowWidth, height: 800, scale: ratio, fontScale: 1 });
    await render(<TicketQr code={CODE} />);
    const plate = screen.getByTestId("ticket-qr");
    const side = qrSide(size, windowWidth, ratio);
    expect(plate.props.style).toEqual({ width: side, height: side });
    const mark = screen.getByTestId("ticket-qr-mark");
    // The placement is in view-box units, so in points the glyph's centre is the plate's: side / 2 on both axes.
    const g = glyphBox(qrMarkPlacement(symbol.mark).transform);
    expect(((g.x0 + g.x1) / 2) * (side / size)).toBeCloseTo(side / 2, 9);
    expect(((g.y0 + g.y1) / 2) * (side / size)).toBeCloseTo(side / 2, 9);
    // The rendered group carries that transform (react-native-svg turns it into a matrix): scale, then the offset.
    const [a, b, c, d, e, f] = mark.props.matrix as number[];
    const [ox, oy] = apply(qrMarkPlacement(symbol.mark).transform, [0, 0]);
    const [sx] = apply(qrMarkPlacement(symbol.mark).transform, [1, 0]);
    expect([a, b, c, d]).toEqual([sx - ox, 0, 0, sx - ox].map((v) => expect.closeTo(v, 9)));
    expect(e).toBeCloseTo(ox, 9);
    expect(f).toBeCloseTo(oy, 9);
    jest.restoreAllMocks();
  });

  it("no longer nests an Svg for the mark (react-native-svg ignores a nested Svg's x and y)", async () => {
    const tree = await render(<TicketQr code={CODE} />);
    const json = JSON.stringify(tree.toJSON());
    expect(json.match(/"RNSVGSvgView(IOS|Android)?"/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });
});
