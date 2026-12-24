import Link from "next/link";
import { PRO_HREF, PRO_PRICE } from "./pro-copy";

/** Where a Pro report would be, for a host who could buy it: one quiet line, and only while Pro is on sale. */
export default function ProNote({ children }: { children: string }) {
  return (
    <p data-pro-note="" className="text-sm text-muted">
      {children} with Pro, {PRO_PRICE}.{" "}
      <Link
        href={PRO_HREF}
        className="font-semibold text-foreground underline underline-offset-4 hover:decoration-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
      >
        About Pro
      </Link>
    </p>
  );
}
